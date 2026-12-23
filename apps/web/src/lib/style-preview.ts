/**
 * "Preview on my video" (Simple mode, step 3): the worker renders the first few seconds of the
 * user's take in one style. Contract with apps/worker (no `jobs` row; Redis only):
 * - the web INCRs PREVIEW_COUNT_KEY (TTL 7 days) and refuses past PREVIEW_LIMIT per project;
 * - it RPUSHes a JobMessage of type "style_preview" onto the job queue (lib/jobs/queue.ts) with
 *   payload {source_key, preset, preview_id, seconds}; job_id and preview_id are the same uuid;
 * - the worker writes PREVIEW_STATUS_KEY as JSON {status, progress, message, key?, error?}, where
 *   key is the rendered preview's storage key inside the project's prefix.
 */
export const PREVIEW_LIMIT = 3;
export const PREVIEW_SECONDS = 5;
export const PREVIEW_COUNT_TTL_SEC = 7 * 24 * 60 * 60;
/** how long the "queued" status the web writes first is kept (the worker overwrites it) */
export const PREVIEW_STATUS_TTL_SEC = 24 * 60 * 60;
/** the browser polls this often, and gives up after PREVIEW_TIMEOUT_MS */
export const PREVIEW_POLL_MS = 3000;
export const PREVIEW_TIMEOUT_MS = 4 * 60 * 1000;

export const previewCountKey = (projectId: string) => `rasika:stylepreview:count:${projectId}`;
export const previewStatusKey = (previewId: string) => `rasika:stylepreview:${previewId}`;

export interface PreviewStatus {
  status: "working" | "done" | "failed";
  progress: number;
  message: string;
  key?: string;
  error?: string;
}

/** The worker's JSON, read defensively; null when it is missing or not understood. */
export function parsePreviewStatus(raw: string | null): PreviewStatus | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.status !== "working" && o.status !== "done" && o.status !== "failed") return null;
  const progress = Number(o.progress);
  return {
    status: o.status,
    progress: Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : 0,
    message: typeof o.message === "string" ? o.message.slice(0, 200) : "",
    ...(typeof o.key === "string" && o.key ? { key: o.key } : {}),
    ...(typeof o.error === "string" && o.error ? { error: o.error.slice(0, 300) } : {}),
  };
}

/** A storage key is the project's own (lib/storage/s3.ts storageKey: u/<user>/p/<project>/…). */
export function isProjectKey(key: string, userId: string, projectId: string): boolean {
  const prefix = `u/${userId}/p/${projectId}/`;
  return key.startsWith(prefix) && !key.includes("..") && key.length > prefix.length;
}

/** Free previews left after `used` of them. */
export const previewsLeft = (used: number) => Math.max(0, PREVIEW_LIMIT - used);
