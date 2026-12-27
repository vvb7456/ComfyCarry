import fs from "node:fs";
import type { BackgroundTaskRecord, PluginQueueExpectation } from "./task-runtime.js";

export function compactCivitaiImages(images: unknown, maxCount = 2): unknown {
  if (!Array.isArray(images)) return images;
  return images.slice(0, maxCount).map((img) => {
    if (typeof img === "string") return img;
    if (img && typeof img === "object") {
      const rec = img as Record<string, unknown>;
      return {
        ...(rec.url !== undefined ? { url: rec.url } : {}),
        ...(rec.nsfw !== undefined ? { nsfw: rec.nsfw } : {}),
      };
    }
    return img;
  });
}

export function compactHtmlSummary(raw: unknown, maxLen = 500): unknown {
  if (typeof raw !== "string") return raw;
  const plain = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > maxLen ? `${plain.slice(0, maxLen)}…` : plain;
}

/**
 * Strip bloated CivitAI sample image arrays (full prompts/hashes/resources) and long HTML
 * descriptions from download task or local model payloads before returning to the LLM or
 * persisting in background task results.
 */
export function stripUrlToken(rawUrl: string): string {
  if (!rawUrl || !rawUrl.includes("token=")) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.searchParams.has("token")) return rawUrl;
    parsed.searchParams.delete("token");
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function extractComfyOutputImagePaths(images: unknown): string[] {
  if (!Array.isArray(images)) return [];
  const names: string[] = [];
  for (const item of images) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const filename = String(rec.filename || "").trim();
    if (!filename) continue;
    const sub = String(rec.subfolder || "").trim().replace(/^\/+|\/+$/g, "");
    names.push(sub && !filename.includes("/") ? `${sub}/${filename}` : filename);
  }
  return names;
}

export function compactDownloadTaskPayload<T>(raw: T): T {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const copy: Record<string, unknown> = { ...(raw as Record<string, unknown>) };

  if (typeof copy.url === "string") {
    copy.url = stripUrlToken(copy.url);
  }
  if (typeof copy.description === "string") {
    copy.description = compactHtmlSummary(copy.description, 600);
  }
  if (Array.isArray(copy.images)) {
    copy.images = compactCivitaiImages(copy.images, 2);
  }
  if (copy.civitai_meta && typeof copy.civitai_meta === "object" && !Array.isArray(copy.civitai_meta)) {
    const cm = { ...(copy.civitai_meta as Record<string, unknown>) };
    if (Array.isArray(cm.images)) cm.images = compactCivitaiImages(cm.images, 2);
    if (typeof cm.description === "string") cm.description = compactHtmlSummary(cm.description, 500);
    copy.civitai_meta = cm;
  }
  if (copy.meta && typeof copy.meta === "object" && !Array.isArray(copy.meta)) {
    const metaCopy = { ...(copy.meta as Record<string, unknown>) };
    if (Array.isArray(metaCopy.images)) {
      metaCopy.images = compactCivitaiImages(metaCopy.images, 1);
    }
    if (
      metaCopy.source_data &&
      typeof metaCopy.source_data === "object" &&
      !Array.isArray(metaCopy.source_data)
    ) {
      const sd = { ...(metaCopy.source_data as Record<string, unknown>) };
      if (Array.isArray(sd.images)) {
        sd.images = compactCivitaiImages(sd.images, 1);
      }
      if (typeof sd.description === "string") {
        sd.description = compactHtmlSummary(sd.description, 400);
      }
      metaCopy.source_data = sd;
    }
    copy.meta = metaCopy;
  }
  return copy as T;
}

export const MANAGER_ERROR_LINE_RE =
  /\[ComfyUI-Manager\].*(fail|error|cannot|skip|block|security)|ERROR:\s*An error occurred while|Installation failed|Failed to (disable|enable)|Cannot (update|resolve install target)|allow_flagged_nodepack_install|allow_git_url_install|KeyError:|Traceback \(most recent call last\)/i;

export function normalizePluginKey(s?: string): string {
  return (s || "").trim().replace(/\/+$/, "").replace(/\.git$/i, "").toLowerCase();
}

export function stripPluginDirSuffix(normalized: string): string {
  return normalized.replace(/\.disabled$/i, "").replace(/@[^/]+$/, "");
}

export function findInstalledPluginMatch(
  installed: Record<string, Record<string, unknown>>,
  expect: PluginQueueExpectation
): { dirName: string; entry: Record<string, unknown> } | null {
  const candidates = new Set<string>();
  const addCandidate = (raw?: string) => {
    const key = normalizePluginKey(raw);
    if (!key) return;
    candidates.add(key);
    const stem = stripPluginDirSuffix(key);
    if (stem) candidates.add(stem);
  };
  addCandidate(expect.dir_name);
  addCandidate(expect.plugin_id);
  if (expect.git_url) {
    const base = expect.git_url.trim().replace(/\/+$/, "").replace(/\.git$/i, "").split("/").pop();
    addCandidate(base);
  }

  for (const [dirName, entry] of Object.entries(installed)) {
    if (!entry || typeof entry !== "object") continue;
    const rawKeys = [
      normalizePluginKey(dirName),
      normalizePluginKey(typeof entry.cnr_id === "string" ? entry.cnr_id : ""),
      normalizePluginKey(typeof entry.aux_id === "string" ? entry.aux_id : ""),
    ].filter(Boolean);
    const expandedKeys = rawKeys.flatMap((k) => {
      const stem = stripPluginDirSuffix(k);
      return stem && stem !== k ? [k, stem] : [k];
    });
    if (expandedKeys.some((k) => candidates.has(k))) {
      return { dirName, entry };
    }
  }
  return null;
}

export const NON_INTERACTIVE_ENV: Record<string, string> = {
  GIT_TERMINAL_PROMPT: "0",
  PIP_NO_INPUT: "1",
  DEBIAN_FRONTEND: "noninteractive",
  CI: "1",
};

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function removeTempLogFile(filePath: unknown): void {
  if (typeof filePath !== "string" || !filePath) return;
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // ignore cleanup errors
  }
}

export function getTaskTempLogPath(task?: BackgroundTaskRecord): string | undefined {
  if (!task || !task.result || typeof task.result !== "object") return undefined;
  const rec = task.result as Record<string, unknown>;
  return typeof rec.full_output_path === "string" ? rec.full_output_path : undefined;
}

export function formatBytesSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "";
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bytesPerSec >= 1024) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  return `${Math.round(bytesPerSec)} B/s`;
}

export function formatCancelRespError(resp: { status: number; data?: unknown; error?: string }): string {
  if (resp.data && typeof resp.data === "object") {
    const rec = resp.data as Record<string, unknown>;
    if (typeof rec.error === "string" && rec.error.trim()) return `${rec.error.trim()} (HTTP ${resp.status})`;
    if (typeof rec.error_key === "string" && rec.error_key.trim()) return `${rec.error_key.trim()} (HTTP ${resp.status})`;
    if (typeof rec.message === "string" && rec.message.trim()) return `${rec.message.trim()} (HTTP ${resp.status})`;
  }
  if (typeof resp.error === "string" && resp.error.trim()) {
    return resp.status > 0 ? `${resp.error.trim()} (HTTP ${resp.status})` : resp.error.trim();
  }
  return `HTTP ${resp.status}`;
}

