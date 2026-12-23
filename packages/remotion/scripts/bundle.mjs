#!/usr/bin/env node
/**
 * Bundle the Remotion project once (webpack) into dist/bundle, the serve URL render.mjs renders
 * from. The engine's fonts (packages/engine/fonts) are the bundle's public folder, so a render
 * never fetches a font from the network.
 *
 *   node scripts/bundle.mjs [--out dist/bundle] [--fonts ../engine/fonts]
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const outDir = path.resolve(root, arg("out", "dist/bundle"));
const publicDir = path.resolve(root, arg("fonts", process.env.FONTS_DIR || "../engine/fonts"));

const serveUrl = await bundle({
  entryPoint: path.join(root, "src", "index.ts"),
  outDir,
  publicDir,
  enableCaching: false,
  onProgress: (p) => {
    if (p % 25 === 0) process.stderr.write(`bundling ${p}%\n`);
  },
});
console.log(JSON.stringify({ ok: true, bundle: serveUrl }));
