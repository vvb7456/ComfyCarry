import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const outDir = path.resolve(__dirname, "..", "comfycarry", "agent");

fs.mkdirSync(outDir, { recursive: true });

// Bundle ESM single file with CJS/path shims so photon-node and CJS deps resolve cleanly without node_modules.
const banner = [
  'import { createRequire as __ccCreateRequire } from "node:module";',
  'import { fileURLToPath as __ccFileURLToPath } from "node:url";',
  'import { dirname as __ccDirname } from "node:path";',
  "const require = __ccCreateRequire(import.meta.url);",
  "const __filename = __ccFileURLToPath(import.meta.url);",
  "const __dirname = __ccDirname(__filename);",
].join("\n");

// Read installed pi-coding-agent version at build time so isolated bundles report accurate pi_version.
const piPkgPath = path.join(
  __dirname,
  "node_modules",
  "@earendil-works",
  "pi-coding-agent",
  "package.json"
);
const piVersion = fs.existsSync(piPkgPath)
  ? JSON.parse(fs.readFileSync(piPkgPath, "utf8")).version || "unknown"
  : "unknown";

await build({
  entryPoints: [path.join(__dirname, "src", "server.ts")],
  outfile: path.join(outDir, "server.mjs"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  minify: true,
  sourcemap: false,
  logLevel: "info",
  define: {
    __PI_VERSION__: JSON.stringify(piVersion),
  },
  banner: { js: banner },
});

// Copy photon WASM asset next to server.mjs so @silvia-odwyer/photon-node loads in any cwd.
const photonWasmSrc = path.join(
  __dirname,
  "node_modules",
  "@silvia-odwyer",
  "photon-node",
  "photon_rs_bg.wasm"
);
if (!fs.existsSync(photonWasmSrc)) {
  throw new Error(`Missing photon_rs_bg.wasm at ${photonWasmSrc}`);
}
fs.copyFileSync(photonWasmSrc, path.join(outDir, "photon_rs_bg.wasm"));

// Copy bundled fallback models.dev snapshot
const snapshotSrc = path.join(__dirname, "assets", "models_snapshot.json");
if (!fs.existsSync(snapshotSrc)) {
  throw new Error(`Missing models_snapshot.json at ${snapshotSrc}`);
}
fs.copyFileSync(snapshotSrc, path.join(outDir, "models_snapshot.json"));

// Generate compact official/whitelist model catalog directly from frontend single source of truth.
const hfModelsSrc = path.resolve(__dirname, "..", "frontend", "src", "config", "huggingface-models.ts");
if (!fs.existsSync(hfModelsSrc)) {
  throw new Error(`Missing frontend whitelist source at ${hfModelsSrc}`);
}
const hfBuilt = await build({
  entryPoints: [hfModelsSrc],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  target: "node24",
  logLevel: "silent",
});
const hfTmpFile = path.join(outDir, ".tmp_hf_models.mjs");
fs.writeFileSync(hfTmpFile, hfBuilt.outputFiles[0].text, "utf8");
try {
  const hfMod = await import(`file://${hfTmpFile}?t=${Date.now()}`);
  const typeDirs = hfMod.MODEL_TYPE_DIRS || {};
  const rawModels = Array.isArray(hfMod.HUGGINGFACE_MODELS) ? hfMod.HUGGINGFACE_MODELS : [];
  const compactCatalog = rawModels.map((m) => ({
    id: m.id,
    name: m.name,
    type: m.type,
    author: m.user?.username || "",
    downloads: m.metrics?.downloadCount ?? 0,
    source_url: m.sourceUrl || "",
    image_url: Array.isArray(m.images) ? (m.images[0]?.url || "") : "",
    description_zh: typeof m.description?.zh === "string" ? m.description.zh.slice(0, 220) : "",
    description_en: typeof m.description?.en === "string" ? m.description.en.slice(0, 220) : "",
    versions: (Array.isArray(m.versions) ? m.versions : []).map((v) => {
      const f = v.file || {};
      const dir = f.directory || typeDirs[f.modelType] || "";
      const targetPath = dir && f.filename ? `${dir.replace(/\/+$/, "")}/${f.filename}` : "";
      const rawImgs = Array.isArray(v.images) && v.images.length > 0 ? v.images : (Array.isArray(m.images) ? m.images : []);
      const images = rawImgs
        .filter((img) => img && typeof img.url === "string" && img.url)
        .slice(0, 3)
        .map((img) => ({
          url: img.url,
          ...(typeof img.width === "number" ? { width: img.width } : {}),
          ...(typeof img.height === "number" ? { height: img.height } : {}),
          ...(typeof img.nsfwLevel === "number" ? { nsfwLevel: img.nsfwLevel } : {}),
        }));
      return {
        id: v.id,
        name: v.name,
        base_model: v.baseModel || "",
        trained_words: Array.isArray(v.trainedWords) ? v.trainedWords.slice(0, 12) : [],
        provider: f.source || "",
        url: f.url || "",
        filename: f.filename || "",
        model_type: f.modelType || "",
        architecture: f.architecture || "",
        target_path: targetPath,
        size_bytes: f.sizeBytes || 0,
        sha256: f.sha256 || v.hashes?.SHA256 || "",
        is_model: f.isModel !== false,
        image_url: images[0]?.url || "",
        ...(images.length > 0 ? { images } : {}),
      };
    }),
  }));
  const catalogJson = JSON.stringify(compactCatalog);
  fs.writeFileSync(path.join(outDir, "official_models.json"), catalogJson, "utf8");
  fs.writeFileSync(path.join(__dirname, "assets", "official_models.json"), catalogJson, "utf8");
  console.log(`Generated official_models.json (${compactCatalog.length} models)`);
} finally {
  fs.rmSync(hfTmpFile, { force: true });
}

// Copy built-in skills (both flat .md files and <skill>/SKILL.md directories with bundled resources)
const skillsSrc = path.join(__dirname, "assets", "skills");
const skillsDst = path.join(outDir, "skills");
fs.rmSync(skillsDst, { recursive: true, force: true });
fs.mkdirSync(skillsDst, { recursive: true });
if (fs.existsSync(skillsSrc)) {
  fs.cpSync(skillsSrc, skillsDst, {
    recursive: true,
    dereference: true,
    filter: (src) => {
      if (src === skillsSrc) return true;
      const base = path.basename(src);
      return !base.startsWith(".") && base !== "node_modules" && base !== "__pycache__";
    },
  });
}

console.log(`Built ComfyCarry agent bundle into ${outDir}`);
