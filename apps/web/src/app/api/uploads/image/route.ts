import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireApiUser } from "@/lib/auth";
import { MAX_REEL_PHOTOS } from "@/lib/wizard-schema";
import { env } from "@/lib/env";
import { deleteObject, presignGet, presignPut, storageKey } from "@/lib/storage/s3";
import {
  ACCEPTED_IMAGE,
  MAX_VOICE_NOTES,
  MAX_VOICE_NOTE_BYTES,
  MAX_VOICE_NOTE_SEC,
  extensionFor,
  isVoiceNoteMime,
} from "@/lib/upload/plan";

const Body = z.object({
  projectId: z.string().uuid(),
  kind: z.enum(["image", "thumbnail", "presenter_image", "voice_note"]),
  filename: z.string().min(1).max(255),
  size: z.number().int().positive(),
  mime: z.string().max(100),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  /** voice notes: the length the browser measured */
  durationSec: z.number().positive().max(60 * 60).optional(),
});

/** Single-PUT presigned upload for photos (≤ MAX_REEL_PHOTOS per project), the client-side thumbnail and
 *  Simple mode's voice notes (≤ MAX_VOICE_NOTES per project, audio only). */
export async function POST(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const b = parsed.data;
  const voice = b.kind === "voice_note";
  if (b.size > (voice ? MAX_VOICE_NOTE_BYTES : env.maxImageBytes))
    return Response.json({ error: voice ? "Audio too large" : "Image too large" }, { status: 413 });
  if ((b.kind === "image" || b.kind === "presenter_image") && !ACCEPTED_IMAGE.includes(b.mime)) {
    return Response.json({ error: "Use JPG, PNG, WebP or HEIC" }, { status: 415 });
  }
  if (voice && !isVoiceNoteMime(b.mime))
    return Response.json({ error: "Use a WebM, M4A, MP3, WAV or OGG recording" }, { status: 415 });
  if (voice && b.durationSec && b.durationSec > MAX_VOICE_NOTE_SEC + 5)
    return Response.json(
      { error: `Keep a voice note under ${MAX_VOICE_NOTE_SEC / 60} minutes` },
      { status: 413 },
    );
  const [project] = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, b.projectId), eq(schema.projects.userId, user.id), isNull(schema.projects.deletedAt)));
  if (!project) return Response.json({ error: "Project not found" }, { status: 404 });

  if (b.kind === "image") {
    const existing = await db
      .select({ id: schema.assets.id })
      .from(schema.assets)
      .where(and(eq(schema.assets.projectId, b.projectId), eq(schema.assets.kind, "image")));
    if (existing.length >= MAX_REEL_PHOTOS)
      return Response.json({ error: `Up to ${MAX_REEL_PHOTOS} photos per reel` }, { status: 409 });
  }
  if (voice) {
    const existing = await db
      .select({ id: schema.assets.id })
      .from(schema.assets)
      .where(and(eq(schema.assets.projectId, b.projectId), eq(schema.assets.kind, "voice_note")));
    if (existing.length >= MAX_VOICE_NOTES)
      return Response.json(
        { error: `Up to ${MAX_VOICE_NOTES} voice notes per reel` },
        { status: 409 },
      );
  }

  const id = crypto.randomUUID();
  const key =
    b.kind === "thumbnail"
      ? storageKey.thumbnail(user.id, b.projectId)
      : voice
        ? storageKey.voiceNote(user.id, b.projectId, id, extensionFor(b.filename, b.mime))
        : storageKey.image(user.id, b.projectId, id, extensionFor(b.filename, b.mime));
  await db.insert(schema.assets).values({
    id,
    projectId: b.projectId,
    userId: user.id,
    kind: b.kind,
    storageKey: key,
    filename: b.filename,
    mime: b.mime,
    sizeBytes: b.size,
    meta: voice ? { durationSec: b.durationSec } : { width: b.width, height: b.height },
  });
  if (b.kind === "thumbnail") {
    await db
      .update(schema.projects)
      .set({ thumbnailAssetId: id })
      .where(eq(schema.projects.id, b.projectId));
  }
  return Response.json({ assetId: id, url: await presignPut(key, b.mime) });
}

/** A draft's photos, for the wizard to show again after a reload (its own preview links die with the tab). */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const projectId = new URL(req.url).searchParams.get("projectId") ?? "";
  if (!z.string().uuid().safeParse(projectId).success) return Response.json({ error: "Bad request" }, { status: 400 });
  const rows = await db
    .select({ id: schema.assets.id, key: schema.assets.storageKey, filename: schema.assets.filename, meta: schema.assets.meta })
    .from(schema.assets)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.assets.projectId))
    .where(
      and(
        eq(schema.assets.projectId, projectId),
        eq(schema.assets.kind, "image"),
        eq(schema.projects.userId, user.id),
        isNull(schema.projects.deletedAt),
      ),
    )
    .orderBy(schema.assets.createdAt);
  const photos = await Promise.all(
    rows.map(async (r) => {
      const m = (r.meta ?? {}) as { width?: number; height?: number };
      return { id: r.id, url: await presignGet(r.key), filename: r.filename ?? "photo.jpg", width: m.width, height: m.height };
    }),
  );
  return Response.json({ photos });
}

const Del = z.object({ assetId: z.string().uuid() });
export async function DELETE(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const parsed = Del.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const gone = await db
    .delete(schema.assets)
    .where(
      and(
        eq(schema.assets.id, parsed.data.assetId),
        eq(schema.assets.userId, user.id),
        inArray(schema.assets.kind, ["image", "voice_note"]),
      ),
    )
    .returning({ kind: schema.assets.kind, storageKey: schema.assets.storageKey });
  // a deleted voice note is the user's recording: the file goes too, not only the row
  for (const a of gone) if (a.kind === "voice_note") await deleteObject(a.storageKey);
  return Response.json({ ok: true });
}
