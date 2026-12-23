#!/usr/bin/env node
/**
 * Render one Remotion composition to a silent H.264 mp4 (the worker mixes the voice and the
 * effects afterwards, like every other reel).
 *
 *   node scripts/render.mjs --props props.json --assets <dir> --out picture.mp4
 *        [--bundle dist/bundle] [--composition KineticPop] [--scale 0.5] [--browser <path>]
 *        [--concurrency 2]
 *   node scripts/render.mjs --ensure-browser      fetch Chrome Headless Shell (Docker build)
 *
 * The job's files (the take, the user's images, the logo) are served from --assets on a
 * loopback port for the render's length; props name them by their path under that folder.
 * Progress goes to stdout as JSON lines: {"progress": 0.42} … {"ok": true, "out": "…"}.
 * Run it with this package as the working directory: Remotion keeps its browser in
 * node_modules/.remotion next to the nearest package.json.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureBrowser, renderMedia, selectComposition } from "@remotion/renderer";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const TYPES = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

/** a static server for one folder, loopback only, with byte ranges (video seeking) */
function serve(dir) {
  const base = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const file = path.resolve(base, `.${rel}`);
    if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    const size = fs.statSync(file).size;
    const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
    const headers = {
      "Content-Type": type,
      "Accept-Ranges": "bytes",
      "Access-Control-Allow-Origin": "*",
    };
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? "");
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      res.writeHead(206, {
        ...headers,
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Content-Length": end - start + 1,
      });
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, "Content-Length": size });
    if (req.method === "HEAD") res.end();
    else fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

const browserExecutable = arg("browser", process.env.REMOTION_BROWSER_EXECUTABLE || null) || null;

if (process.argv.includes("--ensure-browser")) {
  const status = await ensureBrowser({ browserExecutable });
  console.log(JSON.stringify({ ok: true, browser: status }));
  process.exit(0);
}

const propsFile = arg("props");
const out = arg("out");
if (!propsFile || !out) {
  console.error("usage: render.mjs --props props.json --assets <dir> --out picture.mp4");
  process.exit(2);
}
const serveUrl = path.resolve(root, arg("bundle", process.env.REMOTION_BUNDLE || "dist/bundle"));
if (!fs.existsSync(path.join(serveUrl, "index.html"))) {
  console.error(`no Remotion bundle at ${serveUrl}: run \`pnpm --filter @rasika/remotion bundle\``);
  process.exit(2);
}
const id = arg("composition", "KineticPop");
const scale = Number(arg("scale", "1"));
const concurrency = arg("concurrency", process.env.REMOTION_CONCURRENCY || null);
const preview = scale < 1;

const server = await serve(arg("assets", path.dirname(path.resolve(propsFile))));
const { port } = server.address();
const inputProps = {
  ...JSON.parse(fs.readFileSync(propsFile, "utf-8")),
  assetBase: `http://127.0.0.1:${port}`,
};

let last = -1;
try {
  const composition = await selectComposition({
    serveUrl,
    id,
    inputProps,
    browserExecutable,
    logLevel: "error",
  });
  await renderMedia({
    composition,
    serveUrl,
    codec: "h264",
    outputLocation: path.resolve(out),
    inputProps,
    muted: true,
    scale,
    crf: preview ? 26 : 18,
    x264Preset: preview ? "veryfast" : "medium",
    pixelFormat: "yuv420p",
    imageFormat: "jpeg",
    jpegQuality: preview ? 80 : 92,
    concurrency: concurrency ? Number(concurrency) : null,
    browserExecutable,
    logLevel: "error",
    // Rasika qualifies for Remotion's Free License (https://remotion.dev/license)
    licenseKey: process.env.REMOTION_LICENSE_KEY || "free-license",
    onProgress: ({ progress }) => {
      const p = Math.floor(progress * 100);
      if (p !== last && p % 5 === 0) {
        last = p;
        console.log(JSON.stringify({ progress: p / 100 }));
      }
    },
  });
  console.log(
    JSON.stringify({ ok: true, out: path.resolve(out), frames: composition.durationInFrames }),
  );
} finally {
  server.close();
}
