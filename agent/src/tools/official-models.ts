import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface OfficialModelImage {
  url: string;
  width?: number;
  height?: number;
  nsfwLevel?: number;
}

export interface OfficialModelVersion {
  id: number;
  name: string;
  base_model: string;
  trained_words: string[];
  provider?: string;
  url: string;
  filename: string;
  model_type: string;
  architecture: string;
  target_path: string;
  size_bytes: number;
  sha256: string;
  is_model: boolean;
  image_url?: string;
  images?: OfficialModelImage[];
}

export interface OfficialModelEntry {
  id: number;
  name: string;
  type: string;
  author: string;
  downloads: number;
  source_url: string;
  image_url?: string;
  description_zh: string;
  description_en: string;
  versions: OfficialModelVersion[];
}

let cachedCatalog: OfficialModelEntry[] | null = null;

function resolveCatalogPath(): string | null {
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    // Bundled server.mjs places official_models.json right alongside it
    path.resolve(selfDir, "official_models.json"),
    // Source-mode tests under agent/src/tools/
    path.resolve(selfDir, "..", "..", "assets", "official_models.json"),
    path.resolve(selfDir, "..", "..", "..", "comfycarry", "agent", "official_models.json"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function loadOfficialModels(): OfficialModelEntry[] {
  if (cachedCatalog) return cachedCatalog;
  const filePath = resolveCatalogPath();
  if (!filePath) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (Array.isArray(parsed)) {
      cachedCatalog = parsed as OfficialModelEntry[];
      return cachedCatalog;
    }
  } catch {
    // ignore corrupted optional index
  }
  return [];
}

export function findOfficialModelVersionById(
  versionId: number
): { entry: OfficialModelEntry; version: OfficialModelVersion } | null {
  const all = loadOfficialModels();
  for (const entry of all) {
    for (const version of entry.versions) {
      if (version.id === versionId) {
        return { entry, version };
      }
    }
  }
  return null;
}

export function findOfficialModelVersionsBySha256(
  sha256: string
): Array<{ entry: OfficialModelEntry; version: OfficialModelVersion }> {
  const targetSha = (sha256 || "").trim().toLowerCase();
  if (!targetSha) return [];
  const matches: Array<{ entry: OfficialModelEntry; version: OfficialModelVersion }> = [];
  for (const entry of loadOfficialModels()) {
    for (const version of entry.versions) {
      if ((version.sha256 || "").trim().toLowerCase() === targetSha) {
        matches.push({ entry, version });
      }
    }
  }
  return matches;
}

export function findOfficialModelVersion(query: {
  sha256?: string;
  url?: string;
  filename?: string;
  target_path?: string;
  strict?: boolean;
}): { entry: OfficialModelEntry; version: OfficialModelVersion } | null {
  const targetSha = (query.sha256 || "").trim().toLowerCase();
  const targetUrl = (query.url || "").trim();
  const targetFile = (query.filename || "").trim();
  const targetPath = (query.target_path || "").trim();
  if (!targetSha && !targetUrl) return null;

  if (targetSha) {
    const shaMatches = findOfficialModelVersionsBySha256(targetSha);
    if (shaMatches.length > 0) {
      if (targetPath) {
        const exactPath = shaMatches.find(
          (m) =>
            m.version.target_path === targetPath ||
            m.version.filename === targetPath ||
            targetPath.endsWith("/" + m.version.filename)
        );
        if (exactPath) return exactPath;
      }
      if (targetFile) {
        const exactFile = shaMatches.find((m) => m.version.filename === targetFile);
        if (exactFile) return exactFile;
      }
      if (targetUrl) {
        const exactUrl = shaMatches.find((m) => (m.version.url || "").trim() === targetUrl);
        if (exactUrl) return exactUrl;
      }
      if (query.strict && shaMatches.length > 1) {
        return null;
      }
      return shaMatches[0]!;
    }
  }
  if (targetUrl) {
    for (const entry of loadOfficialModels()) {
      for (const version of entry.versions) {
        if ((version.url || "").trim() === targetUrl) {
          return { entry, version };
        }
      }
    }
  }
  return null;
}

export function searchOfficialModels(params: {
  q?: string;
  model_type?: string;
  base_model?: string;
  sort_by?: "relevancy" | "downloads";
  limit?: number;
  offset?: number;
}): { total: number; hits: Array<Record<string, unknown>> } {
  const all = loadOfficialModels();
  const terms = (params.q || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const typeFilter = (params.model_type || "").trim().toLowerCase();
  const baseFilter = (params.base_model || "").trim().toLowerCase();

  const scored: Array<{ entry: OfficialModelEntry; versions: OfficialModelVersion[]; score: number }> = [];

  for (const entry of all) {
    const matchedVersions = entry.versions.filter((v) => {
      if (typeFilter) {
        const mt = v.model_type.toLowerCase();
        const et = entry.type.toLowerCase();
        if (mt !== typeFilter && !mt.includes(typeFilter) && !et.includes(typeFilter)) {
          return false;
        }
      }
      if (baseFilter) {
        const bm = `${v.base_model} ${v.architecture}`.toLowerCase();
        if (!bm.includes(baseFilter)) {
          return false;
        }
      }
      return true;
    });
    if (matchedVersions.length === 0) continue;

    let score = 0;
    if (terms.length > 0) {
      const nameLower = entry.name.toLowerCase();
      const haystack = [
        nameLower,
        entry.type,
        entry.author,
        entry.description_zh,
        entry.description_en,
        ...matchedVersions.map((v) =>
          `${v.name} ${v.filename} ${v.base_model} ${v.architecture} ${v.model_type} ${v.trained_words.join(" ")}`
        ),
      ]
        .join(" ")
        .toLowerCase();

      if (!terms.every((t) => haystack.includes(t))) continue;
      for (const t of terms) {
        if (nameLower.includes(t)) score += 10;
        else score += 3;
      }
    }

    scored.push({ entry, versions: matchedVersions, score });
  }

  scored.sort((a, b) => {
    if (params.sort_by !== "downloads" && b.score !== a.score) {
      return b.score - a.score;
    }
    return (b.entry.downloads || 0) - (a.entry.downloads || 0);
  });

  const limit = Math.min(20, Math.max(1, Number(params.limit || 10)));
  const offset = Math.max(0, Number(params.offset || 0));
  const slice = scored.slice(offset, offset + limit);

  return {
    total: scored.length,
    hits: slice.map(({ entry, versions }) => ({
      id: entry.id,
      name: entry.name,
      type: entry.type,
      author: entry.author,
      downloads: entry.downloads,
      description: entry.description_en || entry.description_zh,
      source_url: entry.source_url,
      versions: versions.slice(0, 6).map((v) => ({
        id: v.id,
        name: v.name,
        base_model: v.base_model,
        architecture: v.architecture,
        model_type: v.model_type,
        filename: v.filename,
        target_path: v.target_path,
        url: v.url,
        sha256: v.sha256,
        size_mb: v.size_bytes ? Math.round(v.size_bytes / (1024 * 1024)) : undefined,
        trained_words: v.trained_words.length > 0 ? v.trained_words : undefined,
      })),
    })),
  };
}
