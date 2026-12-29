import { catalog, type RexSpec } from "./catalog.js";
import {
  RexCli,
  RexClient,
  type CreateSessionRequest,
  type LayoutNode,
  type NewWindowRequest,
  type RexRunner,
} from "./rex.js";
import { validateSpec } from "./validate.js";

type Props = Record<string, unknown>;
type ActionBinding = { action: string; params?: Record<string, unknown> };

export interface RenderOptions {
  /** Attach windows to this existing session (ID, label, or unique prefix). Overrides Workspace.session. */
  session?: string;
  /** Rex client label or ID for select/open actions. Overrides Workspace.client. */
  client?: string;
  /** Validate and return the plan without calling Rex. */
  dryRun?: boolean;
  /** Path to the rex binary (defaults to REX_BIN or "rex"). */
  rexBinary?: string;
  /** Custom runner, mainly for tests. */
  runner?: RexRunner;
}

export interface RenderedBlock {
  element: string;
  type: string;
  blockId: string;
  label?: string;
}

export interface RenderedWindow {
  element: string;
  windowId: string;
  label?: string;
  blocks: RenderedBlock[];
}

export interface PlannedAction {
  element: string;
  action: string;
  params: Record<string, unknown>;
}

export interface ExecutedAction extends PlannedAction {
  result?: unknown;
}

export interface RenderResult {
  dryRun: boolean;
  sessionId?: string;
  sessionLabel?: string;
  windows: RenderedWindow[];
  actions: Array<PlannedAction | ExecutedAction>;
  /** The API request(s) that would run, present in dry-run mode. */
  request?:
    | CreateSessionRequest
    | { session: string; windows: Array<{ window_label?: string; layout: LayoutNode }> };
}

function propsOf(spec: RexSpec, key: string): Props {
  return (spec.elements[key]?.props ?? {}) as Props;
}

function childrenOf(spec: RexSpec, key: string): string[] {
  return spec.elements[key]?.children ?? [];
}

function typeOf(spec: RexSpec, key: string): string {
  return spec.elements[key]?.type ?? "";
}

function omitUndefined(object: Props): Props {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

function buildBlockNode(spec: RexSpec, key: string, defaultCwd?: string): LayoutNode {
  const type = typeOf(spec, key);
  const props = propsOf(spec, key);
  const label = typeof props.label === "string" ? props.label : undefined;
  let flavor: string;
  let options: Props;

  switch (type) {
    case "Terminal": {
      flavor = "com.superlogical.terminal.shell";
      options = omitUndefined({
        command: props.command,
        cwd: props.cwd ?? defaultCwd,
        shell: props.shell,
        interactive: props.interactive,
        login: props.login,
        path_prepend: props.path_prepend,
        env: props.env,
        initial_input: props.initial_input,
        size: props.size,
        theme: props.theme,
      });
      break;
    }
    case "Files": {
      flavor = "com.superlogical.fs.fs";
      options = omitUndefined({ working_dir: props.working_dir ?? defaultCwd });
      break;
    }
    case "Onboarding": {
      flavor = "com.superlogical.onboarding.onboarding";
      options = omitUndefined({ step: props.step });
      break;
    }
    case "DialTunnel": {
      flavor = "com.superlogical.tunnel.dial";
      options = omitUndefined({
        host: props.host,
        port: props.port,
        path: props.path,
        client_address: props.client_address,
      });
      break;
    }
    case "ListenTunnel": {
      flavor = "com.superlogical.tunnel.listen";
      options = omitUndefined({
        address: props.address,
        port: props.port,
        path: props.path,
        ssh_agent: props.ssh_agent,
        client_target: props.client_target,
      });
      break;
    }
    default:
      throw new Error(`cannot build a block node for element type ${type}`);
  }

  return {
    block: {
      flavor,
      ...(label !== undefined ? { label } : {}),
      ...(Object.keys(options).length ? { options } : {}),
    },
  };
}

function buildLayout(spec: RexSpec, key: string, defaultCwd?: string): LayoutNode {
  if (typeOf(spec, key) === "Split") {
    const props = propsOf(spec, key);
    const [before, after] = childrenOf(spec, key);
    if (!before || !after) {
      throw new Error(`Split "${key}" must have two children`);
    }
    return {
      split: {
        direction: props.direction === "vertical" ? "vertical" : "horizontal",
        ...(typeof props.ratio === "number" ? { ratio: props.ratio } : {}),
        before: buildLayout(spec, before, defaultCwd),
        after: buildLayout(spec, after, defaultCwd),
      },
    };
  }
  return buildBlockNode(spec, key, defaultCwd);
}

/**
 * Build a window layout from its children. One child builds that element;
 * several children become equal-width horizontal columns.
 */
function buildRow(spec: RexSpec, keys: string[], defaultCwd?: string): LayoutNode {
  if (keys.length === 0) throw new Error("a Window needs at least one child");
  if (keys.length === 1) return buildLayout(spec, keys[0]!, defaultCwd);
  const [first, ...rest] = keys;
  return {
    split: {
      direction: "horizontal",
      ratio: 1 / keys.length,
      before: buildLayout(spec, first!, defaultCwd),
      after: buildRow(spec, rest, defaultCwd),
    },
  };
}

/** Leaf element keys in the same order session.create/new_window returns block_ids. */
function leafOrder(spec: RexSpec, key: string): string[] {
  if (typeOf(spec, key) === "Split") {
    return childrenOf(spec, key).flatMap((child) => leafOrder(spec, child));
  }
  return [key];
}

function windowLeaves(spec: RexSpec, windowKey: string): string[] {
  return childrenOf(spec, windowKey).flatMap((child) => leafOrder(spec, child));
}

function defaultCwd(spec: RexSpec): string | undefined {
  const value = propsOf(spec, spec.root).cwd;
  return typeof value === "string" ? value : undefined;
}

function windowRequestParts(
  spec: RexSpec,
  windowKey: string,
): { window_label?: string; layout: LayoutNode } {
  const props = propsOf(spec, windowKey);
  return {
    ...(typeof props.label === "string" ? { window_label: props.label } : {}),
    layout: buildRow(spec, childrenOf(spec, windowKey), defaultCwd(spec)),
  };
}

export function buildCreateSessionRequest(spec: RexSpec): CreateSessionRequest {
  const rootProps = propsOf(spec, spec.root);
  return {
    ...(typeof rootProps.label === "string" ? { label: rootProps.label } : {}),
    initial_windows: childrenOf(spec, spec.root).map((windowKey) =>
      windowRequestParts(spec, windowKey),
    ),
  };
}

/** All element keys in deterministic tree order (parent before children). */
function elementOrder(spec: RexSpec, key: string, out: string[] = []): string[] {
  out.push(key);
  for (const child of childrenOf(spec, key)) elementOrder(spec, child, out);
  return out;
}

function mountBindings(spec: RexSpec, key: string): ActionBinding[] {
  const on = spec.elements[key]?.on as
    | Record<string, ActionBinding | ActionBinding[]>
    | undefined;
  const mount = on?.mount;
  if (!mount) return [];
  return Array.isArray(mount) ? mount : [mount];
}

function planActions(spec: RexSpec): PlannedAction[] {
  const actions: PlannedAction[] = [];
  for (const key of elementOrder(spec, spec.root)) {
    for (const binding of mountBindings(spec, key)) {
      actions.push({
        element: key,
        action: binding.action,
        params: binding.params ?? {},
      });
    }
  }
  return actions;
}

function blockLabel(spec: RexSpec, key: string): string | undefined {
  const label = propsOf(spec, key).label;
  return typeof label === "string" ? label : undefined;
}

function buildRenderedWindows(
  spec: RexSpec,
  windowKeys: string[],
  windowToId: Map<string, string>,
  elementToBlock: Map<string, string>,
): RenderedWindow[] {
  return windowKeys.map((windowKey) => {
    const props = propsOf(spec, windowKey);
    return {
      element: windowKey,
      windowId: windowToId.get(windowKey) ?? "",
      ...(typeof props.label === "string" ? { label: props.label } : {}),
      blocks: windowLeaves(spec, windowKey).map((leaf) => ({
        element: leaf,
        type: typeOf(spec, leaf),
        blockId: elementToBlock.get(leaf) ?? "",
        ...(blockLabel(spec, leaf) !== undefined ? { label: blockLabel(spec, leaf) } : {}),
      })),
    };
  });
}

/**
 * Validate a spec and render it into Rex, creating a session or adding
 * windows to an existing one.
 */
export async function renderSpec(
  input: unknown,
  options: RenderOptions = {},
): Promise<RenderResult> {
  const spec = validateSpec(input);
  const rootProps = propsOf(spec, spec.root);
  const windowKeys = childrenOf(spec, spec.root);
  const sessionRef =
    options.session ??
    (typeof rootProps.session === "string" ? rootProps.session : undefined);
  const client =
    options.client ??
    (typeof rootProps.client === "string" ? rootProps.client : undefined);

  if (options.dryRun) {
    const request = sessionRef
      ? {
          session: sessionRef,
          windows: windowKeys.map((windowKey) => windowRequestParts(spec, windowKey)),
        }
      : buildCreateSessionRequest(spec);
    return { dryRun: true, windows: [], actions: planActions(spec), request };
  }

  const rex = new RexClient(options.runner ?? new RexCli(options.rexBinary));
  const elementToBlock = new Map<string, string>();
  const windowToId = new Map<string, string>();
  let sessionId: string;

  if (sessionRef) {
    sessionId = await rex.resolveSession(sessionRef);
    for (const windowKey of windowKeys) {
      const request: NewWindowRequest = {
        session_id: sessionId,
        ...windowRequestParts(spec, windowKey),
      };
      const result = await rex.newWindow(request);
      windowToId.set(windowKey, result.window_id);
      const leaves = windowLeaves(spec, windowKey);
      const ids = result.block_ids ?? [];
      if (ids.length !== leaves.length) {
        throw new Error(
          `Rex created ${ids.length} block(s) for window "${windowKey}", expected ${leaves.length}`,
        );
      }
      leaves.forEach((leaf, index) => elementToBlock.set(leaf, ids[index]!));
    }
  } else {
    const request = buildCreateSessionRequest(spec);
    const result = await rex.createSession(request);
    sessionId = result.session_id;
    const createdWindows = result.initial_windows ?? [];
    windowKeys.forEach((windowKey, windowIndex) => {
      const created = createdWindows[windowIndex];
      if (!created) {
        throw new Error(`Rex did not return a window for "${windowKey}"`);
      }
      windowToId.set(windowKey, created.window_id);
      const leaves = windowLeaves(spec, windowKey);
      const ids = created.block_ids ?? [];
      if (ids.length !== leaves.length) {
        throw new Error(
          `Rex created ${ids.length} block(s) for window "${windowKey}", expected ${leaves.length}`,
        );
      }
      leaves.forEach((leaf, index) => elementToBlock.set(leaf, ids[index]!));
    });
  }

  // Focus. Workspace.focus wins; otherwise the last Window with focus: true.
  const focusKey = rootProps.focus;
  if (typeof focusKey === "string") {
    const blockId = elementToBlock.get(focusKey);
    if (!blockId) throw new Error(`Workspace.focus "${focusKey}" is not a rendered block`);
    await rex.focusBlock(sessionId, blockId);
  } else {
    for (const windowKey of windowKeys) {
      if (propsOf(spec, windowKey).focus === true) {
        await rex.focusWindow(sessionId, windowToId.get(windowKey)!);
      }
    }
  }

  // Run on.mount actions in tree order.
  const executed: ExecutedAction[] = [];
  for (const elementKey of elementOrder(spec, spec.root)) {
    for (const binding of mountBindings(spec, elementKey)) {
      const params = binding.params ?? {};
      const resolveTarget = (): string => {
        const targetKey = typeof params.target === "string" ? params.target : elementKey;
        const blockId = elementToBlock.get(targetKey);
        if (!blockId) {
          throw new Error(
            `action "${binding.action}" on "${elementKey}" targets "${targetKey}", which is not a rendered block`,
          );
        }
        return blockId;
      };

      let result: unknown;
      switch (binding.action) {
        case "type": {
          const text = typeof params.text === "string" ? params.text : "";
          const data = params.enter === true ? `${text}\r` : text;
          result = await rex.typeText(sessionId, resolveTarget(), data);
          break;
        }
        case "key": {
          const keys =
            typeof params.key === "string" ? params.key.trim().split(/\s+/).filter(Boolean) : [];
          await rex.sendKeys(sessionId, resolveTarget(), keys);
          break;
        }
        case "focus":
          await rex.focusBlock(sessionId, resolveTarget());
          break;
        case "zoom":
          await rex.zoomBlock(
            sessionId,
            resolveTarget(),
            typeof params.on === "boolean" ? params.on : undefined,
          );
          break;
        case "close":
          await rex.closeBlock(sessionId, resolveTarget());
          break;
        case "open":
          await rex.open(String(params.target ?? ""), client);
          break;
        case "select": {
          const targetSession =
            typeof params.session === "string"
              ? await rex.resolveSession(params.session)
              : sessionId;
          await rex.selectSession(targetSession, client);
          break;
        }
        default:
          throw new Error(`unknown action "${binding.action}"`);
      }
      executed.push({
        element: elementKey,
        action: binding.action,
        params,
        ...(result !== undefined ? { result } : {}),
      });
    }
  }

  return {
    dryRun: false,
    sessionId,
    ...(typeof rootProps.label === "string" ? { sessionLabel: rootProps.label } : {}),
    windows: buildRenderedWindows(spec, windowKeys, windowToId, elementToBlock),
    actions: executed,
  };
}

/** The AI system prompt describing the Rex catalog. */
export function systemPrompt(options?: { system?: string; customRules?: string[] }): string {
  return catalog.prompt(options);
}

/** JSON Schema for the spec, suitable for structured outputs. */
export function specJsonSchema(options?: { strict?: boolean }): object {
  return catalog.jsonSchema(options);
}
