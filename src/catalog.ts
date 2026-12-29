import type { InferSpec } from "@json-render/core";
import { z } from "zod";
import { schema, type RexSchema } from "./schema.js";

const label = z.string().min(1).max(128);

// Rex expects env values as string, number, null (remove) or false (remove).
const envValue = z.union([z.string(), z.number(), z.literal(false), z.null()]);

export const terminalProps = z.object({
  label: label.optional().describe("Pane label"),
  command: z
    .array(z.string())
    .optional()
    .describe("Program and arguments to run instead of an interactive shell"),
  cwd: z.string().optional().describe("Working directory to start in"),
  shell: z
    .string()
    .optional()
    .describe("Shell to start, or to run command through; 'none' starts command directly"),
  interactive: z
    .boolean()
    .optional()
    .describe("Read the shell's interactive startup files before running command"),
  login: z.boolean().optional().describe("Start the shell as a login shell"),
  path_prepend: z.array(z.string()).optional().describe("Directories to prepend to PATH"),
  env: z.record(z.string(), envValue).optional().describe("Environment changes"),
  initial_input: z
    .string()
    .optional()
    .describe("Text typed into the terminal once its program starts; end with newline to run a command"),
  size: z
    .object({
      columns: z.number().int().min(1).max(65535),
      rows: z.number().int().min(1).max(65535),
    })
    .optional()
    .describe("Starting terminal size"),
  theme: z
    .object({
      foreground: z.string().optional(),
      background: z.string().optional(),
      cursor: z.string().optional(),
      palette: z.array(z.string()).optional(),
      scheme: z.enum(["light", "dark"]).optional(),
    })
    .optional()
    .describe("Terminal color theme"),
});

export const filesProps = z.object({
  label: label.optional().describe("Pane label"),
  working_dir: z
    .string()
    .optional()
    .describe("Directory that relative paths in file requests resolve against"),
});

export const onboardingProps = z.object({
  label: label.optional().describe("Pane label"),
  step: z.string().optional().describe("Walkthrough step to start on"),
});

export const dialTunnelProps = z.object({
  label: label.optional().describe("Pane label"),
  host: z.string().optional().describe("Host to connect to; required unless path is given"),
  port: z.number().int().min(1).max(65535).optional().describe("Port to connect to"),
  path: z.string().optional().describe("Unix socket to connect to instead of host and port"),
  client_address: z
    .string()
    .optional()
    .describe("Where the client listens for connections it sends through the tunnel"),
});

export const listenTunnelProps = z.object({
  label: label.optional().describe("Pane label"),
  address: z.string().optional().describe("IP address to listen on; defaults to 127.0.0.1"),
  port: z.number().int().min(0).max(65535).optional().describe("Port to listen on"),
  path: z.string().optional().describe("Unix socket to listen on instead of address and port"),
  ssh_agent: z
    .boolean()
    .optional()
    .describe("Make this tunnel the SSH agent of every terminal in the session"),
  client_target: z
    .string()
    .optional()
    .describe("Where the client connects accepted connections onward"),
});

export const workspaceProps = z.object({
  label: label.optional().describe("Session label"),
  client: z
    .string()
    .optional()
    .describe("Rex client label or ID to show the session in and to run select/open actions on"),
  session: z
    .string()
    .optional()
    .describe("Existing session ID or label to add windows to instead of creating a session"),
  cwd: z
    .string()
    .optional()
    .describe("Default working directory for terminals and file blocks that omit cwd"),
  focus: z
    .string()
    .optional()
    .describe("Element key of the block to focus after rendering"),
});

export const windowProps = z.object({
  label: label.optional().describe("Window (tab) label"),
  focus: z.boolean().optional().describe("Make this the active window after rendering"),
});

export const splitProps = z.object({
  direction: z
    .enum(["horizontal", "vertical"])
    .describe("horizontal places the first child left of the second; vertical places it above"),
  ratio: z
    .number()
    .gt(0)
    .lt(1)
    .optional()
    .describe("Fraction of space given to the first (before) child; defaults to 0.5"),
});

export const actionParams = {
  type: z.object({
    text: z.string().describe("Text to type into the terminal"),
    enter: z.boolean().optional().describe("Press Enter after typing the text"),
    target: z.string().optional().describe("Element key of the Terminal to type into"),
  }),
  key: z.object({
    key: z.string().describe("Key(s) to press, such as enter or ctrl+c"),
    target: z.string().optional().describe("Element key of the Terminal to send keys to"),
  }),
  focus: z.object({
    target: z.string().optional().describe("Element key of the block to focus"),
  }),
  zoom: z.object({
    target: z.string().optional().describe("Element key of the block to zoom"),
    on: z.boolean().optional().describe("True to zoom, false to restore; omit to toggle"),
  }),
  open: z.object({
    target: z.string().describe("URL or file path to open on the Rex client"),
  }),
  select: z.object({
    session: z.string().optional().describe("Session ID or label to show; defaults to the rendered session"),
  }),
  close: z.object({
    target: z.string().optional().describe("Element key of the block to close"),
  }),
} as const;

export const catalog = schema.createCatalog({
  components: {
    Workspace: {
      props: workspaceProps,
      description:
        "Root container. Maps to one Rex session. Its children are Windows (tabs).",
      events: ["mount"],
      example: { label: "api-dev", client: "macbook", cwd: "~/src/api" },
    },
    Window: {
      props: windowProps,
      description:
        "A Rex window (tab) in the session. Its children form the window layout: one block or Split, or several blocks laid out left to right.",
      events: ["mount"],
      example: { label: "Dev" },
    },
    Split: {
      props: splitProps,
      description:
        "Splits a window's space between exactly two children: before (left/top) and after (right/bottom).",
      events: ["mount"],
      example: { direction: "horizontal", ratio: 0.6 },
    },
    Terminal: {
      props: terminalProps,
      description:
        "A terminal block. Runs an interactive shell, or a command with command. This is the main building block of Rex UIs.",
      events: ["mount"],
      example: { label: "server", command: ["pnpm", "dev"], cwd: "~/src/api" },
    },
    Files: {
      props: filesProps,
      description:
        "A filesystem block that copies files between this machine and the Rex client.",
      events: ["mount"],
      example: { label: "files", working_dir: "~/src/api" },
    },
    Onboarding: {
      props: onboardingProps,
      description: "Rex's setup walkthrough, shown by the client.",
      events: ["mount"],
      example: { step: "" },
    },
    DialTunnel: {
      props: dialTunnelProps,
      description:
        "A tunnel block that connects to a fixed host and port (or Unix socket) for each stream the client opens, like ssh -L.",
      events: ["mount"],
      example: { label: "db", host: "localhost", port: 5432, client_address: "127.0.0.1:15432" },
    },
    ListenTunnel: {
      props: listenTunnelProps,
      description:
        "A tunnel block that listens on an address or Unix socket and has the client connect each accepted connection onward, like ssh -R.",
      events: ["mount"],
      example: { label: "web", port: 3000, client_target: "localhost:3000" },
    },
  },
  actions: {
    type: {
      params: actionParams.type,
      description:
        "Type text into a Terminal block (defaults to the element carrying the binding).",
    },
    key: {
      params: actionParams.key,
      description:
        "Press one or more keys in a Terminal block (defaults to the element carrying the binding).",
    },
    focus: {
      params: actionParams.focus,
      description: "Focus a block (defaults to the element carrying the binding).",
    },
    zoom: {
      params: actionParams.zoom,
      description: "Zoom a block to fill its window, or restore the layout.",
    },
    open: {
      params: actionParams.open,
      description: "Open a URL or file on the Rex client's machine.",
    },
    select: {
      params: actionParams.select,
      description: "Show a session in the Rex client.",
    },
    close: {
      params: actionParams.close,
      description: "Close a block (defaults to the element carrying the binding).",
    },
  },
});

export type RexCatalog = typeof catalog;
export type RexSpec = InferSpec<typeof schema.definition, typeof catalog.data>;
export type { RexSchema };

export const SYSTEM_PROMPT_INTRO = `You build Rex workspaces. Rex is a terminal multiplexer with sessions, windows (tabs), and blocks (panes). You emit a json-render-rex spec: a JSON tree constrained to the Rex block catalog. The renderer turns it into a live Rex session shown in the user's Rex client. Never emit arbitrary code; only catalog components, props, and actions.`;
