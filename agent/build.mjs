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

// Copy Bash-mode skill reference docs
const skillsSrc = path.join(__dirname, "assets", "skills");
const skillsDst = path.join(outDir, "skills");
fs.rmSync(skillsDst, { recursive: true, force: true });
fs.mkdirSync(skillsDst, { recursive: true });
for (const entry of fs.readdirSync(skillsSrc)) {
  const srcPath = path.join(skillsSrc, entry);
  if (fs.statSync(srcPath).isFile()) {
    fs.copyFileSync(srcPath, path.join(skillsDst, entry));
  }
}

console.log(`Built ComfyCarry agent bundle into ${outDir}`);
