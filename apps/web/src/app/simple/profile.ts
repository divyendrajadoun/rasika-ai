"use server";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { copyObject, headObject, presignGet, presignPut, storageKey } from "@/lib/storage/s3";
import { ACCEPTED_IMAGE, extensionFor } from "@/lib/upload/plan";
import { BUSINESS_TYPES, chipsFor, type BusinessType } from "@/config/simple";

/**
 * Simple mode asks once for the business: its name, what it does and its logo. That is kept as the
 * account's Simple brand kit (a brand_kits row marked `simple`), so Studio lists it as a kit too.
 */
export interface SimpleProfile {
  id: string;
  name: string;
  handle: string;
  type: BusinessType;
  logoKey: string | null;
  logoUrl: string | null;
}

async function profileRow(userId: string) {
  const [row] = await db
    .select()
    .from(schema.brandKits)
    .where(
      and(
        eq(schema.brandKits.userId, userId),
        sql`${schema.brandKits.endCard}->>'simple' = 'true'`,
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function simpleProfile(): Promise<SimpleProfile | null> {
  const user = await requireUser("/simple");
  const row = await profileRow(user.id);
  if (!row) return null;
  const card = row.endCard;
  const type = (BUSINESS_TYPES as readonly string[]).includes(card.businessType ?? "")
    ? (card.businessType as BusinessType)
    : "shop";
  const logoKey = card.logoKey || null;
  return {
    id: row.id,
    name: row.name,
    handle: row.handle ?? "",
    type,
    logoKey,
    logoUrl: logoKey ? await presignGet(logoKey).catch(() => null) : null,
  };
}

const LogoUpload = z.object({
  filename: z.string().min(1).max(255),
  mime: z.string().max(100),
  size: z.number().int().positive(),
});

/** A presigned PUT for the logo; the key is saved with the profile once the upload finishes. */
export async function logoUploadUrl(
  input: unknown,
): Promise<{ ok: true; key: string; url: string } | { ok: false; error: string }> {
  const user = await requireUser("/simple/setup");
  const r = LogoUpload.safeParse(input);
  if (!r.success) return { ok: false, error: "Choose an image file." };
  if (!ACCEPTED_IMAGE.includes(r.data.mime))
    return { ok: false, error: "Use a JPG, PNG, WebP or HEIC image." };
  if (r.data.size > env.maxImageBytes) return { ok: false, error: "That image is too large." };
  const key = storageKey.logo(user.id, extensionFor(r.data.filename, r.data.mime));
  return { ok: true, key, url: await presignPut(key, r.data.mime) };
}

const ProfileInput = z.object({
  name: z.string().trim().min(1, "Write your business or brand name.").max(40),
  handle: z.string().trim().max(40).default(""),
  type: z.enum(BUSINESS_TYPES),
  /** a key from logoUploadUrl, "" to remove the logo, undefined to keep it */
  logoKey: z.string().max(200).optional(),
});

export async function saveSimpleProfile(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser("/simple/setup");
  const r = ProfileInput.safeParse(input);
  if (!r.success) return { ok: false, error: r.error.issues[0]?.message ?? "Check the form." };
  const v = r.data;
  if (v.logoKey && !v.logoKey.startsWith(`u/${user.id}/brand/`))
    return { ok: false, error: "Upload the logo again." };
  const row = await profileRow(user.id);
  const logoKey = v.logoKey === undefined ? (row?.endCard.logoKey ?? "") : v.logoKey;
  // the Studio kit fields, so this profile also appears among the saved brand kits
  const endCard: Record<string, string> = {
    simple: "true",
    businessType: v.type,
    logoKey,
    cta: "",
    endLine: "",
    preset: chipsFor(v.type)[0]!,
    text: "",
    captions: "true",
    music: "true",
    sfxIntensity: "0.6",
    language: "auto",
  };
  if (row)
    await db
      .update(schema.brandKits)
      .set({ name: v.name, handle: v.handle, endCard })
      .where(eq(schema.brandKits.id, row.id));
  else
    await db
      .insert(schema.brandKits)
      .values({ userId: user.id, name: v.name, handle: v.handle, endCard });
  revalidatePath("/simple");
  return { ok: true };
}

/**
 * Copy the saved logo into a reel as an image marked `role: logo`; the worker puts it on the end
 * card (pipeline.attach_logo) and never in a card mid-reel.
 */
export async function attachLogo(
  projectId: string,
): Promise<{ ok: true; assetId: string | null } | { ok: false; error: string }> {
  const user = await requireUser("/simple/new");
  const id = z.string().uuid().safeParse(projectId);
  if (!id.success) return { ok: false, error: "Upload your video first." };
  const [project] = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, id.data), eq(schema.projects.userId, user.id)));
  if (!project) return { ok: false, error: "Upload your video first." };
  const row = await profileRow(user.id);
  const from = row?.endCard.logoKey;
  if (!from) return { ok: true, assetId: null };
  const existing = await db
    .select({ id: schema.assets.id, meta: schema.assets.meta })
    .from(schema.assets)
    .where(and(eq(schema.assets.projectId, project.id), eq(schema.assets.kind, "image")));
  const already = existing.find((a) => (a.meta as { role?: string }).role === "logo");
  if (already) return { ok: true, assetId: already.id };
  const head = await headObject(from);
  if (!head)
    return { ok: false, error: "Your saved logo is missing. Add it again in your profile." };
  const assetId = crypto.randomUUID();
  const ext = from.split(".").pop() || "png";
  const key = storageKey.image(user.id, project.id, assetId, ext);
  try {
    await copyObject(from, key);
  } catch {
    return { ok: false, error: "Your logo could not be added. Try again, or turn the logo off." };
  }
  await db.insert(schema.assets).values({
    id: assetId,
    projectId: project.id,
    userId: user.id,
    kind: "image",
    storageKey: key,
    filename: `logo.${ext}`,
    mime: head.contentType || "image/png",
    sizeBytes: head.size || 1,
    meta: { role: "logo", label: "Logo", sayWhen: "", order: 999 } as schema.AssetMeta,
  });
  return { ok: true, assetId };
}
