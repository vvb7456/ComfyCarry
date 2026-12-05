import fs from "node:fs";
import path from "node:path";

export const MAX_AGENTS_MD_BYTES = 16 * 1024;

export interface AgentsMdInfo {
  exists: boolean;
  path: string;
  content: string;
  bytes: number;
  max_bytes: number;
  workspace_agents_md?: {
    exists: boolean;
    path: string;
  };
}

export interface ProjectContextFile {
  path: string;
  content: string;
}

export function getUserAgentsMdPath(dataDir: string): string {
  return path.join(dataDir, "AGENTS.md");
}

export function getWorkspaceAgentsMdPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, "AGENTS.md");
}

function truncateUtf8Bytes(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, "utf8");
  if (buf.byteLength <= maxBytes) {
    return { text, truncated: false };
  }
  let end = maxBytes;
  // Avoid splitting a multi-byte UTF-8 sequence (continuation bytes match 0b10xxxxxx).
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end--;
  }
  return {
    text: `${buf.subarray(0, end).toString("utf8").trimEnd()}\n\n[truncated to ${maxBytes} bytes]`,
    truncated: true,
  };
}

export function readUserAgentsMd(dataDir: string, workspaceRoot?: string): AgentsMdInfo {
  const userPath = getUserAgentsMdPath(dataDir);
  let exists = false;
  let content = "";
  let bytes = 0;

  try {
    if (fs.existsSync(userPath) && fs.statSync(userPath).isFile()) {
      const raw = fs.readFileSync(userPath, "utf8");
      if (raw.trim()) {
        exists = true;
        content = raw;
        bytes = Buffer.byteLength(raw, "utf8");
      }
    }
  } catch {
    exists = false;
    content = "";
    bytes = 0;
  }

  let workspaceInfo: { exists: boolean; path: string } | undefined;
  if (workspaceRoot) {
    const wsPath = getWorkspaceAgentsMdPath(workspaceRoot);
    if (path.resolve(wsPath) !== path.resolve(userPath)) {
      let wsExists = false;
      try {
        if (fs.existsSync(wsPath) && fs.statSync(wsPath).isFile()) {
          wsExists = Boolean(fs.readFileSync(wsPath, "utf8").trim());
        }
      } catch {
        wsExists = false;
      }
      workspaceInfo = { exists: wsExists, path: wsPath };
    }
  }

  return {
    exists,
    path: userPath,
    content,
    bytes,
    max_bytes: MAX_AGENTS_MD_BYTES,
    ...(workspaceInfo ? { workspace_agents_md: workspaceInfo } : {}),
  };
}

export function writeUserAgentsMd(
  dataDir: string,
  content: string,
  workspaceRoot?: string
): { ok: true; info: AgentsMdInfo } | { ok: false; status: number; error: string } {
  if (typeof content !== "string") {
    return { ok: false, status: 400, error: "content must be a string" };
  }
  const normalized = content.replace(/\r\n/g, "\n");
  const userPath = getUserAgentsMdPath(dataDir);

  if (!normalized.trim()) {
    try {
      fs.rmSync(userPath, { force: true });
    } catch (err) {
      return {
        ok: false,
        status: 500,
        error: `Failed to remove AGENTS.md: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    return { ok: true, info: readUserAgentsMd(dataDir, workspaceRoot) };
  }

  const byteLen = Buffer.byteLength(normalized, "utf8");
  if (byteLen > MAX_AGENTS_MD_BYTES) {
    return {
      ok: false,
      status: 400,
      error: `AGENTS.md exceeds maximum size of ${MAX_AGENTS_MD_BYTES} bytes (got ${byteLen} bytes)`,
    };
  }

  try {
    fs.mkdirSync(path.dirname(userPath), { recursive: true });
    const tmpPath = `${userPath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, normalized, "utf8");
    fs.renameSync(tmpPath, userPath);
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: `Failed to write AGENTS.md: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return { ok: true, info: readUserAgentsMd(dataDir, workspaceRoot) };
}

/**
 * Load only whitelisted AGENTS.md files (never recursing into ComfyUI/ or custom_nodes/).
 * Missing or whitespace-only files are omitted so no empty <project_context> is ever injected.
 */
export function loadProjectContextFiles(
  dataDir: string,
  workspaceRoot: string
): ProjectContextFile[] {
  const candidates = [getUserAgentsMdPath(dataDir), getWorkspaceAgentsMdPath(workspaceRoot)];
  const seen = new Set<string>();
  const files: ProjectContextFile[] = [];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);

    try {
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) continue;
      const raw = fs.readFileSync(resolved, "utf8").replace(/\r\n/g, "\n").trim();
      if (!raw) continue;
      const { text } = truncateUtf8Bytes(raw, MAX_AGENTS_MD_BYTES);
      files.push({ path: resolved, content: text });
    } catch {
      // Skip unreadable files silently
    }
  }

  return files;
}
