export { catalog, actionParams, SYSTEM_PROMPT_INTRO } from "./catalog.js";
export type { RexCatalog, RexSpec, RexSchema } from "./catalog.js";
export { exampleSpec } from "./example.js";
export { renderSpec, buildCreateSessionRequest, systemPrompt, specJsonSchema } from "./render.js";
export type {
  RenderOptions,
  RenderResult,
  RenderedBlock,
  RenderedWindow,
  PlannedAction,
  ExecutedAction,
} from "./render.js";
export {
  RexCli,
  RexClient,
  RexError,
  type RexRunner,
  type RexRunResult,
  type RexSession,
  type CreateSessionRequest,
  type NewWindowRequest,
  type LayoutNode,
} from "./rex.js";
export { SpecError, parseSpec, validateSpec } from "./validate.js";
export { schema } from "./schema.js";
