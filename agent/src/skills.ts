import fs from "node:fs";
import path from "node:path";
import type { AgentMode } from "./types.js";

export type SkillVisibility = "all" | "bash";

export interface SkillMeta {
  name: string;
  description: string;
  modes: SkillVisibility;
  source: "builtin" | "user";
  filePath: string;
}

export interface LoadedSkill extends SkillMeta {
  content: string;
}

const VALID_SKILL_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_SKILL_BYTES = 64 * 1024;

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseFrontmatter(raw: string): {
  meta: Record<string, string>;
  body: string;
} {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { meta: {}, body: normalized.trim() };
  }
  const endIdx = normalized.indexOf("\n---", 4);
  if (endIdx < 0) {
    return { meta: {}, body: normalized.trim() };
  }
  const afterEnd = endIdx + 4;
  if (afterEnd < normalized.length && normalized[afterEnd] !== "\n") {
    return { meta: {}, body: normalized.trim() };
  }

  const header = normalized.slice(4, endIdx);
  const body = normalized.slice(afterEnd).trim();
  const meta: Record<string, string> = {};
  for (const line of header.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) continue;
    const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const value = stripWrappingQuotes(trimmed.slice(colonIdx + 1));
    if (key && value) {
      meta[key] = value;
    }
  }
  return { meta, body };
}

function normalizeVisibility(raw: string | undefined): SkillVisibility {
  const val = (raw || "").trim().toLowerCase();
  if (val === "bash") return "bash";
  return "all";
}

function normalizeSkillName(raw: string | undefined, fallbackStem: string): string | null {
  const candidate = (raw || fallbackStem)
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");
  if (!VALID_SKILL_NAME_RE.test(candidate)) return null;
  return candidate;
}

function extractFallbackDescription(body: string): string {
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    return trimmed.slice(0, 180);
  }
  return "";
}

function readSkillFile(
  filePath: string,
  fallbackStem: string,
  source: "builtin" | "user"
): LoadedSkill | null {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_SKILL_BYTES) {
      return null;
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const { meta, body } = parseFrontmatter(raw);
    if (!body) return null;

    const name = normalizeSkillName(meta.name, fallbackStem);
    if (!name) return null;

    const description = (meta.description || extractFallbackDescription(body)).trim();
    if (!description) return null;

    return {
      name,
      description,
      modes: normalizeVisibility(meta.modes),
      source,
      filePath,
      content: body,
    };
  } catch {
    return null;
  }
}

function scanSkillsDir(dirPath: string, source: "builtin" | "user"): LoadedSkill[] {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: LoadedSkill[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      const stem = entry.name.slice(0, -3);
      const skill = readSkillFile(fullPath, stem, source);
      if (skill) out.push(skill);
    } else if (entry.isDirectory()) {
      const nestedSkill = path.join(fullPath, "SKILL.md");
      if (fs.existsSync(nestedSkill)) {
        const skill = readSkillFile(nestedSkill, entry.name, source);
        if (skill) out.push(skill);
      }
    }
  }
  return out;
}

export function loadAllSkills(bundleDir: string, dataDir: string): LoadedSkill[] {
  const byName = new Map<string, LoadedSkill>();
  const builtinDir = path.join(bundleDir, "skills");
  for (const skill of scanSkillsDir(builtinDir, "builtin")) {
    byName.set(skill.name, skill);
  }
  // User skills under $AGENT_DATA_DIR/skills override built-in skills of the same name.
  const userDir = path.join(dataDir, "skills");
  for (const skill of scanSkillsDir(userDir, "user")) {
    byName.set(skill.name, skill);
  }
  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function listAvailableSkills(
  mode: AgentMode,
  bundleDir: string,
  dataDir: string
): SkillMeta[] {
  return loadAllSkills(bundleDir, dataDir)
    .filter((skill) => skill.modes === "all" || mode === "bash")
    .map(({ content: _content, ...meta }) => meta);
}

export function readSkillByName(
  rawName: string,
  mode: AgentMode,
  bundleDir: string,
  dataDir: string
): LoadedSkill | null {
  const normalized = rawName.trim().toLowerCase();
  if (!VALID_SKILL_NAME_RE.test(normalized)) {
    return null;
  }
  const all = loadAllSkills(bundleDir, dataDir);
  const found = all.find(
    (skill) => skill.name === normalized && (skill.modes === "all" || mode === "bash")
  );
  return found ?? null;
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

export function formatAvailableSkillsSection(skills: SkillMeta[]): string {
  if (skills.length === 0) return "";
  const items = skills.map(
    (skill) =>
      `  <skill name="${escapeXmlAttr(skill.name)}">${escapeXmlText(skill.description)}</skill>`
  );
  return [
    "The following built-in and user guides are available on demand. When a task matches a guide, call `read_skill(name)` before acting instead of guessing.",
    ...items,
  ].join("\n");
}
