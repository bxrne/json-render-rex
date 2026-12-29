import {
  defineSchema,
  type PromptContext,
  type PromptTemplate,
} from "@json-render/core";

export const rexDefaultRules = [
  "Output a complete json-render-rex spec as a single JSON object, or as JSONL JSON-Patch lines (RFC 6902) that build one. Do not wrap output in prose or code fences.",
  "The root element MUST be a Workspace. Only Window elements may be children of a Workspace. Only block elements (Terminal, Files, Onboarding, DialTunnel, ListenTunnel) or Split elements may be children of a Window or a Split.",
  "A Split element MUST have exactly two children: the first goes in the before (left/top) slot, the second in the after (right/bottom) slot. Use Split for multi-pane layouts.",
  "A Window with one child uses that element as its layout. A Window with several children lays them out left to right in a horizontal row.",
  "Every child key must exist in elements, and no element may be referenced twice or form a cycle. Leaf block elements MUST have an empty children array.",
  "Terminal.command runs a program directly instead of an interactive shell. To type into an interactive shell after it starts, put the text in Terminal.initial_input and end it with a newline to run it.",
  "Use Workspace.label to name the session and Window.label or a block's label prop to name tabs and panes. Choose short, descriptive labels.",
  "Element on.mount runs immediate actions after rendering: type, key, focus, zoom, open, select, close. Use it for follow-up input or to show the session in the Rex client.",
  "Do not use actions for effects a prop already covers: use Terminal.initial_input for typing at startup, Workspace.focus for focusing a block, and label props for naming.",
  "Only set cwd or working_dir to a directory the user named or that is known to exist (such as ~ or the current project directory). Files blocks and some terminals fail to start when the directory does not exist.",
  "Children of a Window or Split render in layout order: before-side first, then after-side. Keep element keys stable and descriptive.",
];

const EXAMPLE = `{
  "root": "workspace",
  "elements": {
    "workspace": {
      "type": "Workspace",
      "props": { "label": "api-dev", "cwd": "~", "focus": "server" },
      "children": ["win-dev"]
    },
    "win-dev": {
      "type": "Window",
      "props": { "label": "Dev" },
      "children": ["dev-split"]
    },
    "dev-split": {
      "type": "Split",
      "props": { "direction": "horizontal", "ratio": 0.65 },
      "children": ["server", "shell"]
    },
    "server": {
      "type": "Terminal",
      "props": { "label": "server", "command": ["pnpm", "dev"] },
      "children": []
    },
    "shell": {
      "type": "Terminal",
      "props": { "label": "shell", "initial_input": "git status\\n" },
      "children": []
    }
  }
}`;

const promptTemplate: PromptTemplate = (ctx: PromptContext) => {
  const options = ctx.options;
  const system =
    options.system ??
    "You build Rex workspaces. Rex is a terminal multiplexer with sessions, windows (tabs), and blocks (panes). You emit a json-render-rex spec: a JSON tree constrained to the Rex block catalog. The renderer turns it into a live Rex session shown in the user's Rex client. Never emit arbitrary code; only catalog components, props, and actions.";

  const catalogData = ctx.catalog as {
    components: Record<
      string,
      { description?: string; props: unknown; example?: unknown }
    >;
    actions: Record<string, { description?: string; params: unknown }>;
  };

  const lines: string[] = [system, "", "OUTPUT FORMAT"];

  lines.push(
    "Output a single JSON object with this shape:",
    '{ "root": "<element key>", "elements": { "<key>": { "type": "<Component>", "props": { ... }, "children": ["<key>", ...] } } }',
    "",
    "You may also stream JSONL RFC 6902 JSON-Patch lines instead (one patch per line):",
    '{"op":"add","path":"/root","value":"workspace"}',
    '{"op":"add","path":"/elements/workspace","value":{"type":"Workspace","props":{"label":"api-dev"},"children":["win"]}}',
    '{"op":"add","path":"/elements/win","value":{"type":"Window","props":{"label":"Dev"},"children":[]}}',
    "",
    "Top-level key `root` names the workspace element. `children` holds element keys, not inline elements. Leaf block elements use an empty children array.",
  );

  lines.push("", "AVAILABLE COMPONENTS");
  for (const [name, def] of Object.entries(catalogData.components)) {
    lines.push(`- ${name}: ${def.description ?? ""}`);
    lines.push(`  props: ${ctx.formatZodType(def.props as never)}`);
    if (def.example !== undefined) {
      lines.push(`  example props: ${JSON.stringify(def.example)}`);
    }
  }

  lines.push("", "AVAILABLE ACTIONS (used in element.on.mount)");
  for (const [name, def] of Object.entries(catalogData.actions)) {
    lines.push(`- ${name}: ${def.description ?? ""}`);
    lines.push(`  params: ${ctx.formatZodType(def.params as never)}`);
  }
  lines.push(
    '  Bind one action with: "on": { "mount": { "action": "<name>", "params": { ... } } }',
    "  Or bind several in order with an array value.",
  );

  lines.push("", "EXAMPLE");
  lines.push(EXAMPLE);

  lines.push("", "RULES");
  for (const rule of [...rexDefaultRules, ...(options.customRules ?? [])]) {
    lines.push(`- ${rule}`);
  }

  return lines.join("\n");
};

/**
 * The json-render-rex schema.
 *
 * A spec is a flat element tree, just like json-render's React schema:
 *
 *   {
 *     "root": "workspace",
 *     "elements": {
 *       "workspace": { "type": "Workspace", "props": {}, "children": ["win"] },
 *       "win":       { "type": "Window",    "props": {}, "children": ["term"] },
 *       "term":      { "type": "Terminal",  "props": { "command": ["ls"] }, "children": [] }
 *     }
 *   }
 *
 * Rendering a spec creates (or extends) a Rex session whose layout is built
 * from the spec's element tree.
 */
export const schema = defineSchema(
  (s) => ({
    spec: s.object({
      /** Root element key. Must name a Workspace element. */
      root: s.string(),
      /** Flat map of elements by key. */
      elements: s.record(
        s.object({
          /** Component type from the catalog. */
          type: s.ref("catalog.components"),
          /** Component props, validated against the catalog. */
          props: s.propsOf("catalog.components"),
          /** Child element keys. */
          children: s.array(s.string()),
          /**
           * Actions to run when an element is created. Rex has no click or
           * submit events, so "mount" is the only event.
           */
          on: { ...s.eventsOf("catalog.components"), ...s.optional() },
        }),
      ),
    }),

    catalog: s.object({
      components: s.map({
        props: s.zod(),
        description: s.string(),
        events: s.array(s.string()),
        example: s.any(),
      }),
      actions: s.map({
        params: s.zod(),
        description: s.string(),
      }),
    }),
  }),
  {
    promptTemplate,
    defaultRules: rexDefaultRules,
  },
);

export type RexSchema = typeof schema;
