import type { RexSpec } from "./catalog.js";

export const exampleSpec = {
  root: "workspace",
  elements: {
    workspace: {
      type: "Workspace",
      props: { label: "api-dev", cwd: "~", focus: "server" },
      children: ["win-dev", "win-logs"],
    },
    "win-dev": {
      type: "Window",
      props: { label: "Dev" },
      children: ["dev-split"],
    },
    "dev-split": {
      type: "Split",
      props: { direction: "horizontal", ratio: 0.65 },
      children: ["server", "shell"],
    },
    server: {
      type: "Terminal",
      props: { label: "server", command: ["sh", "-c", "echo server; sleep 3600"] },
      children: [],
    },
    shell: {
      type: "Terminal",
      props: { label: "shell", initial_input: "echo ready\n" },
      children: [],
    },
    "win-logs": {
      type: "Window",
      props: { label: "Logs", focus: true },
      children: ["logs-split"],
    },
    "logs-split": {
      type: "Split",
      props: { direction: "vertical", ratio: 0.5 },
      children: ["tests", "files"],
    },
    tests: {
      type: "Terminal",
      props: { label: "tests", command: ["sh", "-c", "echo tests; sleep 3600"] },
      children: [],
    },
    files: {
      type: "Files",
      props: { label: "files" },
      children: [],
    },
  },
} satisfies RexSpec;
