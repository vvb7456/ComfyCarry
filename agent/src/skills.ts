import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { getAgentLogger } from "./logger.js";
import type { AgentMode } from "./types.js";

export type SkillVisibility = "all" | "bash" | "native";
export type SkillFormat = "file" | "directory";

export interface SkillDiagnostic {
  type: "warning" | "error" | "collision";
  path: string;
  message: string;
}

export interface SkillMeta {
  name: string;
  description: string;
  modes: SkillVisibility;
  source: "builtin" | "user";
  format: SkillFormat;
  filePath: string;
  baseDir?: string;
  bytes: number;
}

export interface LoadedSkill extends SkillMeta {
  content: string;
  resources: string[];
}

export interface LoadedSkillResource {
  skillName: string;
  source: "builtin" | "user";
  modes: SkillVisibility;
  relativePath: string;
  filePath: string;
  bytes: number;
  content: string;
}

export const MAX_SKILL_BYTES = 64 * 1024;
export const MAX_SKILL_RESOURCE_BYTES = 64 * 1024;
// Reserve 8 KB headroom above MAX_SKILL_BYTES for the # Skill header and <bundled_resources> list.
export const MAX_SKILL_OUTPUT_CHARS = MAX_SKILL_BYTES + 8 * 1024;
export const MAX_SKILL_NAME_LENGTH = 64;
export const MAX_SKILL_DESCRIPTION_LENGTH = 1024;
export const MAX_SKILLS_PROMPT_CHARS = 8_000;

const MAX_RESOURCE_DEPTH = 3;
const MAX_RESOURCES_PER_SKILL = 64;
const BINARY_SNIFF_BYTES = 8 * 1024;
const MAX_META_CACHE_ENTRIES = 256;
const VALID_SKILL_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const IGNORED_DIR_NAMES = new Set(["node_modules", "__pycache__", ".git"]);

const skillLog = getAgentLogger("skills");
let lastLoggedDiagnosticSignature = "";

interface MetaCacheEntry {
  mtimeMs: number;
  size: number;
  fallbackStem: string;
  source: "builtin" | "user";
  format: SkillFormat;
  baseDir?: string;
  meta: SkillMeta | null;
  diagnostics: SkillDiagnostic[];
}

const skillMetaCache = new Map<string, MetaCacheEntry>();

function toPosixPath(p: string): string {
  return p.split(path.sep).join("/");
}

function resolveStatSafe(targetPath: string): fs.Stats | null {
  try {
    return fs.statSync(targetPath);
  } catch {
    return null;
  }
}

function resolveRealpathSafe(targetPath: string): string | null {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return null;
  }
}

function isPathInsideDir(realTarget: string, realBase: string): boolean {
  return realTarget === realBase || realTarget.startsWith(`${realBase}${path.sep}`);
}

function isLikelyBinaryFile(filePath: string): boolean {
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.allocUnsafe(BINARY_SNIFF_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, BINARY_SNIFF_BYTES, 0);
    return buf.subarray(0, bytesRead).includes(0);
  } catch {
    return true;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function extractStrictFrontmatter(
  raw: string,
  filePath: string,
  diagnostics: SkillDiagnostic[]
): { frontmatter: Record<string, unknown>; body: string } | null {
  const normalized = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const openMatch = /^---[ \t]*\n/.exec(normalized);
  if (!openMatch) {
    return { frontmatter: {}, body: normalized.trim() };
  }

  const afterOpen = normalized.slice(openMatch[0].length);
  const closeMatch = /(?:^|\n)---[ \t]*(?:\n|$)/.exec(afterOpen);
  if (!closeMatch) {
    diagnostics.push({
      type: "warning",
      path: filePath,
      message: "Unterminated YAML frontmatter delimiter; treating file as plain body.",
    });
    return { frontmatter: {}, body: normalized.trim() };
  }

  const yamlHeader = afterOpen.slice(0, closeMatch.index);
  const body = afterOpen.slice(closeMatch.index + closeMatch[0].length).trim();
  if (!yamlHeader.trim()) {
    return { frontmatter: {}, body };
  }

  try {
    const parsed = parseFrontmatter<Record<string, unknown>>(`---\n${yamlHeader}\n---\n`);
    const rawMap = parsed.frontmatter;
    const lowerMap: Record<string, unknown> = {};
    if (rawMap && typeof rawMap === "object" && !Array.isArray(rawMap)) {
      for (const [k, v] of Object.entries(rawMap)) {
        const key = k.trim().toLowerCase();
        if (key) lowerMap[key] = v;
      }
    }
    return { frontmatter: lowerMap, body };
  } catch (err) {
    diagnostics.push({
      type: "error",
      path: filePath,
      message: `Invalid YAML frontmatter: ${err instanceof Error ? err.message : String(err)}`,
    });
    return null;
  }
}

function normalizeSkillName(raw: string | undefined, fallbackStem: string): string | null {
  const candidate = (raw || fallbackStem)
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");
  if (
    !candidate ||
    candidate.length > MAX_SKILL_NAME_LENGTH ||
    candidate.includes("--") ||
    !VALID_SKILL_NAME_RE.test(candidate)
  ) {
    return null;
  }
  return candidate;
}

function normalizeVisibility(
  raw: unknown,
  filePath: string,
  diagnostics: SkillDiagnostic[]
): SkillVisibility {
  if (raw === undefined || raw === null || raw === "") {
    return "all";
  }
  if (Array.isArray(raw)) {
    const tokens = new Set(
      raw
        .map((item) => (typeof item === "string" ? item.trim().toLowerCase() : ""))
        .filter(Boolean)
    );
    const hasNative = tokens.has("native") || tokens.has("all");
    const hasBash = tokens.has("bash") || tokens.has("container") || tokens.has("all");
    if (hasNative && hasBash) return "all";
    if (hasBash) return "bash";
    if (hasNative) return "native";
  } else if (typeof raw === "string") {
    const val = raw.trim().toLowerCase();
    if (val === "all" || val === "") return "all";
    if (val === "bash" || val === "container") return "bash";
    if (val === "native") return "native";
  }
  diagnostics.push({
    type: "warning",
    path: filePath,
    message: `Unrecognized modes value ${JSON.stringify(raw)}; defaulting to "all".`,
  });
  return "all";
}

function extractFallbackDescription(body: string): string {
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    return trimmed.slice(0, 180);
  }
  return "";
}

function parseSkillContent(
  filePath: string,
  statSize: number,
  fallbackStem: string,
  source: "builtin" | "user",
  format: SkillFormat,
  baseDir: string | undefined,
  diagnostics: SkillDiagnostic[]
): { meta: SkillMeta; body: string } | null {
  if (statSize === 0) {
    diagnostics.push({
      type: "warning",
      path: filePath,
      message: "Skill file is empty and was skipped.",
    });
    return null;
  }
  if (statSize > MAX_SKILL_BYTES) {
    diagnostics.push({
      type: "error",
      path: filePath,
      message: `Skill file exceeds ${MAX_SKILL_BYTES} byte limit (${statSize} bytes) and was skipped.`,
    });
    return null;
  }

  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    diagnostics.push({
      type: "error",
      path: filePath,
      message: `Failed to read skill file: ${err instanceof Error ? err.message : String(err)}`,
    });
    return null;
  }

  const extracted = extractStrictFrontmatter(raw, filePath, diagnostics);
  if (!extracted) return null;
  const { frontmatter: meta, body } = extracted;
  if (!body) {
    diagnostics.push({
      type: "warning",
      path: filePath,
      message: "Skill body is empty after frontmatter and was skipped.",
    });
    return null;
  }

  const rawName = typeof meta.name === "string" ? meta.name : undefined;
  const name = normalizeSkillName(rawName, fallbackStem);
  if (!name) {
    diagnostics.push({
      type: "error",
      path: filePath,
      message: `Invalid skill name "${rawName || fallbackStem}" (must be 1-${MAX_SKILL_NAME_LENGTH} lowercase a-z, 0-9, single hyphens).`,
    });
    return null;
  }

  let description = "";
  if (typeof meta.description === "string" && meta.description.trim()) {
    description = meta.description.replace(/\s+/g, " ").trim();
    if (description.length > MAX_SKILL_DESCRIPTION_LENGTH) {
      diagnostics.push({
        type: "warning",
        path: filePath,
        message: `Skill "${name}" description exceeds ${MAX_SKILL_DESCRIPTION_LENGTH} characters (${description.length}); truncated for prompt index.`,
      });
      description = description.slice(0, MAX_SKILL_DESCRIPTION_LENGTH).trimEnd();
    }
  } else {
    description = extractFallbackDescription(body);
    if (!description) {
      diagnostics.push({
        type: "error",
        path: filePath,
        message: `Skill "${name}" is missing a description and has no fallback body paragraph.`,
      });
      return null;
    }
    diagnostics.push({
      type: "warning",
      path: filePath,
      message: `Skill "${name}" is missing frontmatter description; using first body paragraph as fallback.`,
    });
  }

  const modes = normalizeVisibility(meta.modes, filePath, diagnostics);
  return {
    meta: {
      name,
      description,
      modes,
      source,
      format,
      filePath,
      ...(baseDir ? { baseDir } : {}),
      bytes: statSize,
    },
    body,
  };
}

function readSkillMetaCached(
  filePath: string,
  fallbackStem: string,
  source: "builtin" | "user",
  format: SkillFormat,
  baseDir: string | undefined,
  diagnostics: SkillDiagnostic[]
): SkillMeta | null {
  const stat = resolveStatSafe(filePath);
  if (!stat || !stat.isFile()) {
    diagnostics.push({
      type: "error",
      path: filePath,
      message: "Skill file is not readable or not a regular file.",
    });
    return null;
  }

  const cached = skillMetaCache.get(filePath);
  if (
    cached &&
    cached.mtimeMs === stat.mtimeMs &&
    cached.size === stat.size &&
    cached.fallbackStem === fallbackStem &&
    cached.source === source &&
    cached.format === format &&
    cached.baseDir === baseDir
  ) {
    diagnostics.push(...cached.diagnostics);
    return cached.meta;
  }

  const localDiags: SkillDiagnostic[] = [];
  const parsed = parseSkillContent(
    filePath,
    stat.size,
    fallbackStem,
    source,
    format,
    baseDir,
    localDiags
  );
  if (skillMetaCache.size >= MAX_META_CACHE_ENTRIES) {
    skillMetaCache.clear();
  }
  skillMetaCache.set(filePath, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    fallbackStem,
    source,
    format,
    baseDir,
    meta: parsed ? parsed.meta : null,
    diagnostics: localDiags,
  });
  diagnostics.push(...localDiags);
  return parsed ? parsed.meta : null;
}

function scanSkillsMetaDir(
  dirPath: string,
  source: "builtin" | "user"
): { skills: SkillMeta[]; diagnostics: SkillDiagnostic[] } {
  const skills: SkillMeta[] = [];
  const diagnostics: SkillDiagnostic[] = [];
  if (!dirPath || !fs.existsSync(dirPath)) {
    return { skills, diagnostics };
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch (err) {
    diagnostics.push({
      type: "warning",
      path: dirPath,
      message: `Failed to read skills directory: ${err instanceof Error ? err.message : String(err)}`,
    });
    return { skills, diagnostics };
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));

  const seenRealFiles = new Set<string>();
  for (const entry of entries) {
    if (entry.name.startsWith(".") || IGNORED_DIR_NAMES.has(entry.name)) {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    const stat = resolveStatSafe(fullPath);
    if (!stat) {
      if (entry.isSymbolicLink()) {
        diagnostics.push({
          type: "warning",
          path: fullPath,
          message: "Skipped broken symlink in skills directory.",
        });
      }
      continue;
    }

    if (stat.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      const realFile = resolveRealpathSafe(fullPath);
      if (realFile && seenRealFiles.has(realFile)) continue;
      if (realFile) seenRealFiles.add(realFile);
      const stem = entry.name.slice(0, -3);
      const meta = readSkillMetaCached(fullPath, stem, source, "file", undefined, diagnostics);
      if (meta) skills.push(meta);
    } else if (stat.isDirectory()) {
      const skillMdPath = path.join(fullPath, "SKILL.md");
      if (!fs.existsSync(skillMdPath)) continue;
      const realFile = resolveRealpathSafe(skillMdPath);
      if (realFile && seenRealFiles.has(realFile)) continue;
      if (realFile) seenRealFiles.add(realFile);
      const meta = readSkillMetaCached(
        skillMdPath,
        entry.name,
        source,
        "directory",
        fullPath,
        diagnostics
      );
      if (meta) skills.push(meta);
    }
  }

  return { skills, diagnostics };
}

function listReadableSkillResources(skillDir: string, mode: AgentMode): string[] {
  const realBase = resolveRealpathSafe(skillDir);
  if (!realBase) return [];

  const resources: string[] = [];
  const visitedDirs = new Set<string>([realBase]);

  function walk(currentDir: string, depth: number): void {
    if (depth > MAX_RESOURCE_DEPTH || resources.length >= MAX_RESOURCES_PER_SKILL) {
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (resources.length >= MAX_RESOURCES_PER_SKILL) break;
      if (entry.name.startsWith(".") || IGNORED_DIR_NAMES.has(entry.name)) {
        continue;
      }
      if (depth === 0 && entry.name === "SKILL.md") {
        continue;
      }
      // Native mode cannot execute shell scripts; skip scripts/ to avoid noisy unusable hints.
      if (depth === 0 && mode === "native" && entry.name === "scripts") {
        continue;
      }

      const fullPath = path.join(currentDir, entry.name);
      const stat = resolveStatSafe(fullPath);
      if (!stat) continue;
      const realEntry = resolveRealpathSafe(fullPath);
      if (!realEntry || !isPathInsideDir(realEntry, realBase!)) continue;

      if (stat.isDirectory()) {
        if (visitedDirs.has(realEntry)) continue;
        visitedDirs.add(realEntry);
        walk(fullPath, depth + 1);
      } else if (stat.isFile()) {
        if (stat.size === 0 || stat.size > MAX_SKILL_RESOURCE_BYTES) continue;
        if (isLikelyBinaryFile(realEntry)) continue;
        resources.push(toPosixPath(path.relative(skillDir, fullPath)));
      }
    }
  }

  walk(skillDir, 0);
  return resources;
}

export function logSkillDiagnostics(diagnostics: readonly SkillDiagnostic[]): void {
  const sig = diagnostics.map((d) => `${d.type}:${d.path}:${d.message}`).join("\n");
  if (sig === lastLoggedDiagnosticSignature) {
    return;
  }
  lastLoggedDiagnosticSignature = sig;
  for (const diag of diagnostics) {
    if (diag.type === "error") {
      skillLog.warning`skill load error path=${diag.path} message=${diag.message}`;
    } else {
      skillLog.warning`skill diagnostic type=${diag.type} path=${diag.path} message=${diag.message}`;
    }
  }
}

export function loadAllSkillMetasWithDiagnostics(
  bundleDir: string,
  dataDir: string
): { skills: SkillMeta[]; diagnostics: SkillDiagnostic[] } {
  const byName = new Map<string, SkillMeta>();
  const diagnostics: SkillDiagnostic[] = [];

  const builtinRes = scanSkillsMetaDir(path.join(bundleDir, "skills"), "builtin");
  diagnostics.push(...builtinRes.diagnostics);
  for (const skill of builtinRes.skills) {
    const existing = byName.get(skill.name);
    if (existing) {
      diagnostics.push({
        type: "collision",
        path: skill.filePath,
        message: `Duplicate built-in skill name "${skill.name}" (keeping ${existing.filePath}).`,
      });
      continue;
    }
    byName.set(skill.name, skill);
  }

  // User skills under $AGENT_DATA_DIR/skills override built-in skills of the same name.
  const userRes = scanSkillsMetaDir(path.join(dataDir, "skills"), "user");
  diagnostics.push(...userRes.diagnostics);
  const seenUserNames = new Map<string, string>();
  for (const skill of userRes.skills) {
    const dupUserPath = seenUserNames.get(skill.name);
    if (dupUserPath) {
      diagnostics.push({
        type: "collision",
        path: skill.filePath,
        message: `Duplicate user skill name "${skill.name}" (keeping ${dupUserPath}).`,
      });
      continue;
    }
    seenUserNames.set(skill.name, skill.filePath);
    byName.set(skill.name, skill);
  }

  const skills = Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
  return { skills, diagnostics };
}

export function isSkillVisibleInMode(
  skill: Pick<SkillMeta, "modes">,
  mode: AgentMode
): boolean {
  return skill.modes === "all" || skill.modes === mode;
}

export function listAvailableSkills(
  mode: AgentMode,
  bundleDir: string,
  dataDir: string,
  opts?: { logDiagnostics?: boolean }
): SkillMeta[] {
  const { skills, diagnostics } = loadAllSkillMetasWithDiagnostics(bundleDir, dataDir);
  if (opts?.logDiagnostics) {
    logSkillDiagnostics(diagnostics);
  }
  return skills.filter((skill) => isSkillVisibleInMode(skill, mode));
}

export function readSkillByName(
  rawName: string,
  mode: AgentMode,
  bundleDir: string,
  dataDir: string
): LoadedSkill | null {
  const normalized = normalizeSkillName(rawName, "");
  if (!normalized) {
    return null;
  }
  const { skills } = loadAllSkillMetasWithDiagnostics(bundleDir, dataDir);
  const found = skills.find(
    (skill) => skill.name === normalized && isSkillVisibleInMode(skill, mode)
  );
  if (!found) return null;

  const stat = resolveStatSafe(found.filePath);
  if (!stat || !stat.isFile()) return null;
  const localDiags: SkillDiagnostic[] = [];
  const fallbackStem =
    found.format === "directory" && found.baseDir
      ? path.basename(found.baseDir)
      : path.basename(found.filePath, path.extname(found.filePath));
  const parsed = parseSkillContent(
    found.filePath,
    stat.size,
    fallbackStem,
    found.source,
    found.format,
    found.baseDir,
    localDiags
  );
  if (!parsed) return null;

  const resources =
    found.format === "directory" && found.baseDir
      ? listReadableSkillResources(found.baseDir, mode)
      : [];
  return {
    ...parsed.meta,
    content: parsed.body,
    resources,
  };
}

export type SkillResourceErrorCode =
  | "skill_not_found"
  | "no_bundled_resources"
  | "invalid_path"
  | "resource_forbidden"
  | "resource_not_found"
  | "resource_empty"
  | "resource_too_large"
  | "binary_resource"
  | "read_failed";

export function readSkillResource(
  rawName: string,
  rawRelativePath: string,
  mode: AgentMode,
  bundleDir: string,
  dataDir: string
):
  | { ok: true; resource: LoadedSkillResource }
  | {
      ok: false;
      status: number;
      errorCode: SkillResourceErrorCode;
      error: string;
      availableResources?: string[];
    } {
  const normalized = normalizeSkillName(rawName, "");
  if (!normalized) {
    return {
      ok: false,
      status: 404,
      errorCode: "skill_not_found",
      error: `Skill not found or unavailable in current mode: ${rawName.trim()}`,
    };
  }
  const { skills } = loadAllSkillMetasWithDiagnostics(bundleDir, dataDir);
  const found = skills.find(
    (skill) => skill.name === normalized && isSkillVisibleInMode(skill, mode)
  );
  if (!found) {
    return {
      ok: false,
      status: 404,
      errorCode: "skill_not_found",
      error: `Skill not found or unavailable in current mode: ${rawName.trim()}`,
    };
  }
  if (found.format !== "directory" || !found.baseDir) {
    return {
      ok: false,
      status: 400,
      errorCode: "no_bundled_resources",
      error: `Skill "${found.name}" is a standalone single-file skill and has no bundled resources.`,
      availableResources: [],
    };
  }

  const trimmed = rawRelativePath.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.includes("\\") || trimmed.includes("\0")) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_path",
      error: `Invalid skill resource path: ${rawRelativePath}`,
      availableResources: listReadableSkillResources(found.baseDir, mode),
    };
  }
  const segments = trimmed.split("/");
  if (
    segments.some(
      (seg) => !seg || seg === "." || seg === ".." || seg.startsWith(".") || IGNORED_DIR_NAMES.has(seg)
    )
  ) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_path",
      error: `Invalid or forbidden skill resource path: ${rawRelativePath}`,
      availableResources: listReadableSkillResources(found.baseDir, mode),
    };
  }
  const cleanRel = segments.join("/");
  if (mode === "native" && segments[0] === "scripts") {
    return {
      ok: false,
      status: 403,
      errorCode: "resource_forbidden",
      error: `Skill script files are unavailable in Native mode: ${cleanRel}`,
      availableResources: listReadableSkillResources(found.baseDir, mode),
    };
  }
  if (cleanRel === "SKILL.md") {
    const loaded = readSkillByName(found.name, mode, bundleDir, dataDir);
    if (!loaded) {
      return {
        ok: false,
        status: 500,
        errorCode: "read_failed",
        error: `Failed to read SKILL.md for "${found.name}".`,
      };
    }
    return {
      ok: true,
      resource: {
        skillName: loaded.name,
        source: loaded.source,
        modes: loaded.modes,
        relativePath: "SKILL.md",
        filePath: loaded.filePath,
        bytes: loaded.bytes,
        content: loaded.content,
      },
    };
  }

  const realBase = resolveRealpathSafe(found.baseDir);
  if (!realBase) {
    return {
      ok: false,
      status: 404,
      errorCode: "resource_not_found",
      error: `Skill directory is unavailable for "${found.name}".`,
      availableResources: [],
    };
  }
  const candidatePath = path.resolve(realBase, cleanRel);
  const stat = resolveStatSafe(candidatePath);
  if (!stat || !stat.isFile()) {
    return {
      ok: false,
      status: 404,
      errorCode: "resource_not_found",
      error: `Bundled resource not found in skill "${found.name}": ${cleanRel}`,
      availableResources: listReadableSkillResources(found.baseDir, mode),
    };
  }
  const realTarget = resolveRealpathSafe(candidatePath);
  if (!realTarget || !isPathInsideDir(realTarget, realBase)) {
    return {
      ok: false,
      status: 403,
      errorCode: "resource_forbidden",
      error: `Skill resource path escapes skill directory: ${cleanRel}`,
      availableResources: listReadableSkillResources(found.baseDir, mode),
    };
  }
  if (stat.size === 0) {
    return {
      ok: false,
      status: 400,
      errorCode: "resource_empty",
      error: `Skill resource is empty: ${cleanRel}`,
      availableResources: listReadableSkillResources(found.baseDir, mode),
    };
  }
  if (stat.size > MAX_SKILL_RESOURCE_BYTES) {
    return {
      ok: false,
      status: 413,
      errorCode: "resource_too_large",
      error: `Skill resource exceeds ${MAX_SKILL_RESOURCE_BYTES} byte limit (${stat.size} bytes): ${cleanRel}`,
      availableResources: listReadableSkillResources(found.baseDir, mode),
    };
  }

  let buf: Buffer;
  try {
    buf = fs.readFileSync(realTarget);
  } catch (err) {
    return {
      ok: false,
      status: 500,
      errorCode: "read_failed",
      error: `Failed to read skill resource "${cleanRel}": ${err instanceof Error ? err.message : String(err)}`,
      availableResources: listReadableSkillResources(found.baseDir, mode),
    };
  }
  if (buf.includes(0)) {
    return {
      ok: false,
      status: 415,
      errorCode: "binary_resource",
      error: `Skill resource "${cleanRel}" appears to be binary and cannot be read as text.`,
      availableResources: listReadableSkillResources(found.baseDir, mode),
    };
  }

  const content = buf.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  return {
    ok: true,
    resource: {
      skillName: found.name,
      source: found.source,
      modes: found.modes,
      relativePath: cleanRel,
      filePath: realTarget,
      bytes: stat.size,
      content,
    },
  };
}

export function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeXmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function formatAvailableSkillsSection(
  skills: SkillMeta[],
  maxChars = MAX_SKILLS_PROMPT_CHARS
): string {
  if (skills.length === 0) return "";
  const header =
    "The following built-in and user guides are available on demand. When a task matches a guide, call `read_skill(name)` before acting instead of guessing (and re-read if earlier context was compacted). If a guide lists files under `<bundled_resources>`, call `read_skill(name, path)` to load only the needed resource.";
  const lines: string[] = [header];
  let totalChars = header.length;
  let omitted = 0;

  for (const skill of skills) {
    const line = `  <skill name="${escapeXmlAttr(skill.name)}">${escapeXmlText(skill.description)}</skill>`;
    const nextTotal = totalChars + 1 + line.length;
    if (lines.length > 1 && nextTotal > maxChars) {
      omitted += 1;
      continue;
    }
    lines.push(line);
    totalChars = nextTotal;
  }

  if (omitted > 0) {
    lines.push(
      `  <!-- ${omitted} additional skill(s) omitted due to prompt index budget; call read_skill(name) if you know the exact name -->`
    );
  }
  return lines.join("\n");
}
