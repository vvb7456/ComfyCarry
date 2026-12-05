import { FILE_HEADERS_ONLY, formatPatch, structuredPatch } from "diff";

export type FileDiffStatus = "added" | "modified" | "deleted";

export interface FileDiffInfo {
  path: string;
  status: FileDiffStatus;
  patch: string;
  additions: number;
  deletions: number;
  first_changed_line?: number;
}

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function normalizeToLF(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function buildWholeFileDiff(
  filePath: string,
  before: string,
  after: string,
  status: FileDiffStatus
): FileDiffInfo | undefined {
  const added = before === "";
  const text = added ? after : before;
  if (text === "") return undefined;

  const sign = added ? "+" : "-";
  const endedWithNewline = text.endsWith("\n");
  const body = endedWithNewline ? text.slice(0, -1) : text;
  let lineCount = 1;
  for (let idx = body.indexOf("\n"); idx !== -1; idx = body.indexOf("\n", idx + 1)) {
    lineCount += 1;
  }

  const header = `--- ${filePath}\n+++ ${filePath}\n`;
  const range = added ? `@@ -0,0 +1,${lineCount} @@` : `@@ -1,${lineCount} +0,0 @@`;
  const trailer = endedWithNewline ? "" : "\\ No newline at end of file\n";
  const patch = `${header}${range}\n${sign}${body.replaceAll("\n", `\n${sign}`)}\n${trailer}`;

  return {
    path: filePath,
    status,
    patch,
    additions: added ? lineCount : 0,
    deletions: added ? 0 : lineCount,
    first_changed_line: 1,
  };
}

export function buildTextFileDiff(
  filePath: string,
  before: string,
  after: string,
  status: FileDiffStatus = "modified",
  contextLines = 4
): FileDiffInfo | undefined {
  const cleanPath = filePath.trim();
  if (!cleanPath) return undefined;

  const normBefore = normalizeToLF(before);
  const normAfter = normalizeToLF(after);
  if (normBefore === normAfter) return undefined;

  if (normBefore === "" || normAfter === "") {
    return buildWholeFileDiff(cleanPath, normBefore, normAfter, status);
  }

  const structured = structuredPatch(
    cleanPath,
    cleanPath,
    normBefore,
    normAfter,
    undefined,
    undefined,
    { context: contextLines }
  );
  if (structured.hunks.length === 0) return undefined;

  let additions = 0;
  let deletions = 0;
  let firstChangedLine: number | undefined;

  for (const hunk of structured.hunks) {
    let curNewLine = hunk.newStart;
    for (const line of hunk.lines) {
      const prefix = line[0];
      if (prefix === "+") {
        additions += 1;
        if (firstChangedLine === undefined) firstChangedLine = Math.max(1, curNewLine);
        curNewLine += 1;
      } else if (prefix === "-") {
        deletions += 1;
        if (firstChangedLine === undefined) firstChangedLine = Math.max(1, curNewLine);
      } else if (prefix === " ") {
        curNewLine += 1;
      }
    }
  }

  if (additions === 0 && deletions === 0) return undefined;

  const patch = formatPatch(structured, FILE_HEADERS_ONLY);
  return {
    path: cleanPath,
    status,
    patch,
    additions,
    deletions,
    ...(firstChangedLine !== undefined ? { first_changed_line: firstChangedLine } : {}),
  };
}

interface ParsedPatchStats {
  additions: number;
  deletions: number;
  firstChangedLine?: number;
  inferredStatus: FileDiffStatus;
  headerPath?: string;
}

function stripPatchHeaderPath(raw: string): string {
  const tabIdx = raw.indexOf("\t");
  return (tabIdx === -1 ? raw : raw.slice(0, tabIdx)).trim();
}

function parseUnifiedPatchStats(patch: string): ParsedPatchStats {
  const lines = normalizeToLF(patch).split("\n");
  let additions = 0;
  let deletions = 0;
  let firstChangedLine: number | undefined;
  let oldRemaining = 0;
  let newRemaining = 0;
  let curNewLine = 1;
  let hunkCount = 0;
  let firstHunkOldStart = 0;
  let firstHunkOldCount = 0;
  let firstHunkNewStart = 0;
  let firstHunkNewCount = 0;
  let rawOldPath: string | undefined;
  let rawNewPath: string | undefined;

  for (const line of lines) {
    if (oldRemaining > 0 || newRemaining > 0) {
      if (line.startsWith("+")) {
        newRemaining -= 1;
        additions += 1;
        if (firstChangedLine === undefined) firstChangedLine = Math.max(1, curNewLine);
        curNewLine += 1;
        continue;
      }
      if (line.startsWith("-")) {
        oldRemaining -= 1;
        deletions += 1;
        if (firstChangedLine === undefined) firstChangedLine = Math.max(1, curNewLine);
        continue;
      }
      if (line.startsWith(" ")) {
        oldRemaining -= 1;
        newRemaining -= 1;
        curNewLine += 1;
        continue;
      }
      if (line.startsWith("\\")) {
        continue;
      }
      if (line === "" && oldRemaining > 0 && newRemaining > 0) {
        oldRemaining -= 1;
        newRemaining -= 1;
        curNewLine += 1;
        continue;
      }
      oldRemaining = 0;
      newRemaining = 0;
    }

    const match = HUNK_HEADER_RE.exec(line);
    if (match) {
      const oldStart = Number(match[1]);
      const oldCount = match[2] !== undefined ? Number(match[2]) : 1;
      const newStart = Number(match[3]);
      const newCount = match[4] !== undefined ? Number(match[4]) : 1;
      if (hunkCount === 0) {
        firstHunkOldStart = oldStart;
        firstHunkOldCount = oldCount;
        firstHunkNewStart = newStart;
        firstHunkNewCount = newCount;
      }
      hunkCount += 1;
      oldRemaining = oldCount;
      newRemaining = newCount;
      curNewLine = newStart;
      continue;
    }

    if (hunkCount === 0) {
      if (line.startsWith("--- ")) {
        rawOldPath = stripPatchHeaderPath(line.slice(4));
      } else if (line.startsWith("+++ ")) {
        rawNewPath = stripPatchHeaderPath(line.slice(4));
      }
    }
  }

  let headerPath: string | undefined;
  const isGitPrefix =
    Boolean(rawOldPath?.startsWith("a/")) && Boolean(rawNewPath?.startsWith("b/"));
  if (rawNewPath && rawNewPath !== "/dev/null") {
    headerPath = isGitPrefix ? rawNewPath.slice(2) : rawNewPath;
  } else if (rawOldPath && rawOldPath !== "/dev/null") {
    headerPath = isGitPrefix ? rawOldPath.slice(2) : rawOldPath;
  }

  let inferredStatus: FileDiffStatus = "modified";
  if (hunkCount === 1 && firstHunkOldStart === 0 && firstHunkOldCount === 0 && additions > 0 && deletions === 0) {
    inferredStatus = "added";
  } else if (hunkCount === 1 && firstHunkNewStart === 0 && firstHunkNewCount === 0 && deletions > 0 && additions === 0) {
    inferredStatus = "deleted";
  }

  return { additions, deletions, firstChangedLine, inferredStatus, headerPath };
}

function isValidStatus(value: unknown): value is FileDiffStatus {
  return value === "added" || value === "modified" || value === "deleted";
}

function readPositiveInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }
  return undefined;
}

function readNonNegativeInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return undefined;
}

export function extractFileDiff(input: {
  toolName?: string;
  args?: Record<string, unknown>;
  details?: unknown;
  isError?: boolean;
}): FileDiffInfo | undefined {
  if (input.isError) return undefined;
  if (!input.details || typeof input.details !== "object" || Array.isArray(input.details)) {
    return undefined;
  }

  const rawDetails = input.details as Record<string, unknown>;
  const candidate =
    rawDetails.file_diff && typeof rawDetails.file_diff === "object" && !Array.isArray(rawDetails.file_diff)
      ? (rawDetails.file_diff as Record<string, unknown>)
      : rawDetails;

  if (typeof candidate.patch !== "string" || !candidate.patch.trim()) {
    return undefined;
  }

  const patch = candidate.patch;
  const stats = parseUnifiedPatchStats(patch);
  const explicitAdditions = readNonNegativeInt(candidate.additions);
  const explicitDeletions = readNonNegativeInt(candidate.deletions);
  const additions = explicitAdditions ?? stats.additions;
  const deletions = explicitDeletions ?? stats.deletions;

  if (additions === 0 && deletions === 0) {
    return undefined;
  }

  const resolvedPath =
    (typeof candidate.path === "string" && candidate.path.trim()) ||
    (typeof candidate.file === "string" && candidate.file.trim()) ||
    (typeof input.args?.path === "string" && input.args.path.trim()) ||
    stats.headerPath ||
    "";
  if (!resolvedPath) return undefined;

  const status: FileDiffStatus = isValidStatus(candidate.status)
    ? candidate.status
    : stats.inferredStatus;

  const firstChangedLine =
    readPositiveInt(candidate.first_changed_line) ??
    readPositiveInt(candidate.firstChangedLine) ??
    stats.firstChangedLine;

  return {
    path: resolvedPath,
    status,
    patch,
    additions,
    deletions,
    ...(firstChangedLine !== undefined ? { first_changed_line: firstChangedLine } : {}),
  };
}
