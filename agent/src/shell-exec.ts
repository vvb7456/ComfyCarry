import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
  truncateTail,
  type TruncationResult,
} from "@earendil-works/pi-coding-agent";

export const BASH_UPDATE_THROTTLE_MS = 100;
const EXIT_STDIO_GRACE_MS = 100;
const OUTPUT_FILE_MODE = 0o600;
const MAX_TIMEOUT_MS = 2_147_483_647;
const MAX_TIMEOUT_SECONDS = MAX_TIMEOUT_MS / 1000;

export type OutputFileResult =
  | { kind: "saved"; path: string }
  | { kind: "failed"; error: string };

export interface OutputFileStream {
  readonly result: OutputFileResult;
  write(data: Buffer): void;
  close(): Promise<OutputFileResult>;
}

export interface ShellOutputSnapshot {
  content: string;
  truncation: TruncationResult;
  fullOutputFile?: OutputFileResult;
}

export class ShellTimeoutError extends Error {
  readonly shellExit?: { exitCode: number; afterSeconds: number };

  constructor(timeout: number, shellExit?: { exitCode: number; afterSeconds: number }) {
    super(`timeout:${timeout}`);
    this.shellExit = shellExit;
  }
}

export function resolveTimeoutMs(timeout: number | undefined): number | undefined {
  if (timeout === undefined) return undefined;
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new Error("Invalid timeout: must be a finite number of seconds");
  }
  const timeoutMs = timeout * 1000;
  if (timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error(`Invalid timeout: maximum is ${MAX_TIMEOUT_SECONDS} seconds`);
  }
  return timeoutMs;
}

function createOutputFilePath(prefix: string, extension: string): string {
  return join(tmpdir(), `${prefix}-${randomBytes(8).toString("hex")}${extension}`);
}

export function createOutputFileStream(prefix: string, extension: string): OutputFileStream {
  const filePath = createOutputFilePath(prefix, extension);
  // `wx` never follows an existing symlink; mode 0o600 restricts private output to owner.
  const stream = createWriteStream(filePath, { mode: OUTPUT_FILE_MODE, flags: "wx" });
  let result: OutputFileResult = { kind: "saved", path: filePath };
  let opened = false;
  let removed: Promise<void> | undefined;

  stream.once("open", () => {
    opened = true;
  });
  stream.on("error", (cause) => {
    if (result.kind === "saved") {
      result = { kind: "failed", error: cause.message };
    }
    if (opened) {
      removed ??= rm(filePath, { force: true }).catch(() => {});
    }
  });

  // Wait for `close`, not `finish`, so delayed ENOSPC/EDQUOT flush errors settle first.
  const closed = new Promise<void>((resolve) => stream.once("close", resolve));

  return {
    get result() {
      return result;
    },
    write(data: Buffer) {
      if (result.kind === "saved" && stream.writable) {
        stream.write(data);
      }
    },
    async close() {
      if (!stream.destroyed) {
        stream.end();
      }
      await closed;
      await removed;
      return result;
    },
  };
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf-8");
}

/**
 * Verbatim port of Pi's OutputAccumulator:
 * streaming UTF-8 decode, bounded rolling tail aligned to UTF-8 boundaries,
 * and automatic spill of full raw output to a 0o600 temp file when limits are exceeded.
 */
export class OutputAccumulator {
  readonly maxLines: number;
  readonly maxBytes: number;
  private readonly maxRollingBytes: number;
  private readonly tempFilePrefix: string;
  private readonly decoder = new TextDecoder();
  private rawChunks: Buffer[] = [];
  private tailText = "";
  private tailBytes = 0;
  private tailStartsAtLineBoundary = true;
  private totalRawBytes = 0;
  private totalDecodedBytes = 0;
  private completedLines = 0;
  private totalLines = 0;
  private currentLineBytes = 0;
  private hasOpenLine = false;
  private finished = false;
  private tempFile?: OutputFileStream;

  constructor(options: { maxLines?: number; maxBytes?: number; tempFilePrefix?: string } = {}) {
    this.maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.maxRollingBytes = Math.max(this.maxBytes * 2, 1);
    this.tempFilePrefix = options.tempFilePrefix ?? "pi-bash";
  }

  append(data: Buffer): void {
    if (this.finished) return;
    this.totalRawBytes += data.length;
    this.appendDecodedText(this.decoder.decode(data, { stream: true }));
    if (this.tempFile || this.shouldUseTempFile()) {
      this.ensureTempFile().write(data);
    } else if (data.length > 0) {
      this.rawChunks.push(data);
    }
  }

  finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.appendDecodedText(this.decoder.decode());
    if (this.shouldUseTempFile()) {
      this.ensureTempFile();
    }
  }

  snapshot(options: { persistIfTruncated?: boolean; maxBytes?: number; maxLines?: number } = {}): ShellOutputSnapshot {
    const maxLines = options.maxLines ?? this.maxLines;
    const maxBytes = options.maxBytes ?? this.maxBytes;
    const tailTruncation = truncateTail(this.getRetainedText(), { maxLines, maxBytes });
    const truncated = this.totalLines > maxLines || this.totalDecodedBytes > maxBytes;
    const truncatedBy = truncated
      ? (tailTruncation.truncatedBy ?? (this.totalDecodedBytes > maxBytes ? "bytes" : "lines"))
      : null;
    const truncation: TruncationResult = {
      ...tailTruncation,
      truncated,
      truncatedBy,
      totalLines: this.totalLines,
      totalBytes: this.totalDecodedBytes,
      maxLines,
      maxBytes,
    };
    if (options.persistIfTruncated && truncation.truncated) {
      this.ensureTempFile();
    }
    return {
      content: truncation.content,
      truncation,
      fullOutputFile: this.tempFile?.result,
    };
  }

  async closeTempFile(): Promise<void> {
    await this.tempFile?.close();
  }

  getLastLineBytes(): number {
    return this.currentLineBytes;
  }

  private appendDecodedText(text: string): void {
    if (text.length === 0) return;
    const bytes = byteLength(text);
    this.totalDecodedBytes += bytes;
    this.tailText += text;
    this.tailBytes += bytes;
    if (this.tailBytes > this.maxRollingBytes * 2) {
      this.trimTail();
    }
    let newlines = 0;
    let lastNewline = -1;
    for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
      newlines += 1;
      lastNewline = i;
    }
    if (newlines === 0) {
      this.currentLineBytes += bytes;
      this.hasOpenLine = true;
    } else {
      this.completedLines += newlines;
      const tail = text.slice(lastNewline + 1);
      this.currentLineBytes = byteLength(tail);
      this.hasOpenLine = tail.length > 0;
    }
    this.totalLines = this.completedLines + (this.hasOpenLine ? 1 : 0);
  }

  private trimTail(): void {
    const buffer = Buffer.from(this.tailText, "utf-8");
    if (buffer.length <= this.maxRollingBytes) {
      this.tailBytes = buffer.length;
      return;
    }
    let start = buffer.length - this.maxRollingBytes;
    while (start < buffer.length && (buffer[start] & 0xc0) === 0x80) {
      start += 1;
    }
    this.tailStartsAtLineBoundary = start === 0 ? this.tailStartsAtLineBoundary : buffer[start - 1] === 0x0a;
    this.tailText = buffer.subarray(start).toString("utf-8");
    this.tailBytes = byteLength(this.tailText);
  }

  private getRetainedText(): string {
    const clippedText = this.getSnapshotText();
    return clippedText.trim().length === 0 ? this.tailText : clippedText;
  }

  private getSnapshotText(): string {
    if (this.tailStartsAtLineBoundary) return this.tailText;
    const firstNewline = this.tailText.indexOf("\n");
    return firstNewline === -1 ? this.tailText : this.tailText.slice(firstNewline + 1);
  }

  private shouldUseTempFile(): boolean {
    return (
      this.totalRawBytes > this.maxBytes ||
      this.totalDecodedBytes > this.maxBytes ||
      this.totalLines > this.maxLines
    );
  }

  private ensureTempFile(): OutputFileStream {
    if (this.tempFile) return this.tempFile;
    const tempFile = createOutputFileStream(this.tempFilePrefix, ".log");
    this.tempFile = tempFile;
    for (const chunk of this.rawChunks) {
      tempFile.write(chunk);
    }
    this.rawChunks = [];
    return tempFile;
  }
}

export function outputFileDetails(snapshot: ShellOutputSnapshot): {
  fullOutputPath?: string;
  fullOutputError?: string;
} {
  const file = snapshot.fullOutputFile;
  if (!file) return {};
  return file.kind === "saved" ? { fullOutputPath: file.path } : { fullOutputError: file.error };
}

export function formatShellOutput(
  accumulator: OutputAccumulator,
  snapshot: ShellOutputSnapshot,
  emptyText = "(no output)"
): { text: string; truncation?: TruncationResult; fullOutputPath?: string; fullOutputError?: string } {
  const truncation = snapshot.truncation;
  let text = snapshot.content || emptyText;
  if (!truncation.truncated) {
    return { text };
  }
  const file = snapshot.fullOutputFile;
  const fullOutput =
    file?.kind === "failed"
      ? `Could not save the full output: ${file.error}`
      : file?.path
        ? `Full output: ${file.path}`
        : "Output truncated";
  const startLine = truncation.totalLines - truncation.outputLines + 1;
  const endLine = truncation.totalLines;
  if (truncation.lastLinePartial) {
    const lastLineSize = formatSize(accumulator.getLastLineBytes());
    text += `\n\n[Showing last ${formatSize(truncation.outputBytes)} of line ${startLine} (line is ${lastLineSize}). ${fullOutput}]`;
  } else if (truncation.truncatedBy === "lines") {
    text += `\n\n[Showing lines ${startLine}-${endLine} of ${truncation.totalLines}. ${fullOutput}]`;
  } else {
    text += `\n\n[Showing lines ${startLine}-${endLine} of ${truncation.totalLines} (${formatSize(truncation.maxBytes)} limit). ${fullOutput}]`;
  }
  return {
    text,
    truncation,
    ...outputFileDetails(snapshot),
  };
}

export function appendShellStatus(text: string, status: string): string {
  return `${text ? `${text}\n\n` : ""}${status}`;
}

/**
 * Verbatim port of Pi's waitForChildProcess:
 * waits for process exit without hanging forever on inherited stdio handles
 * held open by detached background descendants (re-arms 100ms idle timer on data).
 */
export function waitForChildProcess(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let exited = false;
    let exitCode: number | null = null;
    let postExitTimer: ReturnType<typeof setTimeout> | undefined;
    let stdoutEnded = child.stdout === null;
    let stderrEnded = child.stderr === null;

    const cleanup = () => {
      if (postExitTimer) {
        clearTimeout(postExitTimer);
        postExitTimer = undefined;
      }
      child.removeListener("error", onError);
      child.removeListener("exit", onExit);
      child.removeListener("close", onClose);
      child.stdout?.removeListener("end", onStdoutEnd);
      child.stderr?.removeListener("end", onStderrEnd);
      child.stdout?.removeListener("data", onData);
      child.stderr?.removeListener("data", onData);
    };

    const finalize = (code: number | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve(code);
    };

    const maybeFinalizeAfterExit = () => {
      if (!exited || settled) return;
      if (stdoutEnded && stderrEnded) {
        finalize(exitCode);
      }
    };

    const armIdleTimer = () => {
      if (postExitTimer) clearTimeout(postExitTimer);
      postExitTimer = setTimeout(() => finalize(exitCode), EXIT_STDIO_GRACE_MS);
    };

    const onData = () => {
      if (exited && !settled) armIdleTimer();
    };
    const onStdoutEnd = () => {
      stdoutEnded = true;
      maybeFinalizeAfterExit();
    };
    const onStderrEnd = () => {
      stderrEnded = true;
      maybeFinalizeAfterExit();
    };
    const onError = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const onExit = (code: number | null) => {
      exited = true;
      exitCode = code;
      maybeFinalizeAfterExit();
      if (!settled) armIdleTimer();
    };
    const onClose = (code: number | null) => {
      finalize(code);
    };

    child.stdout?.once("end", onStdoutEnd);
    child.stderr?.once("end", onStderrEnd);
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("error", onError);
    child.once("exit", onExit);
    child.once("close", onClose);
  });
}

function getTaskkillPath(): string {
  return join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
}

/** Verbatim port of Pi's killProcessTree. */
export function killProcessTree(pid: number): void {
  if (process.platform === "win32") {
    try {
      const child = spawn(getTaskkillPath(), ["/F", "/T", "/PID", String(pid)], {
        stdio: "ignore",
        detached: true,
        windowsHide: true,
      });
      child.once("error", () => {});
    } catch {
      // ignore
    }
    return;
  }

  if (process.platform === "darwin") {
    try {
      process.kill(-pid, "SIGSTOP");
    } catch {
      // ignore
    }
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already exited
    }
  }
}

export function killProcessTreeSync(pids: Iterable<number>): void {
  const list = Array.from(pids);
  if (list.length === 0) return;
  if (process.platform === "win32") {
    const pidArgs = list.flatMap((pid) => ["/PID", String(pid)]);
    spawnSync(getTaskkillPath(), ["/F", "/T", ...pidArgs], {
      stdio: "ignore",
      timeout: 2000,
      windowsHide: true,
    });
    return;
  }
  for (const pid of list) {
    killProcessTree(pid);
  }
}
