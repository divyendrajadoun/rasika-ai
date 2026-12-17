"use server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { presetIds } from "@rasika/schema";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";

const input = z.object({
  name: z.string().max(60),
  handle: z.string().max(60),
  cta: z.string().max(60),
  endLine: z.string().max(120),
  preset: z.string().refine((id) => presetIds.includes(id)),
  text: z.string().max(300),
  captions: z.boolean(),
  music: z.boolean(),
  sfxIntensity: z.number().min(0).max(1),
  language: z.enum(["auto", "hi", "en", "hinglish"]),
});
export type Kit = z.infer<typeof input> & { id: string };

export async function myKits(): Promise<Kit[]> {
  const user = await requireUser();
  const rows = await db
    .select()
    .from(schema.brandKits)
    .where(eq(schema.brandKits.userId, user.id))
    .orderBy(desc(schema.brandKits.createdAt));
  return rows.flatMap((r) => {
    const v = r.endCard;
    const parsed = input.safeParse({
      ...v,
      name: r.name,
      handle: r.handle ?? "",
      captions: v.captions === "true",
      music: v.music === "true",
      sfxIntensity: Number(v.sfxIntensity),
    });
    return parsed.success ? [{ id: r.id, ...parsed.data }] : [];
  });
}

export async function saveKit(value: unknown) {
  const user = await requireUser();
  const r = input.safeParse(value);
  if (!r.success)
    return { ok: false, error: "Choose a house style and check the brand fields." } as const;
  const { name, handle, ...settings } = r.data;
  const [kit] = await db
    .insert(schema.brandKits)
    .values({
      userId: user.id,
      name,
      handle,
      endCard: Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, String(v)])),
    })
    .returning({ id: schema.brandKits.id });
  return { ok: true, kit: { ...r.data, id: kit!.id } } as const;
}
export async function forgetKit(id: string) {
  const user = await requireUser();
  await db
    .delete(schema.brandKits)
    .where(
      and(
        eq(schema.brandKits.userId, user.id),
        eq(schema.brandKits.id, z.string().uuid().parse(id)),
      ),
    );
  return { ok: true } as const;
}
