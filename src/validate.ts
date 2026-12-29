import { compileSpecStream } from "@json-render/core";
import { catalog, type RexSpec } from "./catalog.js";
import { actionParams } from "./catalog.js";

export class SpecError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid json-render-rex spec:\n${issues.map((i) => `  - ${i}`).join("\n")}`);
    this.name = "SpecError";
    this.issues = issues;
  }
}

export interface ParsedSpec {
  spec: unknown;
  format: "json" | "jsonl";
}

/** Parse a spec from a JSON object/array or a JSONL JSON-Patch stream. */
export function parseSpec(input: string): ParsedSpec {
  const text = input.trim();
  if (!text) throw new SpecError(["input is empty"]);

  try {
    return { spec: JSON.parse(text), format: "json" };
  } catch (jsonError) {
    try {
      const spec = compileSpecStream<Record<string, unknown>>(text);
      if (spec && typeof spec === "object") {
        return { spec, format: "jsonl" };
      }
    } catch {
      // Fall through to the JSON parser's error, which is clearer for a single malformed object.
    }
    throw new SpecError([
      `could not parse input as JSON or JSONL patches: ${(jsonError as Error).message}`,
    ]);
  }
}

const LABEL_TYPES = new Set([
  "Terminal",
  "Files",
  "Onboarding",
  "DialTunnel",
  "ListenTunnel",
]);

const LAYOUT_TYPES = new Set([...LABEL_TYPES, "Split"]);

interface ElementLike {
  type: string;
  props: Record<string, unknown>;
  children: string[];
  on?: Record<
    string,
    | { action: string; params?: Record<string, unknown> }
    | Array<{ action: string; params?: Record<string, unknown> }>
  >;
}

function asElement(value: unknown): ElementLike | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.type !== "string" || !Array.isArray(v.children)) return undefined;
  return {
    type: v.type,
    props: (v.props ?? {}) as Record<string, unknown>,
    children: v.children as string[],
    on: v.on as ElementLike["on"],
  };
}

/**
 * Validate a spec against the catalog and then against Rex layout semantics.
 * Returns the typed spec or throws SpecError with every issue found.
 */
export function validateSpec(input: unknown): RexSpec {
  const result = catalog.validate(input);
  const issues: string[] = [];

  if (!result.success) {
    for (const issue of result.error?.issues ?? []) {
      const path = issue.path.length ? issue.path.join(".") : "(root)";
      issues.push(`${path}: ${issue.message}`);
    }
    throw new SpecError(issues);
  }

  const spec = result.data as unknown as RexSpec;
  const elements = spec.elements as Record<string, unknown>;
  const seenParents = new Map<string, string | null>();

  const get = (key: string, context: string): ElementLike | undefined => {
    if (!Object.prototype.hasOwnProperty.call(elements, key)) {
      issues.push(`${context}: element "${key}" does not exist`);
      return undefined;
    }
    const element = asElement(elements[key]);
    if (!element) {
      issues.push(`${context}: element "${key}" is malformed`);
      return undefined;
    }
    return element;
  };

  const visit = (
    key: string,
    parent: string | null,
    expected: "workspace" | "window" | "layout",
    path: string,
  ): void => {
    if (seenParents.has(key)) {
      issues.push(`${path}: element "${key}" is referenced more than once`);
      return;
    }
    seenParents.set(key, parent);

    const element = get(key, path);
    if (!element) return;

    if (expected === "workspace") {
      if (element.type !== "Workspace") {
        issues.push(`${path}: root must be a Workspace, got ${element.type}`);
        return;
      }
      if (element.children.length === 0) {
        issues.push(`${path}: Workspace must contain at least one Window`);
        return;
      }
      element.children.forEach((child, index) =>
        visit(child, key, "window", `${key}.children[${index}]`),
      );
      return;
    }

    if (expected === "window") {
      if (element.type !== "Window") {
        issues.push(`${path}: Workspace children must be Windows, got ${element.type}`);
        return;
      }
      if (element.children.length === 0) {
        issues.push(`${path}: Window "${key}" must contain at least one block`);
        return;
      }
      element.children.forEach((child, index) =>
        visit(child, key, "layout", `${key}.children[${index}]`),
      );
      return;
    }

    // layout position inside a Window or Split
    if (!LAYOUT_TYPES.has(element.type)) {
      issues.push(
        `${path}: Window and Split children must be blocks or Splits, got ${element.type}`,
      );
      return;
    }
    if (element.type === "Split") {
      if (element.children.length !== 2) {
        issues.push(
          `${path}: Split "${key}" must have exactly two children (before, after), got ${element.children.length}`,
        );
      }
      element.children.forEach((child, index) =>
        visit(child, key, "layout", `${key}.children[${index}]`),
      );
      return;
    }
    if (element.children.length > 0) {
      issues.push(`${path}: leaf block "${key}" (${element.type}) must have an empty children array`);
    }
  };

  visit(spec.root as string, null, "workspace", "root");

  for (const key of Object.keys(elements)) {
    if (!seenParents.has(key)) {
      issues.push(`elements.${key}: element is not reachable from root "${spec.root}"`);
    }
  }

  // Validate mount actions.
  const knownActions = new Set(catalog.actionNames);
  const actionSchemas = actionParams as Record<
    string,
    { safeParse: (v: unknown) => { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } } }
  >;

  const checkTarget = (
    action: string,
    params: Record<string, unknown>,
    selfKey: string,
    self: ElementLike,
    context: string,
  ) => {
    // open targets are URLs or file paths; select targets a session.
    if (action === "open" || action === "select") return;
    const targetParam = params.target;
    const targetKey = typeof targetParam === "string" ? targetParam : selfKey;
    const target = get(targetKey, `${context} (${action} target)`);
    if (!target) return;

    if (action === "type" || action === "key") {
      if (target.type !== "Terminal") {
        issues.push(`${context}: action "${action}" needs a Terminal target, got ${target.type}`);
      }
      if (targetParam !== undefined && targetKey === selfKey && self.type !== "Terminal") {
        issues.push(`${context}: action "${action}" needs a target Terminal element`);
      }
    } else if (action === "focus" || action === "zoom" || action === "close") {
      if (!LABEL_TYPES.has(target.type)) {
        issues.push(`${context}: action "${action}" needs a block target, got ${target.type}`);
      }
    }
  };

  for (const [key, raw] of Object.entries(elements)) {
    const element = asElement(raw);
    if (!element?.on) continue;
    for (const [event, bindings] of Object.entries(element.on)) {
      if (event !== "mount") {
        issues.push(`elements.${key}: unsupported event "${event}" (only "mount" is supported)`);
        continue;
      }
      const list = Array.isArray(bindings) ? bindings : [bindings];
      list.forEach((binding, index) => {
        const context = `elements.${key}.on.mount${list.length > 1 ? `[${index}]` : ""}`;
        if (!binding || typeof binding !== "object" || typeof binding.action !== "string") {
          issues.push(`${context}: binding must have a string action`);
          return;
        }
        if (!knownActions.has(binding.action)) {
          issues.push(`${context}: unknown action "${binding.action}"`);
          return;
        }
        const params = (binding.params ?? {}) as Record<string, unknown>;
        const schema = actionSchemas[binding.action];
        if (schema) {
          const parsed = schema.safeParse(params);
          if (!parsed.success) {
            for (const issue of parsed.error?.issues ?? []) {
              const p = issue.path.length ? issue.path.join(".") : "params";
              issues.push(`${context} (${binding.action}): ${p}: ${issue.message}`);
            }
          }
        }
        checkTarget(binding.action, params, key, element, context);
      });
    }
  }

  const workspace = asElement(elements[spec.root]);
  const focusKey = workspace?.props.focus;
  if (typeof focusKey === "string") {
    const focusElement = get(focusKey, "Workspace.focus");
    if (focusElement && !LABEL_TYPES.has(focusElement.type)) {
      issues.push(`Workspace.focus: "${focusKey}" must be a block element, got ${focusElement.type}`);
    }
  }

  if (issues.length) throw new SpecError(issues);
  return spec;
}
