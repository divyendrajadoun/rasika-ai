import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { objectExists } from "@/lib/storage/s3";

/** Optional single-PUT uploads: a reel still makes sense without one of them. */
const OPTIONAL_KINDS = ["image", "voice_note"] as const;

/**
 * Forgets photos and voice notes whose upload never landed. The row is written before the
 * browser's PUT, so a PUT cut off on a phone leaves a row with no file, and the worker then
 * fails the whole reel on a NoSuchKey. Runs before a job is queued (a new edit or a retry).
 */
export async function dropMissingUploads(projectId: string): Promise<number> {
  const rows = await db
    .select({ id: schema.assets.id, key: schema.assets.storageKey })
    .from(schema.assets)
    .where(
      and(eq(schema.assets.projectId, projectId), inArray(schema.assets.kind, [...OPTIONAL_KINDS])),
    );
  if (!rows.length) return 0;
  const found = await Promise.all(rows.map((r) => objectExists(r.key)));
  // only a definite "not there" counts: a store that could not be asked leaves the row alone
  const missing = rows.filter((_, i) => found[i] === false).map((r) => r.id);
  if (missing.length) await db.delete(schema.assets).where(inArray(schema.assets.id, missing));
  return missing.length;
}
