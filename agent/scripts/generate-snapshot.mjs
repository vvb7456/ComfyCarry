import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { CATALOG_SCHEMA_VERSION, normalizeModelsDevRaw } from "../src/models-dev.ts";
import { parseReasoningOptions } from "../src/thinking.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outPath = path.resolve(__dirname, "..", "assets", "models_snapshot.json");

const MAJOR_PROVIDERS = [
  "openai",
  "anthropic",
  "google",
  "openrouter",
  "deepseek",
  "xai",
  "groq",
  "mistral",
  "alibaba",
  "alibaba-cn",
  "zhipuai",
  "zai",
  "zai-coding-cn",
  "moonshotai",
  "moonshotai-cn",
  "siliconflow",
  "siliconflow-cn",
  "fireworks-ai",
  "minimax",
  "minimax-cn",
  "volcengine",
  "xiaomi",
  "cerebras",
  "huggingface",
  "nvidia",
  "azure",
  "amazon-bedrock",
  "google-vertex",
  "cloudflare-workers-ai",
  "cloudflare-ai-gateway",
];

const runtime = await ModelRuntime.create({ modelsPath: null, refreshOnCreate: false });
const builtinProviderIds = new Set(runtime.getProviders().map((p) => p.id));

const resp = await fetch("https://models.dev/api.json", {
  headers: { "User-Agent": "ComfyCarry-Agent/1.0" },
});
if (!resp.ok) {
  throw new Error(`Failed to fetch models.dev/api.json: HTTP ${resp.status}`);
}
const raw = await resp.json();

// Skip non-builtin providers with empty `api` URL because catalog/applyConfig cannot register them.
const providers = normalizeModelsDevRaw(raw, parseReasoningOptions, {
  providerIds: MAJOR_PROVIDERS,
  keepProvider: (pid, pv) => builtinProviderIds.has(pid) || Boolean(pv.api && String(pv.api).trim()),
});

const payload = {
  schema_version: CATALOG_SCHEMA_VERSION,
  generated_at: new Date().toISOString(),
  providers,
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(payload), "utf8");
const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
console.log(
  `Wrote schema v${CATALOG_SCHEMA_VERSION} (${Object.keys(providers).length} providers) to ${outPath} (${sizeKb} KB)`
);
