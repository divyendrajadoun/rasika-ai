// Worker heartbeats run every 15s. Allow longer for a queued attempt.
export const RETRY_AFTER_SEC = 300;

export function canRetry(
  job: { id: string; status: string; updatedAt: Date },
  expected: string,
  now = Date.now(),
) {
  if (job.id !== expected) return false;
  if (job.status === "failed") return true;
  return ["uploaded", "probing", "transcribing", "planning", "rendering_preview", "rendering_final"]
    .includes(job.status) && now - job.updatedAt.getTime() >= RETRY_AFTER_SEC * 1000;
}
