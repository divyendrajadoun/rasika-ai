"use client";

/** A reel is 1080 × 1920: a photo never needs more than this on its long edge, even zoomed in. */
const LONG_EDGE = 2560;
/** smaller files go up as they are */
const SMALL_BYTES = 1.5 * 1024 * 1024;

export interface ShrunkPhoto {
  file: Blob;
  name: string;
  width?: number;
  height?: number;
}

/**
 * Phone photos are 3–8 MB; the reel needs a fraction of that. A big JPEG/HEIC is redrawn at most
 * 2560 px on its long edge as a JPEG, which cuts an upload of 30 photos from minutes to seconds.
 * PNG and WebP stay as they are (they may be transparent cut-outs), and anything the browser can't
 * decode (HEIC on Chrome) goes up untouched: the worker reads it either way.
 */
export async function shrinkPhoto(f: File): Promise<ShrunkPhoto> {
  const asIs = { file: f as Blob, name: f.name };
  if (!/^image\/(jpeg|heic|heif)$/.test(f.type)) return asIs;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
  } catch {
    return asIs;
  }
  try {
    const long = Math.max(bmp.width, bmp.height);
    if (f.size <= SMALL_BYTES && long <= LONG_EDGE && f.type === "image/jpeg")
      return { ...asIs, width: bmp.width, height: bmp.height };
    const k = Math.min(1, LONG_EDGE / long);
    const w = Math.round(bmp.width * k),
      h = Math.round(bmp.height * k);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    if (!g) return asIs;
    g.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.9));
    if (!blob || (blob.size >= f.size && f.type === "image/jpeg")) return { ...asIs, width: bmp.width, height: bmp.height };
    return { file: blob, name: f.name.replace(/\.(jpe?g|heic|heif)$/i, "") + ".jpg", width: w, height: h };
  } finally {
    bmp.close();
  }
}

/** Run `fn` over `items`, `n` at a time (phones drop parallel PUTs past a few). */
export async function eachLimit<T>(items: readonly T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) await fn(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, lane));
}
