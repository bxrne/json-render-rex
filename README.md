# json-render-rex

**Generative UI for Rex clients.** Your agent emits a JSON spec from a catalog of Rex blocks; `json-render-rex` turns it into live Rex windows, splits, terminals, and panes.

Built on [json-render](https://json-render.dev), the generative UI framework from Vercel Labs ([vercel-labs/json-render](https://github.com/vercel-labs/json-render)). It uses `@json-render/core` for the catalog, spec, and prompt plumbing, and replaces React components with Rex blocks.

```bash
json-render-rex prompt                 # catalog + spec format + rules (for the agent)
json-render-rex apply - --json         # render a spec from stdin
```

## Get your agent using it in 2 minutes

**1. Build and put the CLI on your `PATH`:**

```bash
pnpm install
pnpm build
npm link                          # gives you a global `json-render-rex`
# or: alias json-render-rex="node $PWD/dist/cli.js"
```

**2. Paste this into your agent's instructions** (`AGENTS.md`, system prompt, or skill):

```md
## Rex UI with json-render-rex
To build or change UI in Rex, first run `json-render-rex prompt` and follow it exactly.
Write a json-render-rex spec (JSON or JSONL patches) to a file, validate it with
`json-render-rex validate FILE`, then render it:
- new session:      json-render-rex apply FILE --json
- existing session: json-render-rex apply FILE --session <id-or-label> --json
Only use catalog components, props, and actions. Report the returned session ID and labels.
```

**3. Ask for a workspace:**

> "Set up a dev workspace for this repo: server on the left, shell on the right, and logs/tests in a second tab. Show it in my Rex client."

The agent reads `json-render-rex prompt`, writes a spec, validates it, and runs `json-render-rex apply`. Done. The renderer creates the session and returns its ID.

> If your agent supports a system prompt, you can also paste the output of `json-render-rex prompt` directly into it — that gives the full catalog and rules up front.

That's the whole integration. `json-render-rex prompt` is always the source of truth; `prompt`, `catalog`, and `--help` cover the full reference.

A ready-made [SKILL.md](SKILL.md) is included for agent harnesses that support skills; it wraps the same workflow with safety notes and a quick spec reference.

## Manual quick start

```bash
pnpm dev validate examples/workspace.json
pnpm dev apply examples/workspace.json --dry-run   # show the Rex API request
pnpm dev apply examples/workspace.json             # create a live session
```

`examples/workspace.json` creates an `api-dev` session with a `Dev` tab (server + shell) and a `Logs` tab (tests + files). Clean up test sessions with `rex session kill <id>`.

## Spec at a glance

```json
{
  "root": "workspace",
  "elements": {
    "workspace": { "type": "Workspace", "props": { "label": "api-dev", "cwd": "~" }, "children": ["win"] },
    "win":       { "type": "Window",    "props": { "label": "Dev" }, "children": ["split"] },
    "split":     { "type": "Split",     "props": { "direction": "horizontal", "ratio": 0.65 }, "children": ["server", "shell"] },
    "server":    { "type": "Terminal",  "props": { "label": "server", "command": ["pnpm", "dev"] }, "children": [] },
    "shell":     { "type": "Terminal",  "props": { "label": "shell", "initial_input": "git status\n" }, "children": [] }
  }
}
```

- `root` names the `Workspace`; `children` are element keys.
- `Workspace` → session, `Window` → tab, leaf blocks → panes.
- `Split` takes exactly two children: `before` (left/top), `after` (right/bottom), plus optional `ratio`.
- A `Window` with several children lays them out as equal-width horizontal columns.
- Specs can also be JSONL JSON-Patch lines (json-render streaming format).
- No arbitrary code: only catalog components, props, and actions. Validation rejects missing keys, cycles, invalid children, and bad action targets.

### Components

| Component | Rex block | Key props |
| --- | --- | --- |
| `Workspace` | session | `label`, `client`, `session`, `cwd`, `focus` |
| `Window` | tab | `label`, `focus` |
| `Split` | layout | `direction`, `ratio` |
| `Terminal` | terminal shell | `label`, `command`, `cwd`, `initial_input`, `env`, `shell`, `interactive`, `size`, `theme` |
| `Files` | file transfer | `label`, `working_dir` |
| `Onboarding` | setup walkthrough | `label`, `step` |
| `DialTunnel` | `ssh -L`-style tunnel | `label`, `host`, `port`, `path`, `client_address` |
| `ListenTunnel` | `ssh -R`-style tunnel | `label`, `address`, `port`, `path`, `ssh_agent`, `client_target` |

### Actions (`on.mount`)

Run after an element is created, in tree order:

```json
"on": { "mount": [
  { "action": "type", "params": { "text": "echo ready", "enter": true } },
  { "action": "focus", "params": {} }
] }
```

`type`, `key`, `focus`, `zoom`, `close` target a block element; `open` takes a URL/file; `select` brings a session to the front.

## CLI

```text
json-render-rex apply <spec.json | -> [--session <ref>] [--client <ref>] [--dry-run] [--rex <path>] [--json]
json-render-rex validate <spec.json | ->
json-render-rex prompt [--system <text>] [--rule <text> ...]
json-render-rex schema [--strict]
json-render-rex catalog
json-render-rex example
```

- `--session` appends windows to an existing session (ID, label, or unique prefix).
- `--client` picks the Rex client for `select`/`open`; overrides `Workspace.client`.
- `--dry-run` prints the exact `session.create` / `session.new_window` request without calling Rex.

## Notes

- `select` and `open` need Remote Control enabled in Rex.
- Only point `cwd` / `working_dir` at directories that exist; `Files` blocks fail to start otherwise.
- New sessions use one atomic `session.create`; existing sessions get one `session.new_window` per `Window`.
- Requires pnpm 11+, Node 22.13+, and a running Rex server (`rex whoami`).
- pnpm self-management is intentionally off: `@pnpm/exe` dropped macOS x64 after 11.0.4, so Intel Macs need a local pnpm 11 binary.

## Development

```bash
pnpm install
pnpm typecheck
pnpm test      # 11 unit tests, no Rex server needed
pnpm build
```

Library usage: `renderSpec`, `validateSpec`, `parseSpec`, `systemPrompt`, `specJsonSchema`, and `RexClient` are exported from `json-render-rex` (see `src/index.ts`). `renderSpec` accepts a custom `runner` for tests or other transports.
