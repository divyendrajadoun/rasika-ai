import "server-only";
import Redis from "ioredis";
import { env } from "@/lib/env";
import type { JobType } from "@/db/schema";
import { dropMissingUploads } from "@/lib/upload/missing-files";

declare global {
  var __rasikaRedis: Redis | undefined;
}

/** The one Redis connection (REDIS_URL): the job queue and the short-lived keys beside it. */
export function redis(): Redis {
  globalThis.__rasikaRedis ??= new Redis(env.redisUrl, {
    maxRetriesPerRequest: 2,
    lazyConnect: true,
  });
  return globalThis.__rasikaRedis;
}

/** Queue-only job types: they run on the worker but have no `jobs` row (no project status). */
export type QueueOnlyJobType = "style_preview";

/** Message shape shared with apps/worker/rasika_worker/protocol.py (docs/job-protocol.md). */
export interface JobMessage {
  v: 1;
  job_id: string;
  project_id: string;
  user_id: string;
  type: JobType | QueueOnlyJobType;
  attempt: number;
  payload: Record<string, unknown>;
  enqueued_at: string;
}

export async function enqueueJob(
  msg: Omit<JobMessage, "v" | "enqueued_at" | "attempt"> & { attempt?: number },
) {
  // a photo or voice note whose upload never landed would fail the reel on the worker
  if (msg.type !== "cleanup") await dropMissingUploads(msg.project_id).catch(() => 0);
  const full: JobMessage = { v: 1, attempt: 1, enqueued_at: new Date().toISOString(), ...msg };
  // BLPOP consumes from the left. Keep new submissions FIFO and allow chained stages first.
  await redis().rpush(env.jobQueue, JSON.stringify(full));
  return full;
}
