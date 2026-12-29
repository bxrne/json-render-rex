import assert from "node:assert/strict";
import test from "node:test";
import { exampleSpec } from "../src/example.js";
import {
  buildCreateSessionRequest,
  renderSpec,
  type LayoutNode,
} from "../src/index.js";
import type { RexRunOptions, RexRunResult, RexRunner } from "../src/rex.js";
import { SpecError, parseSpec, validateSpec } from "../src/validate.js";

function leaves(node: LayoutNode): number {
  return "block" in node ? 1 : leaves(node.split.before) + leaves(node.split.after);
}

/** Deterministic in-memory Rex that records every CLI invocation. */
class FakeRex implements RexRunner {
  calls: Array<{ args: string[]; input?: string }> = [];
  windowCounter = 0;

  async run(args: string[], options: RexRunOptions = {}): Promise<RexRunResult> {
    this.calls.push({ args, input: options.input });
    const ok = (value: unknown): RexRunResult => ({
      stdout: value === undefined ? "" : JSON.stringify(value),
      stderr: "",
      exitCode: 0,
    });

    if (args[0] === "api" && args[1] === "call") {
      const method = args[args.length - 2]!;
      const payload = JSON.parse(options.input ?? "{}") as Record<string, any>;
      switch (method) {
        case "session.create": {
          const windows = (payload.initial_windows ?? []) as Array<{ layout: LayoutNode }>;
          const initial_windows = windows.map((window, index) => ({
            window_id: `window:${index}`,
            block_ids: Array.from({ length: leaves(window.layout) }, (_, i) => `block:${index}-${i}`),
            revision: 1,
          }));
          return ok({ session_id: "session:test", initial_windows });
        }
        case "session.new_window": {
          const index = this.windowCounter++;
          const layout = payload.layout as LayoutNode;
          return ok({
            window_id: `window:new-${index}`,
            block_ids: Array.from({ length: leaves(layout) }, (_, i) => `block:new-${index}-${i}`),
            revision: 1,
          });
        }
        case "session.list":
          return ok({
            sessions: [
              { session_id: "session:existing", label: "work" },
              { session_id: "session:other", label: "other" },
            ],
          });
        case "block.method":
          return ok({ bytes_written: String(payload.args?.data ?? "").length });
        default:
          return ok({});
      }
    }

    // send-key, do session.select, open
    return ok(undefined);
  }

  findApi(method: string): Array<Record<string, any>> {
    return this.calls
      .filter((call) => call.args[0] === "api" && call.args[1] === "call")
      .filter((call) => call.args[call.args.length - 2] === method)
      .map((call) => JSON.parse(call.input ?? "{}"));
  }
}

test("the example spec is valid", () => {
  const spec = validateSpec(exampleSpec);
  assert.equal(spec.root, "workspace");
  assert.equal(Object.keys(spec.elements).length, 9);
});

test("buildCreateSessionRequest maps the element tree to a Rex layout", () => {
  const request = buildCreateSessionRequest(validateSpec(exampleSpec));
  assert.equal(request.label, "api-dev");
  assert.equal(request.initial_windows?.length, 2);

  const [dev, logs] = request.initial_windows!;
  assert.equal(dev!.window_label, "Dev");
  assert.deepEqual((dev!.layout as any).split, {
    direction: "horizontal",
    ratio: 0.65,
    before: {
      block: {
        flavor: "com.superlogical.terminal.shell",
        label: "server",
        options: {
          command: ["sh", "-c", "echo server; sleep 3600"],
          cwd: "~",
        },
      },
    },
    after: {
      block: {
        flavor: "com.superlogical.terminal.shell",
        label: "shell",
        options: { cwd: "~", initial_input: "echo ready\n" },
      },
    },
  });

  assert.equal(logs!.window_label, "Logs");
  assert.equal((logs!.layout as any).split.direction, "vertical");
  assert.equal(
    (logs!.layout as any).split.after.block.flavor,
    "com.superlogical.fs.fs",
  );
  assert.equal(
    (logs!.layout as any).split.after.block.options.working_dir,
    "~",
  );
});

test("a Window with several children becomes equal-width horizontal columns", () => {
  const spec = validateSpec({
    root: "w",
    elements: {
      w: { type: "Workspace", props: {}, children: ["win"] },
      win: { type: "Window", props: {}, children: ["a", "b", "c"] },
      a: { type: "Terminal", props: {}, children: [] },
      b: { type: "Terminal", props: {}, children: [] },
      c: { type: "Terminal", props: {}, children: [] },
    },
  });
  const request = buildCreateSessionRequest(spec);
  const layout = request.initial_windows![0]!.layout as any;
  assert.equal(layout.split.direction, "horizontal");
  assert.ok(Math.abs(layout.split.ratio - 1 / 3) < 1e-9);
  assert.equal(layout.split.before.block.flavor, "com.superlogical.terminal.shell");
  assert.ok(Math.abs(layout.split.after.split.ratio - 0.5) < 1e-9);
});

test("renderSpec creates a session, maps block IDs in layout order, and focuses", async () => {
  const fake = new FakeRex();
  const result = await renderSpec(exampleSpec, { runner: fake });

  assert.equal(result.dryRun, false);
  assert.equal(result.sessionId, "session:test");
  assert.equal(result.sessionLabel, "api-dev");

  const blocks = result.windows.flatMap((w) => w.blocks);
  assert.deepEqual(
    blocks.map((b) => [b.element, b.blockId]),
    [
      ["server", "block:0-0"],
      ["shell", "block:0-1"],
      ["tests", "block:1-0"],
      ["files", "block:1-1"],
    ],
  );
  assert.deepEqual(
    result.windows.map((w) => [w.element, w.windowId]),
    [
      ["win-dev", "window:0"],
      ["win-logs", "window:1"],
    ],
  );

  const focus = fake.findApi("session.focus_block");
  assert.deepEqual(focus, [
    { session_id: "session:test", block_id: "block:0-0" },
  ]);
});

test("renderSpec adds windows to an existing session", async () => {
  const fake = new FakeRex();
  const spec = {
    root: "w",
    elements: {
      w: { type: "Workspace", props: { session: "work" }, children: ["win"] },
      win: { type: "Window", props: { label: "Added" }, children: ["t"] },
      t: { type: "Terminal", props: { label: "t" }, children: [] },
    },
  };
  const result = await renderSpec(spec, { runner: fake });

  assert.equal(result.sessionId, "session:existing");
  assert.equal(result.windows[0]!.windowId, "window:new-0");
  assert.equal(result.windows[0]!.blocks[0]!.blockId, "block:new-0-0");
  assert.equal(fake.findApi("session.create").length, 0);
  const newWindow = fake.findApi("session.new_window");
  assert.equal(newWindow.length, 1);
  assert.equal(newWindow[0]!.session_id, "session:existing");
  assert.equal(newWindow[0]!.window_label, "Added");

  // The --session option overrides Workspace.session.
  const fake2 = new FakeRex();
  const result2 = await renderSpec(spec, { runner: fake2, session: "session:other" });
  assert.equal(result2.sessionId, "session:other");
});

test("renderSpec runs on.mount actions in tree order", async () => {
  const fake = new FakeRex();
  const spec = {
    root: "w",
    elements: {
      w: {
        type: "Workspace",
        props: { label: "acts" },
        children: ["win"],
        on: { mount: { action: "select", params: {} } },
      },
      win: { type: "Window", props: {}, children: ["a", "b"] },
      a: {
        type: "Terminal",
        props: { label: "a" },
        children: [],
        on: {
          mount: [
            { action: "type", params: { text: "echo hi", enter: true } },
            { action: "zoom", params: { on: true } },
          ],
        },
      },
      b: { type: "Terminal", props: { label: "b" }, children: [] },
    },
  };

  const result = await renderSpec(spec, { runner: fake, client: "macbook" });
  const blocks = result.windows[0]!.blocks;
  assert.equal(blocks[0]!.blockId, "block:0-0");
  assert.equal(blocks[1]!.blockId, "block:0-1");

  assert.deepEqual(
    result.actions.map((a) => [a.element, a.action]),
    [
      ["w", "select"],
      ["a", "type"],
      ["a", "zoom"],
    ],
  );

  const write = fake.findApi("block.method");
  assert.deepEqual(write, [
    {
      session_id: "session:test",
      block_id: "block:0-0",
      method: "write",
      args: { data: "echo hi\r" },
    },
  ]);
  assert.deepEqual(fake.findApi("session.zoom_block"), [
    { session_id: "session:test", block_id: "block:0-0", zoom: true },
  ]);

  const selectCall = fake.calls.find((c) => c.args[0] === "-C" && c.args[2] === "do");
  assert.ok(selectCall, "select should invoke rex -C macbook do session.select");
  assert.deepEqual(selectCall!.args, [
    "-C",
    "macbook",
    "do",
    "session.select",
    "session_id=session:test",
    "--json",
  ]);
});

test("open action accepts a URL and invokes rex open", async () => {
  const fake = new FakeRex();
  const spec = {
    root: "w",
    elements: {
      w: {
        type: "Workspace",
        props: { label: "open-check" },
        children: ["win"],
        on: { mount: { action: "open", params: { target: "https://example.com" } } },
      },
      win: { type: "Window", props: {}, children: ["t"] },
      t: { type: "Terminal", props: {}, children: [] },
    },
  };
  await renderSpec(spec, { runner: fake, client: "macbook" });
  const openCall = fake.calls.find((c) => c.args.includes("open"));
  assert.deepEqual(openCall!.args, [
    "-C",
    "macbook",
    "open",
    "https://example.com",
  ]);
});

test("renderSpec honours Window.focus when Workspace.focus is absent", async () => {
  const fake = new FakeRex();
  const spec = {
    root: "w",
    elements: {
      w: { type: "Workspace", props: {}, children: ["w1", "w2"] },
      w1: { type: "Window", props: {}, children: ["a"] },
      a: { type: "Terminal", props: {}, children: [] },
      w2: { type: "Window", props: { focus: true }, children: ["b"] },
      b: { type: "Terminal", props: {}, children: [] },
    },
  };
  await renderSpec(spec, { runner: fake });
  assert.deepEqual(fake.findApi("session.focus_window"), [
    { session_id: "session:test", window_id: "window:1" },
  ]);
});

test("renderSpec dry run does not touch Rex", async () => {
  const fake = new FakeRex();
  const result = await renderSpec(exampleSpec, { runner: fake, dryRun: true });
  assert.equal(fake.calls.length, 0);
  assert.equal(result.dryRun, true);
  assert.equal((result.request as any).label, "api-dev");
});

test("parseSpec accepts JSON and JSONL patch streams", () => {
  const json = parseSpec(JSON.stringify(exampleSpec));
  assert.equal(json.format, "json");

  const jsonl = [
    '{"op":"add","path":"/root","value":"w"}',
    '{"op":"add","path":"/elements/w","value":{"type":"Workspace","props":{},"children":["win"]}}',
    '{"op":"add","path":"/elements/win","value":{"type":"Window","props":{},"children":["t"]}}',
    '{"op":"add","path":"/elements/t","value":{"type":"Terminal","props":{},"children":[]}}',
  ].join("\n");
  const parsed = parseSpec(jsonl);
  assert.equal(parsed.format, "jsonl");
  const spec = validateSpec(parsed.spec);
  assert.equal((spec.elements.t as any).type, "Terminal");
});

function expectInvalid(spec: unknown, pattern: RegExp): void {
  assert.throws(
    () => validateSpec(spec),
    (error: unknown) => error instanceof SpecError && pattern.test(error.message),
  );
}

test("validation rejects structural errors", () => {
  expectInvalid(
    {
      root: "r",
      elements: { r: { type: "Terminal", props: {}, children: [] } },
    },
    /root must be a Workspace/,
  );

  expectInvalid(
    {
      root: "w",
      elements: {
        w: { type: "Workspace", props: {}, children: ["win"] },
        win: { type: "Window", props: {}, children: ["t"] },
        t: { type: "Terminal", props: {}, children: ["extra"] },
        extra: { type: "Terminal", props: {}, children: [] },
      },
    },
    /leaf block "t".*empty children array/,
  );

  expectInvalid(
    {
      root: "w",
      elements: {
        w: { type: "Workspace", props: {}, children: ["win"] },
        win: { type: "Window", props: {}, children: ["s"] },
        s: { type: "Split", props: { direction: "horizontal" }, children: ["a"] },
        a: { type: "Terminal", props: {}, children: [] },
      },
    },
    /Split "s" must have exactly two children/,
  );

  expectInvalid(
    {
      root: "w",
      elements: {
        w: { type: "Workspace", props: {}, children: ["win"] },
        win: { type: "Window", props: {}, children: ["t"] },
        t: { type: "Terminal", props: {}, children: [] },
        orphan: { type: "Terminal", props: {}, children: [] },
      },
    },
    /elements\.orphan: element is not reachable/,
  );

  expectInvalid(
    {
      root: "w",
      elements: {
        w: { type: "Workspace", props: {}, children: ["win"] },
        win: { type: "Window", props: {}, children: ["t"] },
        t: {
          type: "Terminal",
          props: {},
          children: [],
          on: { mount: { action: "typee", params: { text: "x" } } },
        },
      },
    },
    /Invalid input/,
  );

  expectInvalid(
    {
      root: "w",
      elements: {
        w: { type: "Workspace", props: {}, children: ["win"] },
        win: { type: "Window", props: {}, children: ["f"] },
        f: {
          type: "Files",
          props: {},
          children: [],
          on: { mount: { action: "type", params: { text: "x" } } },
        },
      },
    },
    /action "type" needs a Terminal target/,
  );

  expectInvalid(
    {
      root: "w",
      elements: {
        w: { type: "Workspace", props: { focus: "win" }, children: ["win"] },
        win: { type: "Window", props: {}, children: ["t"] },
        t: { type: "Terminal", props: {}, children: [] },
      },
    },
    /Workspace\.focus: "win" must be a block element/,
  );
});
