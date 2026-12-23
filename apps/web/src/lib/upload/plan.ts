/**
 * Pure helpers for resumable multipart uploads (no DOM, unit-tested).
 * S3 rules: parts are 5 MiB–5 GiB (last part may be smaller), at most 10,000 parts.
 */
export const MIN_PART = 5 * 1024 * 1024;
export const DEFAULT_PART = 8 * 1024 * 1024;
export const MAX_PARTS = 10_000;

export interface PartRange {
  partNumber: number;
  start: number;
  end: number; // exclusive
}

/** Picks a part size that keeps the count under MAX_PARTS, then slices the file. */
export function planParts(sizeBytes: number, preferredPart = DEFAULT_PART): PartRange[] {
  if (sizeBytes <= 0) return [];
  let part = Math.max(MIN_PART, preferredPart);
  while (Math.ceil(sizeBytes / part) > MAX_PARTS) part *= 2;
  const parts: PartRange[] = [];
  for (let start = 0, n = 1; start < sizeBytes; start += part, n++) {
    parts.push({ partNumber: n, start, end: Math.min(sizeBytes, start + part) });
  }
  return parts;
}

/** Parts still to upload, given the ones S3 already holds (by number and size; a store that does
 *  not report sizes, like Supabase, counts a listed part as done). */
export function remainingParts(
  plan: PartRange[],
  uploaded: Array<{ partNumber: number; size: number | null }>,
): PartRange[] {
  const done = new Map(uploaded.map((p) => [p.partNumber, p.size]));
  return plan.filter((p) => {
    if (!done.has(p.partNumber)) return true;
    const size = done.get(p.partNumber);
    return size !== null && size !== p.end - p.start;
  });
}

/** Stable id for "the same file" across reloads: name + size + mtime. */
export function fileFingerprint(f: { name: string; size: number; lastModified: number }): string {
  return `${f.name}|${f.size}|${f.lastModified}`;
}

export function extensionFor(name: string, mime: string): string {
  const fromName = name.includes(".") ? name.split(".").pop()?.toLowerCase() : undefined;
  if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) return fromName;
  const map: Record<string, string> = {
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/x-matroska": "mkv",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/heic": "heic",
    "audio/webm": "webm",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/ogg": "ogg",
  };
  return map[baseMime(mime)] ?? "bin";
}

/** "audio/webm;codecs=opus" → "audio/webm" (what MediaRecorder reports carries its codec). */
export function baseMime(mime: string): string {
  return mime.split(";")[0]!.trim().toLowerCase();
}

export const ACCEPTED_VIDEO = [
  "video/mp4",
  "video/quicktime",
  "video/x-m4v",
  "video/hevc",
  "video/x-matroska",
  "",
];
export const ACCEPTED_IMAGE = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
/** voice notes only (asset kind "voice_note"); x-m4a and x-wav are what some systems call m4a/wav */
export const ACCEPTED_AUDIO = [
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/x-m4a",
  "audio/x-wav",
];
/** voice notes per reel, and the longest one recorded in the browser */
export const MAX_VOICE_NOTES = 3;
export const MAX_VOICE_NOTE_SEC = 120;
/** an uploaded audio file (the fallback when the browser cannot record) */
export const MAX_VOICE_NOTE_BYTES = 25 * 1024 * 1024;

/** Whether a file may be uploaded as a voice note. */
export function isVoiceNoteMime(mime: string): boolean {
  return ACCEPTED_AUDIO.includes(baseMime(mime));
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
