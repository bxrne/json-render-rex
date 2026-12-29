import { spawn } from "node:child_process";

export interface RexRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface RexRunOptions {
  input?: string;
  cwd?: string;
}

export interface RexRunner {
  run(args: string[], options?: RexRunOptions): Promise<RexRunResult>;
}

export class RexError extends Error {
  readonly args: string[];
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;

  constructor(args: string[], result: RexRunResult) {
    const detail = (result.stderr || result.stdout || "unknown error").trim();
    super(`rex ${args.join(" ")} failed (exit ${result.exitCode}): ${detail}`);
    this.name = "RexError";
    this.args = args;
    this.exitCode = result.exitCode;
    this.stdout = result.stdout;
    this.stderr = result.stderr;
  }
}

/** Runs the `rex` CLI as a child process. */
export class RexCli implements RexRunner {
  readonly binary: string;

  constructor(binary = process.env.REX_BIN || "rex") {
    this.binary = binary;
  }

  run(args: string[], options: RexRunOptions = {}): Promise<RexRunResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.binary, args, {
        cwd: options.cwd,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => (stdout += chunk));
      child.stderr.on("data", (chunk: string) => (stderr += chunk));
      child.on("error", (error) => reject(error));
      child.on("close", (code) => {
        resolve({ stdout, stderr, exitCode: code ?? 1 });
      });
      if (options.input !== undefined) child.stdin.write(options.input);
      child.stdin.end();
    });
  }
}

export interface RexSession {
  session_id: string;
  label?: string;
}

export interface RexCreateWindowResult {
  window_id: string;
  block_ids: string[];
  revision?: number;
}

export interface RexCreateSessionResult {
  session_id: string;
  initial_windows?: RexCreateWindowResult[];
}

export interface LayoutBlockNode {
  block: {
    flavor: string;
    label?: string;
    options?: Record<string, unknown>;
  };
}

export interface LayoutSplitNode {
  split: {
    direction: "horizontal" | "vertical";
    before: LayoutNode;
    after: LayoutNode;
    ratio?: number;
  };
}

export type LayoutNode = LayoutBlockNode | LayoutSplitNode;

export interface CreateSessionRequest {
  label?: string;
  initial_windows?: Array<{
    window_label?: string;
    layout: LayoutNode;
  }>;
}

export interface NewWindowRequest {
  session_id: string;
  window_label?: string;
  layout: LayoutNode;
  focus?: boolean;
}

/**
 * Typed wrapper around the Rex control API. It covers the small surface
 * json-render-rex needs, so the renderer never has to know CLI details.
 */
export class RexClient {
  readonly runner: RexRunner;

  constructor(runner: RexRunner = new RexCli()) {
    this.runner = runner;
  }

  private async runJson<T>(args: string[], input?: string): Promise<T> {
    const result = await this.runner.run(args, input === undefined ? {} : { input });
    if (result.exitCode !== 0) throw new RexError(args, result);
    const text = result.stdout.trim();
    if (!text) return null as T;
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new Error(
        `rex returned invalid JSON for "${args.join(" ")}": ${(error as Error).message}\n${text.slice(0, 500)}`,
      );
    }
  }

  async api<T = unknown>(
    method: string,
    args: object = {},
    options: { session?: string } = {},
  ): Promise<T> {
    const argv = ["api", "call"];
    if (options.session) argv.push("-s", options.session);
    argv.push(method, "-");
    return this.runJson<T>(argv, JSON.stringify(args));
  }

  async listSessions(): Promise<RexSession[]> {
    const result = await this.api<{ sessions?: RexSession[] }>("session.list");
    return result?.sessions ?? [];
  }

  /** Resolve a session ID, full label, or unique prefix of either. */
  async resolveSession(ref: string): Promise<string> {
    if (ref.startsWith("session:")) return ref;
    const sessions = await this.listSessions();
    const exact = sessions.find((s) => s.label === ref || s.session_id === ref);
    if (exact) return exact.session_id;
    const matches = sessions.filter(
      (s) =>
        s.session_id.endsWith(ref) ||
        (s.label && s.label.toLowerCase() === ref.toLowerCase()),
    );
    if (matches.length === 1) return matches[0]!.session_id;
    if (matches.length > 1) {
      throw new Error(
        `session "${ref}" is ambiguous: ${matches.map((s) => `${s.session_id} (${s.label ?? "unlabelled"})`).join(", ")}`,
      );
    }
    throw new Error(
      `session "${ref}" was not found. Sessions: ${sessions.map((s) => `${s.session_id} (${s.label ?? "unlabelled"})`).join(", ") || "none"}`,
    );
  }

  createSession(request: CreateSessionRequest): Promise<RexCreateSessionResult> {
    return this.api<RexCreateSessionResult>("session.create", request);
  }

  newWindow(request: NewWindowRequest): Promise<RexCreateWindowResult> {
    return this.api<RexCreateWindowResult>("session.new_window", request);
  }

  focusBlock(sessionId: string, blockId: string): Promise<unknown> {
    return this.api("session.focus_block", { session_id: sessionId, block_id: blockId });
  }

  focusWindow(sessionId: string, windowId: string): Promise<unknown> {
    return this.api("session.focus_window", { session_id: sessionId, window_id: windowId });
  }

  zoomBlock(sessionId: string, blockId: string, on?: boolean): Promise<unknown> {
    const args: Record<string, unknown> = { session_id: sessionId, block_id: blockId };
    if (on !== undefined) args.zoom = on;
    return this.api("session.zoom_block", args);
  }

  closeBlock(sessionId: string, blockId: string): Promise<unknown> {
    return this.api("block.close", { session_id: sessionId, block_id: blockId });
  }

  typeText(sessionId: string, blockId: string, data: string): Promise<unknown> {
    return this.api("block.method", {
      session_id: sessionId,
      block_id: blockId,
      method: "write",
      args: { data },
    });
  }

  async sendKeys(sessionId: string, blockId: string, keys: string[]): Promise<void> {
    const args = ["send-key", "-s", sessionId, "-b", blockId, ...keys];
    const result = await this.runner.run(args);
    if (result.exitCode !== 0) throw new RexError(args, result);
  }

  async selectSession(sessionId: string, client?: string): Promise<void> {
    const args: string[] = [];
    if (client) args.push("-C", client);
    args.push("do", "session.select", `session_id=${sessionId}`, "--json");
    const result = await this.runner.run(args);
    if (result.exitCode !== 0) throw new RexError(args, result);
  }

  async open(target: string, client?: string): Promise<void> {
    const args: string[] = [];
    if (client) args.push("-C", client);
    args.push("open", target);
    const result = await this.runner.run(args);
    if (result.exitCode !== 0) throw new RexError(args, result);
  }
}
