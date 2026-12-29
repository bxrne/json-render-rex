---
name: json-render-rex
description: Build, change, or arrange UI in Rex clients (sessions, windows, splits, terminal panes, file blocks, tunnels) by generating a constrained JSON spec and rendering it with the json-render-rex CLI. Use when the user wants a Rex workspace layout, multiple command panes, or a generated dashboard/terminal layout shown in their Rex client.
---

# json-render-rex

Use `json-render-rex` to turn a declarative JSON spec into a live Rex session and layout. It is the [json-render](https://json-render.dev) model (catalog → spec → prompt → renderer) targeting Rex blocks instead of React components.

## When to use

- The user asks for a Rex workspace, layout, tabs, splits, panes, terminals, logs pane, test pane, or file pane.
- The user asks to run several commands side by side in Rex.
- The user wants to add windows to an existing Rex session.
- Do not use it for editing files or running a single command — use `rex` directly for simple cases.

## Prerequisites

- `json-render-rex` must be on `PATH` (`command -v json-render-rex`). If not:
  - Find a checkout or installed copy (for example `~/.fx/skills/json-render-rex`) containing `package.json`, then:
    ```bash
    cd <that-dir> && pnpm install && pnpm build
    ```
    Run it as `node dist/cli.js ...`, or `npm link` to get a global `json-render-rex` (ask the user before linking globally).
- Rex must be running: `rex whoami`. If it fails, tell the user rather than starting another server.

## Workflow

1. **Read the live catalog first:**
   ```bash
   json-render-rex prompt
   ```
   It prints the available components, props, actions, output format, and rules. Follow it exactly — it is the source of truth. `json-render-rex example` shows a valid spec; `json-render-rex catalog` lists component metadata plus JSON Schema.

2. **Write a spec to a temp file** (JSON preferred, or JSONL RFC 6902 patches):
   ```bash
   spec=$(mktemp /tmp/rex-spec.XXXXXX.json)
   cat > "$spec" <<'EOF'
   { "root": "...", "elements": { ... } }
   EOF
   ```

3. **Validate** and fix every issue:
   ```bash
   json-render-rex validate "$spec"
   ```
   Validation is offline; no Rex calls happen.

4. **Optionally preview** the exact Rex API payload:
   ```bash
   json-render-rex apply "$spec" --dry-run
   ```

5. **Render:**
   ```bash
   # new session
   json-render-rex apply "$spec" --json

   # add windows to an existing session (ID, label, or unique prefix)
   json-render-rex apply "$spec" --session <id-or-label> --json
   ```
   Add `--client <label-or-id>` to choose the Rex client for `select`/`open` actions (overrides `Workspace.client`).

6. **Report the result:** the returned `sessionId`, `sessionLabel`, window labels, and block IDs/labels. If you created a throwaway test session, say how to close it (`rex session kill <sessionId>`) and only kill it when the user asks.

## Spec rules (quick reference)

- Flat tree: `{ "root": "<key>", "elements": { "<key>": { "type", "props", "children" } } }`. `children` are element keys, not inline elements.
- `root` MUST be a `Workspace`. Workspace children are `Window`s. Window and `Split` children are blocks or `Split`s.
- `Split` has exactly two children: first `before` (left/top), second `after` (right/bottom). Optional `ratio` in `(0, 1)`.
- A `Window` with several children lays them out as equal-width horizontal columns.
- Leaf blocks (`Terminal`, `Files`, `Onboarding`, `DialTunnel`, `ListenTunnel`) must have `"children": []`.
- Components: `Workspace` → session; `Window` → tab; `Split` → layout; `Terminal` → `com.superlogical.terminal.shell`; `Files` → `com.superlogical.fs.fs`; `Onboarding`; `DialTunnel`; `ListenTunnel`.
- `Terminal`: use `command` for a program, or omit it for an interactive shell. `initial_input` is typed when the terminal starts — end it with `\n` to run it.
- Only point `cwd` / `working_dir` at directories that exist on the Rex server (for example `~` or a known project directory). `Files` fails to start if the directory is missing.
- `Workspace.focus` is the element key of the block to focus after rendering. `Window.focus: true` marks the active tab (last one wins unless `Workspace.focus` is set).
- `on.mount` actions run in tree order after creation: `type`, `key`, `focus`, `zoom`, `open`, `select`, `close`. Only `mount` is supported. Prefer props when they cover the effect (`initial_input`, `Workspace.focus`, labels).

Minimal spec:

```json
{
  "root": "workspace",
  "elements": {
    "workspace": { "type": "Workspace", "props": { "label": "dev", "cwd": "~" }, "children": ["win"] },
    "win": { "type": "Window", "props": { "label": "Dev" }, "children": ["split"] },
    "split": { "type": "Split", "props": { "direction": "horizontal", "ratio": 0.6 }, "children": ["server", "shell"] },
    "server": { "type": "Terminal", "props": { "label": "server", "command": ["pnpm", "dev"] }, "children": [] },
    "shell": { "type": "Terminal", "props": { "label": "shell", "initial_input": "git status\n" }, "children": [] }
  }
}
```

## Errors and safety

- `SpecError` lists every issue (missing element, cycle, wrong children, bad action target, bad props). Fix the spec and re-validate; do not bypass validation.
- Rex errors (`bad_request`, `not_found`, `session_not_found`) usually mean a missing `cwd`, unknown session ref, invalid client, or a missing block flavor. Report the exact message; do not retry blindly.
- `select` and `open` drive the Rex client and require Remote Control to be enabled. If the client refuses, show the user its message.
- Rendering into an existing session only appends windows; it does not mutate or close existing ones. Never close the user's blocks or sessions unless asked.

## CLI quick reference

```text
json-render-rex prompt                                  # catalog + format + rules
json-render-rex example                                 # valid example spec
json-render-rex validate FILE|-                         # offline validation
json-render-rex apply FILE|- [--session REF] [--client REF] [--dry-run] [--rex PATH] [--json]
json-render-rex catalog                                 # components, actions, schema
json-render-rex schema [--strict]                       # JSON Schema for structured output
```

`apply` accepts a file path or `-` for stdin.
