import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, "..");

let pdfjsRoot;
try {
  pdfjsRoot = path.dirname(require.resolve("pdfjs-dist/package.json"));
} catch {
  console.warn("[sync-pdfjs-assets] pdfjs-dist package not found; skipping.");
  process.exit(0);
}

const publicDir = path.join(rootDir, "public");
const pdfjsPublicDir = path.join(publicDir, "pdfjs");

function copyIfChanged(src, dest) {
  const srcStat = fs.statSync(src);
  if (fs.existsSync(dest)) {
    const destStat = fs.statSync(dest);
    if (
      destStat.size === srcStat.size &&
      Math.trunc(destStat.mtimeMs) === Math.trunc(srcStat.mtimeMs)
    ) {
      return false;
    }
  }
  fs.copyFileSync(src, dest);
  fs.utimesSync(dest, srcStat.atime, srcStat.mtime);
  return true;
}

function syncFilteredDir(srcDir, destDir, predicate) {
  if (!fs.existsSync(srcDir)) return { total: 0, copied: 0, pruned: 0 };
  fs.mkdirSync(destDir, { recursive: true });
  const wanted = new Set();
  let copied = 0;

  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!entry.isFile() || !predicate(entry.name)) continue;
    wanted.add(entry.name);
    if (copyIfChanged(path.join(srcDir, entry.name), path.join(destDir, entry.name))) {
      copied++;
    }
  }

  let pruned = 0;
  for (const entry of fs.readdirSync(destDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!wanted.has(entry.name)) {
      fs.unlinkSync(path.join(destDir, entry.name));
      pruned++;
    }
  }

  return { total: wanted.size, copied, pruned };
}

fs.mkdirSync(publicDir, { recursive: true });
const workerChanged = copyIfChanged(
  path.join(pdfjsRoot, "build", "pdf.worker.min.mjs"),
  path.join(publicDir, "pdf.worker.min.mjs")
);

const wasm = syncFilteredDir(
  path.join(pdfjsRoot, "wasm"),
  path.join(pdfjsPublicDir, "wasm"),
  (name) =>
    !name.startsWith("quickjs-eval") &&
    (name.endsWith(".wasm") || name.endsWith("_nowasm_fallback.js"))
);
const cmaps = syncFilteredDir(
  path.join(pdfjsRoot, "cmaps"),
  path.join(pdfjsPublicDir, "cmaps"),
  (name) => name.endsWith(".bcmap")
);
const fonts = syncFilteredDir(
  path.join(pdfjsRoot, "standard_fonts"),
  path.join(pdfjsPublicDir, "standard_fonts"),
  (name) => name.endsWith(".pfb") || name.endsWith(".ttf")
);
const iccs = syncFilteredDir(
  path.join(pdfjsRoot, "iccs"),
  path.join(pdfjsPublicDir, "iccs"),
  (name) => name.endsWith(".icc")
);

const totalChanged =
  (workerChanged ? 1 : 0) + wasm.copied + cmaps.copied + fonts.copied + iccs.copied;
const totalPruned = wasm.pruned + cmaps.pruned + fonts.pruned + iccs.pruned;

if (totalChanged > 0 || totalPruned > 0) {
  console.log(
    `[sync-pdfjs-assets] Synced ${totalChanged} updated, ${totalPruned} pruned (${wasm.total} wasm/fallback, ${cmaps.total} cmaps, ${fonts.total} fonts, ${iccs.total} icc).`
  );
}
