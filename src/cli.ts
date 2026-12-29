#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { catalog, type RexSpec } from "./catalog.js";
import { exampleSpec } from "./example.js";
import { renderSpec, specJsonSchema, systemPrompt } from "./render.js";
import { SpecError, parseSpec, validateSpec } from "./validate.js";

const HELP = `json-render-rex — generative UI for Rex clients

Render agent-authored JSON specs into Rex sessions, windows, and blocks.

Usage:
  json-render-rex apply <spec.json | -> [options]        Render a spec into Rex
  json-render-rex validate <spec.json | ->               Validate a spec
  json-render-rex prompt                                 Print the agent system prompt
  json-render-rex schema                                 Print the spec JSON Schema
  json-render-rex catalog                                Print components and actions
  json-render-rex example                                Print an example spec

Apply options:
  --session <ref>    Add windows to an existing session (ID, label, or prefix)
  --client <ref>     Rex client label or ID for select/open actions
  --dry-run          Validate and print the API request without calling Rex
  --rex <path>       Path to the rex binary (default: $REX_BIN or "rex")
  --json             Print machine-readable JSON

Common options:
  -h, --help         Show help
  --version          Show version

Specs can be a single JSON object or JSONL RFC 6902 JSON-Patch lines.
`;

function readInput(source: string): string {
  if (source === "-") return readFileSync(0, "utf8");
  return readFileSync(source, "utf8");
}

function humanSummary(result: Awaited<ReturnType<typeof renderSpec>>): string {
  const lines: string[] = [];
  if (result.dryRun) {
    lines.push("Dry run — no Rex changes were made.");
    lines.push("");
    lines.push(JSON.stringify(result.request, null, 2));
    return lines.join("\n");
  }
  lines.push(
    `Rendered session ${result.sessionId}${result.sessionLabel ? ` "${result.sessionLabel}"` : ""}`,
  );
  for (const window of result.windows) {
    lines.push(`  Window ${window.windowId}${window.label ? ` "${window.label}"` : ""}`);
    for (const block of window.blocks) {
      lines.push(
        `    ${block.type} ${block.blockId}${block.label ? ` "${block.label}"` : ""}`,
      );
    }
  }
  if (result.actions.length) {
    lines.push("  Actions:");
    for (const action of result.actions) {
      lines.push(`    ${action.action} on ${action.element} ${JSON.stringify(action.params)}`);
    }
  }
  return lines.join("\n");
}

function fail(error: unknown): never {
  if (error instanceof SpecError) {
    console.error(error.message);
  } else if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(String(error));
  }
  process.exit(1);
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      session: { type: "string" },
      client: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      rex: { type: "string" },
      json: { type: "boolean", default: false },
      strict: { type: "boolean", default: false },
      system: { type: "string" },
      rule: { type: "string", multiple: true },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", default: false },
    },
  });

  const [command = "help", ...rest] = positionals;

  if (values.version) {
    console.log("0.1.0");
    return;
  }
  if (values.help || command === "help") {
    console.log(HELP);
    return;
  }

  switch (command) {
    case "apply": {
      const source = rest[0];
      if (!source) {
        console.error("apply needs a spec file or - for stdin");
        process.exit(1);
      }
      try {
        const { spec } = parseSpec(readInput(source));
        const result = await renderSpec(spec, {
          session: values.session,
          client: values.client,
          dryRun: values["dry-run"],
          rexBinary: values.rex,
        });
        console.log(values.json ? JSON.stringify(result, null, 2) : humanSummary(result));
      } catch (error) {
        fail(error);
      }
      return;
    }

    case "validate": {
      const source = rest[0];
      if (!source) {
        console.error("validate needs a spec file or - for stdin");
        process.exit(1);
      }
      try {
        const { spec, format } = parseSpec(readInput(source));
        const validated = validateSpec(spec);
        const count = Object.keys((validated as RexSpec).elements).length;
        if (values.json) {
          console.log(
            JSON.stringify(
              { valid: true, format, elements: count, root: validated.root },
              null,
              2,
            ),
          );
        } else {
          console.log(`Valid json-render-rex spec (${count} element${count === 1 ? "" : "s"}, ${format})`);
        }
      } catch (error) {
        if (values.json && error instanceof SpecError) {
          console.log(JSON.stringify({ valid: false, issues: error.issues }, null, 2));
          process.exit(1);
        }
        fail(error);
      }
      return;
    }

    case "prompt": {
      console.log(systemPrompt({ system: values.system, customRules: values.rule }));
      return;
    }

    case "schema": {
      console.log(JSON.stringify(specJsonSchema({ strict: values.strict }), null, 2));
      return;
    }

    case "catalog": {
      const components = Object.entries(catalog.data.components).map(([name, def]) => ({
        name,
        description: def.description,
        example: def.example,
      }));
      const actions = Object.entries(catalog.data.actions).map(([name, def]) => ({
        name,
        description: def.description,
      }));
      console.log(
        JSON.stringify({ components, actions, schema: specJsonSchema({ strict: true }) }, null, 2),
      );
      return;
    }

    case "example": {
      console.log(JSON.stringify(exampleSpec, null, 2));
      return;
    }

    default: {
      console.error(`Unknown command: ${command}\n`);
      console.error(HELP);
      process.exit(1);
    }
  }
}

main().catch(fail);
