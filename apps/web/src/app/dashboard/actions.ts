"use server";

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { applyCaptionEdits } from "@/lib/caption-edit";
import { HandPatch, applyHandPatches } from "@/lib/hand-edit";
import { Plan } from "@rasika/schema";
import { db, schema } from "@/db";
import { SHOOT_CREDITS, SHOOT_MAX_SECONDS, plans, shootLengthError } from "@/config/pricing";
import { requireUser } from "@/lib/auth";
import { enqueueJob, redis } from "@/lib/jobs/queue";
import { dropMissingUploads } from "@/lib/upload/missing-files";
import { deleteObject, headObject, presignGet } from "@/lib/storage/s3";
import { isPresetId } from "@/config/presets";
import {
  PREVIEW_COUNT_TTL_SEC,
  PREVIEW_LIMIT,
  PREVIEW_SECONDS,
  PREVIEW_STATUS_TTL_SEC,
  isProjectKey,
  parsePreviewStatus,
  previewCountKey,
  previewStatusKey,
  previewsLeft,
} from "@/lib/style-preview";
import { canRetry } from "@/lib/recovery";
import { ACTIVE_STATUSES } from "@/lib/projects";
import { briefKind } from "@/config/briefs";
import { env } from "@/lib/env";

/** Photo settings from the wizard merge into what the asset already records (an AI image keeps its
 *  source and prompt, every image its size) instead of replacing it. */
const mergeMeta = (patch: Record<string, unknown>) =>
  sql`${schema.assets.meta} || ${JSON.stringify(patch)}::jsonb` as unknown as schema.AssetMeta;
/** Thrown inside a transaction to roll it back with a message for the user. */
class UserError extends Error {}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Take `cost` credits atomically (never below zero) and write the ledger line. An unlimited
 * account (lib/auth.ts) spends nothing; its ledger line records the reel at zero. */
async function spendCredits(
  tx: Tx,
  userId: string,
  cost: number,
  jobId: string,
  unlimited = false,
) {
  if (unlimited) {
    await tx
      .insert(schema.creditLedger)
      .values({ userId, delta: 0, reason: "reel (unlimited)", jobId });
    return;
  }
  const [left] = await tx
    .update(schema.profiles)
    .set({ credits: sql`${schema.profiles.credits} - ${cost}`, updatedAt: schema.now })
    .where(and(eq(schema.profiles.userId, userId), sql`${schema.profiles.credits} >= ${cost}`))
    .returning({ credits: schema.profiles.credits });
  if (!left)
    throw new UserError(
      `This needs ${cost} credit${cost === 1 ? "" : "s"}. Buy more on the Credits page.`,
    );
  await tx.insert(schema.creditLedger).values({ userId, delta: -cost, reason: "reel", jobId });
}

/** Run a charging transaction; a UserError rolls it back and comes back as the message. */
async function chargedTx(projectId: string, userId: string, fn: (tx: Tx) => Promise<unknown>): Promise<string | null> {
  try {
    await db.transaction(async (tx) => {
      // Serialize all five submission modes before changing the draft or debiting it.
      const [draft] = await tx.select({ status: schema.projects.status })
        .from(schema.projects)
        .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, userId),
          sql`${schema.projects.deletedAt} IS NULL`))
        .for("update");
      if (draft?.status !== "draft")
        throw new UserError("This draft is no longer available. Check Projects for your edit.");
      await fn(tx);
    });
    return null;
  } catch (e) {
    if (e instanceof UserError) return e.message;
    throw e;
  }
}

import {
  BriefSubmission,
  ClipsSubmission,
  PresenterSubmission,
  ScriptSubmission,
  WizardSubmission,
  animatedCost,
  creditCost,
  estimateSpokenSeconds,
} from "@/lib/wizard-schema";

/** A reference edit is written over this neutral preset (apps/worker pipeline.REFERENCE_BASE_PRESET). */
const REFERENCE_BASE_PRESET = "ghost-clean";

export type ActionResult = { ok: true; projectId: string } | { ok: false; error: string };

/** "Create my edit": finalises the project and enqueues the first pipeline job. */
export async function createEdit(input: unknown): Promise<ActionResult> {
  const user = await requireUser("/dashboard/new");
  const parsed = WizardSubmission.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid form" };
  const w = parsed.data;

  const [[project], [source]] = await Promise.all([
    db
      .select()
      .from(schema.projects)
      .where(and(eq(schema.projects.id, w.projectId), eq(schema.projects.userId, user.id))),
    db
      .select()
      .from(schema.assets)
      .where(and(eq(schema.assets.id, w.sourceAssetId), eq(schema.assets.projectId, w.projectId))),
  ]);
  if (!project) return { ok: false, error: "Project not found" };
  if (!source || source.kind !== "source_video")
    return { ok: false, error: "Upload the reel first" };
  if (w.referenceAssetId) {
    const [ref] = await db
      .select({ kind: schema.assets.kind })
      .from(schema.assets)
      .where(
        and(eq(schema.assets.id, w.referenceAssetId), eq(schema.assets.projectId, w.projectId)),
      );
    if (!ref || ref.kind !== "reference_video")
      return { ok: false, error: "Upload the reference reel first" };
  }

  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  if (w.durationSec > plan.maxSeconds) {
    return {
      ok: false,
      error: `Your ${plan.name} plan allows reels up to ${plan.maxSeconds} s. This one is ${Math.round(w.durationSec)} s.`,
    };
  }
  if (w.shoot) {
    // the browser measured the clip; the upload recorded what it measured too (the worker checks
    // the file itself again at probe)
    const tooLong = shootLengthError(Math.max(w.durationSec, source.meta.durationSec ?? 0));
    if (tooLong) return { ok: false, error: tooLong };
    if (w.referenceAssetId) return { ok: false, error: "An AI Studio Shoot has no reference reel." };
  }
  const cost = w.shoot
    ? SHOOT_CREDITS
    : creditCost(w.durationSec) + animatedCost(w.photos, w.options);
  if (user.credits < cost)
    return { ok: false, error: `This edit needs ${cost} credit(s); you have ${user.credits}.` };

  const txError = await chargedTx(w.projectId, user.id, async (tx) => {
    await tx
      .update(schema.projects)
      .set({
        title: w.title,
        status: "uploaded",
        stylePreset: w.referenceAssetId ? REFERENCE_BASE_PRESET : w.stylePreset,
        styleText: w.styleText || null,
        styleOptions: w.shoot
          ? // the take stays whole and in time: the AI picture is laid under the original voice
            {
              ...w.options,
              source: "shoot",
              cleanCut: false,
              hookFirst: false,
              autoEdit: false,
              aiImages: false,
              animated: false,
              broll: false,
              music: false,
              captions: false,
            }
          : w.referenceAssetId
            ? { ...w.options, source: "reference", fidelity: w.fidelity }
            : { ...w.options, source: "take" },
        brand: w.brand,
        durationSec: w.durationSec,
        creditsCost: cost,
        updatedAt: schema.now,
      })
      .where(eq(schema.projects.id, w.projectId));
    for (const [i, ph] of w.photos.entries()) {
      await tx
        .update(schema.assets)
        .set({ meta: mergeMeta({ label: ph.label, sayWhen: ph.sayWhen, crop: ph.crop, order: i, animate: ph.animate }) })
        .where(and(eq(schema.assets.id, ph.assetId), eq(schema.assets.projectId, w.projectId)));
    }
    const [job] = await tx
      .insert(schema.jobs)
      .values({
        projectId: w.projectId,
        userId: user.id,
        type: "probe",
        status: "uploaded",
        message: "Queued",
      })
      .returning({ id: schema.jobs.id });
    await spendCredits(tx, user.id, cost, job!.id, user.unlimited);
    await tx.insert(schema.auditLog).values({
      userId: user.id,
      action: "project.create_edit",
      entity: "project",
      entityId: w.projectId,
      meta: { cost, preset: w.stylePreset, photos: w.photos.length, shoot: w.shoot },
    });
    await enqueueJob({
      job_id: job!.id,
      project_id: w.projectId,
      user_id: user.id,
      type: "probe",
      payload: {
        source_key: source.storageKey,
        language_hint: w.options.language,
        max_duration_sec: w.shoot ? Math.min(plan.maxSeconds, SHOOT_MAX_SECONDS) : plan.maxSeconds,
      },
    });
  });
  if (txError) return { ok: false, error: txError };
  revalidatePath("/dashboard");
  return { ok: true, projectId: w.projectId };
}

/** Script-only reels need a project before the photos step (images upload against a project id). */
/** the clips of a many-clips reel together, before the dead air and the earlier takes come out */
const MAX_CLIPS_SECONDS = 15 * 60;

/** "Create my edit" for many clips: enqueue the assemble job; it joins the clips and hands off to
 *  probe, so the rest of the chain is the one a single take runs. */
export async function createClipsEdit(input: unknown): Promise<ActionResult> {
  const user = await requireUser("/dashboard/new");
  const parsed = ClipsSubmission.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid form" };
  const w = parsed.data;
  const [project] = await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, w.projectId), eq(schema.projects.userId, user.id)));
  if (!project) return { ok: false, error: "Project not found" };
  if (project.status !== "draft") return { ok: false, error: "This reel was already created" };
  const clips = await db
    .select()
    .from(schema.assets)
    .where(and(eq(schema.assets.projectId, w.projectId), eq(schema.assets.kind, "source_clip")));
  const byId = new Map(clips.map((c) => [c.id, c]));
  const picked = [...new Set(w.clipAssetIds)];
  if (picked.some((id) => !byId.has(id)))
    return { ok: false, error: "A clip is missing; upload it again" };
  // a clip still uploading has no length yet (the upload's "complete" writes it)
  if (picked.some((id) => !byId.get(id)!.meta.durationSec))
    return { ok: false, error: "Wait for every clip to finish uploading" };
  const rawSec = picked.reduce((s, id) => s + (byId.get(id)!.meta.durationSec ?? 0), 0);
  if (rawSec > MAX_CLIPS_SECONDS)
    return { ok: false, error: `Up to ${MAX_CLIPS_SECONDS / 60} minutes of clips in one reel.` };

  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  // charged on the joined take, which may be no longer than the plan allows
  const durationSec = Math.min(rawSec, plan.maxSeconds);
  const cost = creditCost(Math.max(1, durationSec)) + animatedCost(w.photos, w.options);
  if (user.credits < cost)
    return { ok: false, error: `This edit needs ${cost} credit(s); you have ${user.credits}.` };
  const dropped = clips.filter((c) => !picked.includes(c.id));

  const txError = await chargedTx(w.projectId, user.id, async (tx) => {
    await tx
      .update(schema.projects)
      .set({
        title: w.title,
        status: "uploaded",
        stylePreset: w.stylePreset,
        styleText: w.styleText || null,
        styleOptions: {
          ...w.options,
          ...(w.messy ? { cleanCut: true, messy: true } : {}),
          source: "clips",
          clipScript: w.script || undefined,
        },
        brand: w.brand,
        durationSec,
        creditsCost: cost,
        updatedAt: schema.now,
      })
      .where(eq(schema.projects.id, w.projectId));
    for (const [i, id] of picked.entries()) {
      await tx
        .update(schema.assets)
        .set({ meta: mergeMeta({ order: i }) })
        .where(eq(schema.assets.id, id));
    }
    // clips removed in the wizard after they had finished uploading
    for (const c of dropped) await tx.delete(schema.assets).where(eq(schema.assets.id, c.id));
    for (const [i, ph] of w.photos.entries()) {
      await tx
        .update(schema.assets)
        .set({ meta: mergeMeta({ label: ph.label, sayWhen: ph.sayWhen, crop: ph.crop, order: i, animate: ph.animate }) })
        .where(and(eq(schema.assets.id, ph.assetId), eq(schema.assets.projectId, w.projectId)));
    }
    const [job] = await tx
      .insert(schema.jobs)
      .values({
        projectId: w.projectId,
        userId: user.id,
        type: "assemble",
        status: "uploaded",
        message: "Queued",
      })
      .returning({ id: schema.jobs.id });
    await spendCredits(tx, user.id, cost, job!.id, user.unlimited);
    await tx.insert(schema.auditLog).values({
      userId: user.id,
      action: "project.create_clips_edit",
      entity: "project",
      entityId: w.projectId,
      meta: {
        cost,
        preset: w.stylePreset,
        clips: picked.length,
        rawSec,
        script: Boolean(w.script),
        messy: w.messy,
      },
    });
    await enqueueJob({
      job_id: job!.id,
      project_id: w.projectId,
      user_id: user.id,
      type: "assemble",
      payload: { language_hint: w.options.language, max_duration_sec: plan.maxSeconds },
    });
  });
  if (txError) return { ok: false, error: txError };
  for (const c of dropped) await deleteObject(c.storageKey).catch(() => {});
  revalidatePath("/dashboard");
  return { ok: true, projectId: w.projectId };
}

export async function createDraftProject(title: string): Promise<ActionResult> {
  const user = await requireUser("/dashboard/new");
  const clean = String(title || "Untitled reel")
    .trim()
    .slice(0, 120);
  const [p] = await db
    .insert(schema.projects)
    .values({ userId: user.id, title: clean || "Untitled reel" })
    .returning({ id: schema.projects.id });
  return { ok: true, projectId: p!.id };
}

/** "Create my edit" for a script-only reel: enqueue the narration job; it hands off to probe. */
export async function createScriptEdit(input: unknown): Promise<ActionResult> {
  const user = await requireUser("/dashboard/new");
  const parsed = ScriptSubmission.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid form" };
  const w = parsed.data;

  const [project] = await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, w.projectId), eq(schema.projects.userId, user.id)));
  if (!project) return { ok: false, error: "Project not found" };

  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  const est = estimateSpokenSeconds(w.script);
  if (est > plan.maxSeconds) {
    return {
      ok: false,
      error: `Spoken, this script runs about ${Math.round(est)} s; your ${plan.name} plan allows ${plan.maxSeconds} s.`,
    };
  }
  const cost = creditCost(Math.max(1, est)) + animatedCost(w.photos, w.options);
  if (user.credits < cost)
    return { ok: false, error: `This edit needs ${cost} credit(s); you have ${user.credits}.` };

  const txError = await chargedTx(w.projectId, user.id, async (tx) => {
    await tx
      .update(schema.projects)
      .set({
        title: w.title,
        status: "uploaded",
        stylePreset: w.stylePreset,
        styleText: w.styleText || null,
        styleOptions: {
          ...w.options,
          language: "en",
          source: "script",
          narrationScript: w.script,
          faceless: true,
          voice: w.voice,
        },
        brand: w.brand,
        durationSec: Math.round(est),
        creditsCost: cost,
        updatedAt: schema.now,
      })
      .where(eq(schema.projects.id, w.projectId));
    for (const [i, ph] of w.photos.entries()) {
      await tx
        .update(schema.assets)
        .set({ meta: mergeMeta({ label: ph.label, sayWhen: ph.sayWhen, crop: ph.crop, order: i, animate: ph.animate }) })
        .where(and(eq(schema.assets.id, ph.assetId), eq(schema.assets.projectId, w.projectId)));
    }
    const [job] = await tx
      .insert(schema.jobs)
      .values({
        projectId: w.projectId,
        userId: user.id,
        type: "synth",
        status: "uploaded",
        message: "Queued",
      })
      .returning({ id: schema.jobs.id });
    await spendCredits(tx, user.id, cost, job!.id, user.unlimited);
    await tx.insert(schema.auditLog).values({
      userId: user.id,
      action: "project.create_script_edit",
      entity: "project",
      entityId: w.projectId,
      meta: {
        cost,
        preset: w.stylePreset,
        photos: w.photos.length,
        voice: w.voice,
        words: w.script.split(/\s+/).length,
      },
    });
    await enqueueJob({
      job_id: job!.id,
      project_id: w.projectId,
      user_id: user.id,
      type: "synth",
      payload: {
        script: w.script,
        voice: w.voice,
        language_hint: "en",
        max_duration_sec: plan.maxSeconds,
      },
    });
  });
  if (txError) return { ok: false, error: txError };
  revalidatePath("/dashboard");
  return { ok: true, projectId: w.projectId };
}

/** "Create my film" for a film made from a brief: enqueue the compose job; it hands off to probe. */
export async function createBriefEdit(input: unknown): Promise<ActionResult> {
  const user = await requireUser("/dashboard/new");
  const parsed = BriefSubmission.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid form" };
  const w = parsed.data;
  const kind = briefKind(w.kind);
  if (!kind) return { ok: false, error: "Unknown kind of film" };
  const presenter = w.kind === "roundup" && w.speaker === "presenter";
  if (
    (w.kind === "roundup" && w.roundupLook === "reference") ||
    (w.kind === "researched" && w.explainerTheme === "reference")
  ) {
    const [ref] = await db
      .select({ kind: schema.assets.kind })
      .from(schema.assets)
      .where(
        and(
          eq(schema.assets.id, w.referenceAssetId ?? ""),
          eq(schema.assets.projectId, w.projectId),
        ),
      );
    if (!ref || ref.kind !== "reference_video")
      return { ok: false, error: "Upload the reel whose style you want first" };
  }
  if (presenter && !env.presenterEnabled)
    return { ok: false, error: "The AI presenter is not available yet; choose the voice." };

  const [project] = await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, w.projectId), eq(schema.projects.userId, user.id)));
  if (!project) return { ok: false, error: "Project not found" };

  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  const seconds = Math.min(w.seconds ? Number(w.seconds) + 2 : kind.maxSeconds, plan.maxSeconds);
  const cost = creditCost(seconds);
  if (user.credits < cost)
    return { ok: false, error: `This film needs ${cost} credit(s); you have ${user.credits}.` };

  const brief = {
    kind: w.kind,
    ...(w.url ? { url: w.url } : {}),
    ...(w.recipe ? { recipe: w.recipe } : {}),
    ...(w.subject ? { subject: w.subject } : {}),
    ...(w.topic ? { topic: w.topic } : {}),
    ...(w.focus ? { focus: w.focus } : {}),
    ...(w.seconds ? { seconds: Number(w.seconds) } : {}),
    ...(w.kind === "flyover"
      ? { brand: w.brand.name, line: w.closeLine ?? "", tail: w.closeTail ?? "" }
      : {}),
    ...(w.a ? { a: w.a, b: w.b, winner: w.winner } : {}),
    ...(w.kind === "researched"
      ? w.explainerTheme === "reference"
        ? { reference_asset: w.referenceAssetId }
        : { theme: w.explainerTheme }
      : {}),
    ...(w.kind === "toon"
      ? {
          host: w.host,
          look: w.toonLook,
          ...(w.cta ? { cta: `Comment ${w.cta.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}` } : {}),
        }
      : {}),
    ...(w.kind === "roundup"
      ? {
          post: w.post ?? "",
          mode: w.speaker,
          ...(w.roundupLook === "reference"
            ? { reference_asset: w.referenceAssetId }
            : { look: w.roundupLook }),
          ...(presenter ? { look_id: w.lookId, presenter_voice: w.presenterVoice } : {}),
        }
      : {}),
    ...(w.kind === "machine" && w.line ? { line: w.line, end: w.end || "ONE PROMPT" } : {}),
    narrate: w.narrate ?? kind.narrate,
    ...(w.voice ? { voice: w.voice } : {}),
  };

  const txError = await chargedTx(w.projectId, user.id, async (tx) => {
    await tx
      .update(schema.projects)
      .set({
        title: w.title || kind.title,
        status: "uploaded",
        stylePreset: kind.preset,
        styleText: null,
        styleOptions: {
          captions: kind.narrate,
          sfxIntensity: w.options.sfxIntensity,
          music: true,
          language: "en",
          source: "brief",
          faceless: !presenter,
          brief,
        },
        brand: w.brand,
        durationSec: seconds,
        creditsCost: cost,
        updatedAt: schema.now,
      })
      .where(eq(schema.projects.id, w.projectId));
    for (const [i, ph] of w.photos.entries()) {
      await tx
        .update(schema.assets)
        .set({ meta: mergeMeta({ label: ph.label, sayWhen: ph.sayWhen, crop: ph.crop, order: i, animate: ph.animate }) })
        .where(and(eq(schema.assets.id, ph.assetId), eq(schema.assets.projectId, w.projectId)));
    }
    const [job] = await tx
      .insert(schema.jobs)
      .values({
        projectId: w.projectId,
        userId: user.id,
        type: "compose",
        status: "uploaded",
        message: "Queued",
      })
      .returning({ id: schema.jobs.id });
    await spendCredits(tx, user.id, cost, job!.id, user.unlimited);
    await tx.insert(schema.auditLog).values({
      userId: user.id,
      action: "project.create_brief_film",
      entity: "project",
      entityId: w.projectId,
      meta: { cost, kind: w.kind, preset: kind.preset, photos: w.photos.length },
    });
    await enqueueJob({
      job_id: job!.id,
      project_id: w.projectId,
      user_id: user.id,
      type: "compose",
      payload: { max_duration_sec: plan.maxSeconds },
    });
  });
  if (txError) return { ok: false, error: txError };
  revalidatePath("/dashboard");
  return { ok: true, projectId: w.projectId };
}

/** "Create my edit" for an AI presenter reel: enqueue the HeyGen job; it hands off to probe. */
export async function createPresenterEdit(input: unknown): Promise<ActionResult> {
  const user = await requireUser("/dashboard/new");
  const parsed = PresenterSubmission.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid form" };
  const w = parsed.data;
  if (!w.lookId && !w.photoAssetId)
    return { ok: false, error: "Upload a photo or choose a stock presenter" };

  const [project] = await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, w.projectId), eq(schema.projects.userId, user.id)));
  if (!project) return { ok: false, error: "Project not found" };
  if (w.photoAssetId) {
    const [ph] = await db
      .select({ kind: schema.assets.kind })
      .from(schema.assets)
      .where(and(eq(schema.assets.id, w.photoAssetId), eq(schema.assets.projectId, w.projectId)));
    if (!ph || ph.kind !== "presenter_image")
      return { ok: false, error: "Upload the presenter photo first" };
  }

  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  const est = estimateSpokenSeconds(w.script);
  if (est > plan.maxSeconds) {
    return {
      ok: false,
      error: `Spoken, this script runs about ${Math.round(est)} s; your ${plan.name} plan allows ${plan.maxSeconds} s.`,
    };
  }
  const cost = creditCost(Math.max(1, est)) + animatedCost(w.photos, w.options);
  if (user.credits < cost)
    return { ok: false, error: `This edit needs ${cost} credit(s); you have ${user.credits}.` };

  const txError = await chargedTx(w.projectId, user.id, async (tx) => {
    await tx
      .update(schema.projects)
      .set({
        title: w.title,
        status: "uploaded",
        stylePreset: w.stylePreset,
        styleText: w.styleText || null,
        styleOptions: {
          ...w.options,
          source: "presenter",
          presenterVoice: w.voiceId,
          presenterLook: w.lookId,
        },
        brand: w.brand,
        durationSec: Math.round(est),
        creditsCost: cost,
        updatedAt: schema.now,
      })
      .where(eq(schema.projects.id, w.projectId));
    for (const [i, ph] of w.photos.entries()) {
      await tx
        .update(schema.assets)
        .set({ meta: mergeMeta({ label: ph.label, sayWhen: ph.sayWhen, crop: ph.crop, order: i, animate: ph.animate }) })
        .where(and(eq(schema.assets.id, ph.assetId), eq(schema.assets.projectId, w.projectId)));
    }
    const [job] = await tx
      .insert(schema.jobs)
      .values({
        projectId: w.projectId,
        userId: user.id,
        type: "presenter",
        status: "uploaded",
        message: "Queued",
      })
      .returning({ id: schema.jobs.id });
    await spendCredits(tx, user.id, cost, job!.id, user.unlimited);
    await tx.insert(schema.auditLog).values({
      userId: user.id,
      action: "project.create_presenter_edit",
      entity: "project",
      entityId: w.projectId,
      meta: {
        cost,
        preset: w.stylePreset,
        voice: w.voiceId,
        look: w.lookId,
        photo: Boolean(w.photoAssetId),
      },
    });
    await enqueueJob({
      job_id: job!.id,
      project_id: w.projectId,
      user_id: user.id,
      type: "presenter",
      payload: {
        script: w.script,
        voice_id: w.voiceId,
        look_id: w.lookId,
        language_hint: w.options.language,
        max_duration_sec: plan.maxSeconds,
      },
    });
  });
  if (txError) return { ok: false, error: txError };
  revalidatePath("/dashboard");
  return { ok: true, projectId: w.projectId };
}

export async function deleteProject(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  if (formData.get("confirm") !== "delete") return;
  await db.transaction(async (tx) => {
    const [project] = await tx.update(schema.projects)
      .set({ deletedAt: schema.now, status: "canceled", updatedAt: schema.now })
      .where(and(eq(schema.projects.id, id), eq(schema.projects.userId, user.id),
        sql`${schema.projects.deletedAt} IS NULL`)).returning({ id: schema.projects.id });
    if (!project) return;
    const [cleanup] = await tx.insert(schema.jobs)
      .values({ projectId: id, userId: user.id, status: "uploaded", type: "cleanup" })
      .returning({ id: schema.jobs.id });
    await tx.insert(schema.auditLog)
      .values({ userId: user.id, action: "project.delete", entity: "project", entityId: id });
    await enqueueJob({ job_id: cleanup!.id, project_id: id, user_id: user.id,
      type: "cleanup", payload: { keep_outputs: false, deleted_project: true } });
  });
  revalidatePath("/dashboard");
  redirect("/dashboard");
}

export async function duplicateProject(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const newId = await db.transaction(async (tx) => {
    const [p] = await tx.select().from(schema.projects)
      .where(and(eq(schema.projects.id, id), eq(schema.projects.userId, user.id)))
      .for("share");
    if (!p || p.deletedAt) redirect("/dashboard");
    const assets = await tx.select().from(schema.assets).where(eq(schema.assets.projectId, id));
    const [n] = await tx
      .insert(schema.projects)
      .values({
        userId: user.id,
        title: `${p.title} (copy)`,
        status: "draft",
        stylePreset: p.stylePreset,
        styleText: p.styleText,
        styleOptions: p.styleOptions,
        brand: p.brand,
        durationSec: p.durationSec,
        creditsCost: p.creditsCost,
      })
      .returning({ id: schema.projects.id });
    for (const a of assets) {
      if (a.kind === "source_video" || a.kind === "image" || a.kind === "thumbnail") {
        const [na] = await tx
          .insert(schema.assets)
          .values({ ...a, id: undefined, projectId: n!.id, createdAt: undefined })
          .returning({ id: schema.assets.id, kind: schema.assets.kind });
        if (na?.kind === "thumbnail")
          await tx
            .update(schema.projects)
            .set({ thumbnailAssetId: na.id })
            .where(eq(schema.projects.id, n!.id));
      }
    }
    return n!.id;
  });
  revalidatePath("/dashboard");
  redirect(`/dashboard/p/${newId}`);
}

/** Re-run the pipeline from the video check (idempotent: outputs are overwritten, credits are not
 * charged again). Used when a run failed or the worker stopped reporting. */
export async function retryEdit(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const expected = String(formData.get("attempt") ?? "");
  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  // a photo whose upload never landed is why many runs failed (NoSuchKey): forget it first
  if (/^[0-9a-f-]{36}$/.test(id)) {
    const [mine] = await db.select({ id: schema.projects.id }).from(schema.projects)
      .where(and(eq(schema.projects.id, id), eq(schema.projects.userId, user.id)));
    if (mine) await dropMissingUploads(id).catch(() => 0);
  }
  await db.transaction(async (tx) => {
    const [project] = await tx.select().from(schema.projects)
      .where(and(eq(schema.projects.id, id), eq(schema.projects.userId, user.id)))
      .for("update");
    if (!project || project.deletedAt || project.status === "canceled") return;
    const [last] = await tx.select().from(schema.jobs)
      .where(eq(schema.jobs.projectId, id)).orderBy(desc(schema.jobs.createdAt))
      .limit(1).for("update");
    if (!last || !canRetry(last, expected)) return;
    const [source] = await tx.select().from(schema.assets)
      .where(and(eq(schema.assets.projectId, id), eq(schema.assets.kind, "source_video")))
      .orderBy(desc(schema.assets.createdAt)).limit(1);
    const opts = project.styleOptions;
    const type = source ? "probe" : opts.source === "clips" ? "assemble"
      : opts.source === "brief" ? "compose"
      : opts.source === "script" && opts.narrationScript ? "synth" : null;
    if (!type) return;
    if (last.status !== "failed") {
      await tx.update(schema.jobs).set({ status: "canceled", updatedAt: schema.now,
        message: "Replaced by a newer attempt" }).where(eq(schema.jobs.id, last.id));
    }
    const [job] = await tx.insert(schema.jobs)
      .values({ projectId: id, userId: user.id, type, status: "uploaded",
        message: "Queued", attempt: last.attempt + 1 }).returning();
    await tx.update(schema.projects).set({ status: "uploaded", updatedAt: schema.now })
      .where(eq(schema.projects.id, id));
    await tx.insert(schema.auditLog).values({
      userId: user.id, action: "project.retry", entity: "project", entityId: id,
      meta: { job: job!.id, previous: last.id, from: type },
    });
    await enqueueJob({
      job_id: job!.id, project_id: id, user_id: user.id, type, attempt: job!.attempt,
      payload: {
        ...(source ? { source_key: source.storageKey } : {}),
        ...(type === "synth" ? { script: opts.narrationScript, voice: opts.voice } : {}),
        language_hint: opts.language,
        // an AI Studio Shoot runs from probe again (the worker reuses a result already paid for)
        max_duration_sec: opts.source === "shoot"
          ? Math.min(plan.maxSeconds, SHOOT_MAX_SECONDS) : plan.maxSeconds,
      },
    });
  });
  revalidatePath(`/dashboard/p/${id}`);
}

/** The project, when it is the user's and nothing is running on it (one job at a time). A re-edit
 *  (recut, revise, captions) renders the plan with the engine, which would put the original take
 *  back in place of an AI Studio Shoot's picture, so those are refused for a shoot. */
async function idleProject(userId: string, projectId: string, reEdit = false) {
  const [project] = await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, userId)));
  if (!project || project.deletedAt) return { error: "Project not found" } as const;
  if (reEdit && project.styleOptions.source === "shoot")
    return { error: "An AI Studio Shoot can't be edited this way. Make a new shoot instead." } as const;
  const [job] = await db
    .select({ status: schema.jobs.status })
    .from(schema.jobs)
    .where(eq(schema.jobs.projectId, projectId))
    .orderBy(desc(schema.jobs.createdAt))
    .limit(1);
  if (job && ACTIVE_STATUSES.has(job.status))
    return { error: "Wait for the current render to finish" } as const;
  return { project } as const;
}

/** re-edits of one reel that are not charged again (each re-plans and re-renders the reel) */
const MAX_FREE_RECUTS = 5;

const RecutInput = z.object({
  projectId: z.string().uuid(),
  transcriptVersion: z.number().int().positive(),
  removed: z.array(z.number().int().min(0)).max(20000),
  studioSound: z.boolean(),
});

/** The editor's "Render this edit": the original take is cut to the kept words, then the usual
 *  probe → transcribe → plan → render runs on the cut. Re-edits of a reel are not charged again. */
export async function recutEdit(input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = RecutInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid edit" };
  const r = parsed.data;
  const got = await idleProject(user.id, r.projectId, true);
  if ("error" in got) return { ok: false, error: got.error! };
  const [t] = await db
    .select({ words: schema.transcripts.words })
    .from(schema.transcripts)
    .where(
      and(
        eq(schema.transcripts.projectId, r.projectId),
        eq(schema.transcripts.version, r.transcriptVersion),
      ),
    );
  if (!t) return { ok: false, error: "That transcript is gone; reload the page" };
  // The worker changes jobs.type at each stage. Audit events keep the initial operation.
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entityId, r.projectId),
      inArray(schema.auditLog.action, ["project.recut", "project.reassemble"])));
  if (n >= MAX_FREE_RECUTS)
    return {
      ok: false,
      error: `Each reel includes ${MAX_FREE_RECUTS} re-edits; start a new edit for more.`,
    };
  const removed = [...new Set(r.removed)].filter((i) => i < t.words.length).sort((a, b) => a - b);
  if (removed.length >= t.words.length) return { ok: false, error: "Keep at least one word" };

  const [job] = await db
    .insert(schema.jobs)
    .values({
      projectId: r.projectId,
      userId: user.id,
      type: "recut",
      status: "uploaded",
      message: "Queued",
    })
    .returning({ id: schema.jobs.id });
  await db
    .update(schema.projects)
    .set({
      status: "uploaded",
      styleOptions: { ...got.project.styleOptions, studioSound: r.studioSound },
      updatedAt: schema.now,
    })
    .where(eq(schema.projects.id, r.projectId));
  await db.insert(schema.auditLog).values({
    userId: user.id,
    action: "project.recut",
    entity: "project",
    entityId: r.projectId,
    meta: { job: job!.id, removed: removed.length, studioSound: r.studioSound },
  });
  await enqueueJob({
    job_id: job!.id,
    project_id: r.projectId,
    user_id: user.id,
    type: "recut",
    payload: { transcript_version: r.transcriptVersion, removed },
  });
  revalidatePath(`/dashboard/p/${r.projectId}`);
  return { ok: true, projectId: r.projectId };
}

/** typed changes to one reel that are not charged (each re-renders the reel) */
const MAX_FREE_REVISIONS = 10;

const ReviseInput = z.object({
  projectId: z.string().uuid(),
  request: z.string().trim().min(3, "Say what to change").max(1000),
  baseVersion: z.number().int().positive().optional(),
  elementId: z.string().min(1).max(64).optional(),
  operation: z.enum(["remove", "replace", "raise", "lower"]).optional(),
  imageId: z.string().uuid().optional(),
  restore: z.number().int().positive().optional(),
  tone:z.enum(["Calm","Balanced","Punchy"]).optional(),
});

/** "Change it by typing": the worker revises the reel's edit plan from the request (revise.py)
 *  and renders it again. Not charged, up to MAX_FREE_REVISIONS per reel. */
export async function reviseReel(input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = ReviseInput.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Say what to change" };
  const r = parsed.data;
  const got = await idleProject(user.id, r.projectId, true);
  if ("error" in got) return { ok: false, error: got.error! };
  const [[plan], [{ n } = { n: 0 }]] = await Promise.all([
    db
      .select({ version: schema.editPlans.version })
      .from(schema.editPlans)
      .where(eq(schema.editPlans.projectId, r.projectId))
      .orderBy(desc(schema.editPlans.version))
      .limit(1),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, r.projectId), eq(schema.auditLog.action, "project.revise"))),
  ]);
  if (!plan) return { ok: false, error: "This reel has no edit to change yet" };
  if ((r.baseVersion && plan.version !== r.baseVersion) ||
      ((r.elementId || r.restore) && !r.baseVersion))
    return { ok: false, error: "Reload the project to edit its latest version." };
  if ([r.elementId,r.tone,r.restore].filter(Boolean).length>1)
    return {ok:false,error:"Choose one design change at a time."};
  if (r.operation && !r.elementId) return { ok: false, error: "Select a graphic first." };
  if (r.restore) {
    const [prior] = await db.select({ id: schema.editPlans.id }).from(schema.editPlans)
      .where(and(eq(schema.editPlans.projectId, r.projectId), eq(schema.editPlans.version, r.restore)));
    if (!prior || r.restore >= plan.version) return {ok:false, error:"Choose an earlier version."};
  }
  if (n >= MAX_FREE_REVISIONS)
    return {
      ok: false,
      error: `Each reel includes ${MAX_FREE_REVISIONS} design changes. Start a new edit for more.`,
    };
  const [job] = await db
    .insert(schema.jobs)
    .values({
      projectId: r.projectId,
      userId: user.id,
      type: "revise",
      status: "uploaded",
      message: "Queued",
    })
    .returning({ id: schema.jobs.id });
  await db
    .update(schema.projects)
    .set({ status: "uploaded", updatedAt: schema.now })
    .where(eq(schema.projects.id, r.projectId));
  await db.insert(schema.auditLog).values({
    userId: user.id,
    action: "project.revise",
    entity: "project",
    entityId: r.projectId,
    meta: { job: job!.id, request: r.request },
  });
  await enqueueJob({
    job_id: job!.id,
    project_id: r.projectId,
    user_id: user.id,
    type: "revise",
    payload: { ...r },
  });
  revalidatePath(`/dashboard/p/${r.projectId}`);
  return { ok: true, projectId: r.projectId };
}

const CaptionInput = z.object({
  projectId: z.string().uuid(),
  /** the transcript version the lines were made from (a newer one means the page is stale) */
  version: z.number().int().positive(),
  edits: z
    .array(
      z.object({
        i0: z.number().int().min(0),
        i1: z.number().int().min(0),
        text: z.string().max(400),
      }),
    )
    .min(1)
    .max(2000),
});

/** Fixed captions: the transcript is saved again with the user's words (timings kept) and the reel
 *  is rendered again on its current edit. No new design, not charged. */
export async function saveCaptions(input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = CaptionInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid captions" };
  const r = parsed.data;
  const got = await idleProject(user.id, r.projectId, true);
  if ("error" in got) return { ok: false, error: got.error! };
  const [[tr], [plan]] = await Promise.all([
    db
      .select()
      .from(schema.transcripts)
      .where(eq(schema.transcripts.projectId, r.projectId))
      .orderBy(desc(schema.transcripts.version))
      .limit(1),
    db
      .select({ version: schema.editPlans.version })
      .from(schema.editPlans)
      .where(eq(schema.editPlans.projectId, r.projectId))
      .orderBy(desc(schema.editPlans.version))
      .limit(1),
  ]);
  if (!tr || !plan) return { ok: false, error: "This reel has no captions to fix yet" };
  if (tr.version !== r.version)
    return { ok: false, error: "The transcript changed since you opened it; reload the page" };
  const words = applyCaptionEdits(tr.words, r.edits);
  if (JSON.stringify(words) === JSON.stringify(tr.words))
    return { ok: false, error: "Nothing changed" };
  if (words.length === 0) return { ok: false, error: "Keep at least one word" };

  const [job] = await db.transaction(async (tx) => {
    await tx.insert(schema.transcripts).values({
      projectId: r.projectId,
      language: tr.language,
      words,
      version: tr.version + 1,
    });
    await tx
      .update(schema.projects)
      .set({ status: "uploaded", updatedAt: schema.now })
      .where(eq(schema.projects.id, r.projectId));
    return tx
      .insert(schema.jobs)
      .values({
        projectId: r.projectId,
        userId: user.id,
        type: "render_preview",
        status: "uploaded",
        message: "Queued",
      })
      .returning({ id: schema.jobs.id });
  });
  await db.insert(schema.auditLog).values({
    userId: user.id,
    action: "project.captions",
    entity: "project",
    entityId: r.projectId,
    meta: { job: job!.id, transcript: tr.version + 1, lines: r.edits.length },
  });
  await enqueueJob({
    job_id: job!.id,
    project_id: r.projectId,
    user_id: user.id,
    type: "render_preview",
    payload: { plan_version: plan.version, then_final: true },
  });
  revalidatePath(`/dashboard/p/${r.projectId}`);
  return { ok: true, projectId: r.projectId };
}

/** hand-edit saves per reel (no AI; each one renders the reel again) */
const MAX_HAND_SAVES = 30;

const HandEditInput = z.object({
  projectId: z.string().uuid(),
  baseVersion: z.number().int().positive(),
  patches: z.array(HandPatch).min(1).max(200),
});

/** "Edit by hand": the user's moves, sizes, words, photos, borders and deletions, applied to the
 *  saved plan (never a plan sent by the page), saved as a new design version and rendered. */
export async function saveHandEdit(input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = HandEditInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Those changes could not be read. Reload the editor." };
  const r = parsed.data;
  const got = await idleProject(user.id, r.projectId, true);
  if ("error" in got) return { ok: false, error: got.error! };
  const [[{ n } = { n: 0 }], images] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, r.projectId), eq(schema.auditLog.action, "project.handedit"))),
    db
      .select({ id: schema.assets.id, meta: schema.assets.meta })
      .from(schema.assets)
      .where(and(eq(schema.assets.projectId, r.projectId), eq(schema.assets.kind, "image"))),
  ]);
  if (n >= MAX_HAND_SAVES)
    return { ok: false, error: `Each reel includes ${MAX_HAND_SAVES} hand-edit saves. Start a new edit for more.` };
  const result = await db.transaction(async (tx) => {
    // one save at a time per reel: the project row is locked until the new version is written
    await tx.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.id, r.projectId)).for("update");
    const [row] = await tx
      .select({ version: schema.editPlans.version, plan: schema.editPlans.plan })
      .from(schema.editPlans)
      .where(eq(schema.editPlans.projectId, r.projectId))
      .orderBy(desc(schema.editPlans.version))
      .limit(1);
    if (!row) return { error: "This reel has no design to edit yet." };
    if (row.version !== r.baseVersion) return { error: "The reel changed since you opened the editor. Reload it." };
    const plan = row.plan as Record<string, unknown> & { elements?: unknown };
    if (!Array.isArray(plan.elements) || !plan.style)
      return { error: "This kind of reel cannot be edited by hand yet." };
    const applied = applyHandPatches(
      plan.elements as Array<Record<string, unknown> & { id: string; type: string }>,
      r.patches,
      new Map(images.map((i) => [i.id, (i.meta ?? {}) as { width?: number; height?: number }])),
      Number((plan.meta as { durationSec?: number } | undefined)?.durationSec) || 600,
    );
    if ("error" in applied) return { error: applied.error };
    const next = { ...plan, elements: applied.elements };
    const check = Plan.safeParse(next);
    if (!check.success) {
      const issue = check.error.issues[0];
      return { error: `That change does not fit the reel (${issue?.path.join(".")}: ${issue?.message}).` };
    }
    const summary = `Edited by hand (${applied.changed} ${applied.changed === 1 ? "graphic" : "graphics"})`;
    await tx.insert(schema.editPlans).values({
      projectId: r.projectId,
      version: row.version + 1,
      plan: next,
      createdBy: "user",
      validatorReport: { summary, hand: true },
    });
    await tx
      .update(schema.projects)
      .set({ status: "uploaded", updatedAt: schema.now })
      .where(eq(schema.projects.id, r.projectId));
    const [job] = await tx
      .insert(schema.jobs)
      .values({ projectId: r.projectId, userId: user.id, type: "render_preview", status: "uploaded", message: "Queued" })
      .returning({ id: schema.jobs.id });
    return { version: row.version + 1, job: job!.id, summary, changed: applied.changed };
  });
  if ("error" in result) return { ok: false, error: result.error! };
  await db.insert(schema.auditLog).values({
    userId: user.id,
    action: "project.handedit",
    entity: "project",
    entityId: r.projectId,
    meta: { job: result.job, version: result.version, graphics: result.changed },
  });
  await enqueueJob({
    job_id: result.job,
    project_id: r.projectId,
    user_id: user.id,
    type: "render_preview",
    payload: { plan_version: result.version, then_final: true },
  });
  revalidatePath(`/dashboard/p/${r.projectId}`);
  return { ok: true, projectId: r.projectId };
}

const ShotReviewInput = z.object({
  projectId: z.string().uuid(),
  /** the shots to keep, in this order */
  order: z.array(z.string().uuid()).min(1, "Keep at least one shot").max(30),
  stylePreset: WizardSubmission.shape.stylePreset,
  styleText: WizardSubmission.shape.styleText,
  options: WizardSubmission.shape.options,
});

/** One messy video, after the clean-up: the user's shots and style. The same order as the worker's
 *  goes straight on to the edit; a changed order is joined again first. Not a re-edit. */
export async function finishShotReview(input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = ShotReviewInput.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid form" };
  const r = parsed.data;
  const got = await idleProject(user.id, r.projectId);
  if ("error" in got) return { ok: false, error: got.error! };
  const project = got.project;
  if (!project.styleOptions.messy || project.styleOptions.reviewed)
    return { ok: false, error: "This reel is not waiting for a shot check" };
  const assets = await db
    .select()
    .from(schema.assets)
    .where(
      and(
        eq(schema.assets.projectId, r.projectId),
        inArray(schema.assets.kind, ["source_clip", "source_video"]),
      ),
    );
  const joined = assets.find((a) => a.kind === "source_video" && a.meta.assembled);
  if (!joined?.meta.arrangement) return { ok: false, error: "The shots are not ready yet" };
  const shotIds = new Set(assets.filter((a) => a.meta.shotOf).map((a) => a.id));
  const order = [...new Set(r.order)].filter((id) => shotIds.has(id));
  if (!order.length) return { ok: false, error: "Keep at least one shot" };
  const span = new Map(joined.meta.arrangement.map((d) => [d.id, d.end - d.start]));
  const keptSec = order.reduce((s, id) => s + (span.get(id) ?? 0), 0);
  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  if (keptSec > plan.maxSeconds + 0.5)
    return {
      ok: false,
      error: `The shots you kept add up to ${Math.round(keptSec)} s; your plan allows ${plan.maxSeconds} s. Leave a few out.`,
    };
  const same =
    order.join() ===
    joined.meta.arrangement
      .filter((d) => d.keep)
      .map((d) => d.id)
      .join();
  const type = same ? "probe" : "assemble";
  const [job] = await db
    .insert(schema.jobs)
    .values({
      projectId: r.projectId,
      userId: user.id,
      type,
      status: "uploaded",
      message: "Queued",
    })
    .returning({ id: schema.jobs.id });
  await db
    .update(schema.projects)
    .set({
      status: "uploaded",
      stylePreset: r.stylePreset,
      styleText: r.styleText || null,
      styleOptions: {
        ...project.styleOptions,
        ...r.options,
        cleanCut: true,
        reviewed: true,
      },
      updatedAt: schema.now,
    })
    .where(eq(schema.projects.id, r.projectId));
  await db.insert(schema.auditLog).values({
    userId: user.id,
    action: "project.shot_review",
    entity: "project",
    entityId: r.projectId,
    meta: {
      job: job!.id,
      kept: order.length,
      of: shotIds.size,
      changed: !same,
      preset: r.stylePreset,
    },
  });
  const common = { language_hint: r.options.language, max_duration_sec: plan.maxSeconds };
  await enqueueJob({
    job_id: job!.id,
    project_id: r.projectId,
    user_id: user.id,
    type,
    payload: same
      ? { ...common, source_key: joined.storageKey }
      : { ...common, order, proceed: true },
  });
  revalidatePath(`/dashboard/p/${r.projectId}`);
  return { ok: true, projectId: r.projectId };
}

const ReassembleInput = z.object({
  projectId: z.string().uuid(),
  /** the clips to keep, in this order */
  order: z.array(z.string().uuid()).min(1, "Keep at least one clip").max(30),
});

/** The clips panel's "Join again": the clips in the user's own order, then the usual chain. It
 *  counts as one of the reel's free re-edits. */
export async function reassembleClips(input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = ReassembleInput.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid order" };
  const r = parsed.data;
  const got = await idleProject(user.id, r.projectId);
  if ("error" in got) return { ok: false, error: got.error! };
  if (got.project.styleOptions.source !== "clips")
    return { ok: false, error: "This reel has no clips" };
  const clips = await db
    .select({ id: schema.assets.id })
    .from(schema.assets)
    .where(and(eq(schema.assets.projectId, r.projectId), eq(schema.assets.kind, "source_clip")));
  const have = new Set(clips.map((c) => c.id));
  const order = [...new Set(r.order)].filter((id) => have.has(id));
  if (!order.length) return { ok: false, error: "Keep at least one clip" };
  // The worker changes jobs.type at each stage. Audit events keep the initial operation.
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entityId, r.projectId),
      inArray(schema.auditLog.action, ["project.recut", "project.reassemble"])));
  if (n >= MAX_FREE_RECUTS)
    return {
      ok: false,
      error: `Each reel includes ${MAX_FREE_RECUTS} re-edits; start a new edit for more.`,
    };
  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  const [job] = await db
    .insert(schema.jobs)
    .values({
      projectId: r.projectId,
      userId: user.id,
      type: "assemble",
      status: "uploaded",
      message: "Queued",
    })
    .returning({ id: schema.jobs.id });
  await db
    .update(schema.projects)
    .set({ status: "uploaded", updatedAt: schema.now })
    .where(eq(schema.projects.id, r.projectId));
  await db.insert(schema.auditLog).values({
    userId: user.id,
    action: "project.reassemble",
    entity: "project",
    entityId: r.projectId,
    meta: { job: job!.id, kept: order.length, of: clips.length },
  });
  await enqueueJob({
    job_id: job!.id,
    project_id: r.projectId,
    user_id: user.id,
    type: "assemble",
    payload: {
      order,
      language_hint: got.project.styleOptions.language,
      max_duration_sec: plan.maxSeconds,
    },
  });
  revalidatePath(`/dashboard/p/${r.projectId}`);
  return { ok: true, projectId: r.projectId };
}

const ExportInput = z.object({
  projectId: z.string().uuid(),
  format: z.enum(["1:1", "4:5", "16:9"]),
});

/** The finished reel in another shape, fitted on a blurred backdrop (worker media.export_shape). */
export async function exportReel(input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = ExportInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Unknown shape" };
  const r = parsed.data;
  const got = await idleProject(user.id, r.projectId);
  if ("error" in got) return { ok: false, error: got.error! };
  const [out] = await db
    .select({ id: schema.assets.id })
    .from(schema.assets)
    .where(and(eq(schema.assets.projectId, r.projectId), eq(schema.assets.kind, "output_1080")));
  if (!out) return { ok: false, error: "Render the reel first" };
  const [job] = await db
    .insert(schema.jobs)
    .values({
      projectId: r.projectId,
      userId: user.id,
      type: "export",
      status: "uploaded",
      message: `Exporting ${r.format}…`,
    })
    .returning({ id: schema.jobs.id });
  await enqueueJob({
    job_id: job!.id,
    project_id: r.projectId,
    user_id: user.id,
    type: "export",
    payload: { format: r.format },
  });
  revalidatePath(`/dashboard/p/${r.projectId}`);
  return { ok: true, projectId: r.projectId };
}

const PreviewInput = z.object({
  projectId: z.string().uuid(),
  preset: z
    .string()
    .max(80)
    .refine((id) => isPresetId(id), { message: "Unknown style" }),
});
export type PreviewStartResult =
  | { ok: true; previewId: string; left: number }
  | { ok: false; error: string; left?: number };

/** "Preview on my video" (Simple mode): the first seconds of the take in one style, rendered by
 *  the worker from the queue alone (no jobs row, no credit). PREVIEW_LIMIT per project; the Redis
 *  contract is in lib/style-preview.ts. */
export async function previewStyle(projectId: string, preset: string): Promise<PreviewStartResult> {
  const user = await requireUser("/simple/new");
  const parsed = PreviewInput.safeParse({ projectId, preset });
  if (!parsed.success) return { ok: false, error: "Pick a style to preview" };
  const [project] = await db
    .select({ id: schema.projects.id, deletedAt: schema.projects.deletedAt })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, user.id)));
  if (!project || project.deletedAt) return { ok: false, error: "Project not found" };
  const [source] = await db
    .select({ storageKey: schema.assets.storageKey })
    .from(schema.assets)
    .where(and(eq(schema.assets.projectId, projectId), eq(schema.assets.kind, "source_video")))
    .orderBy(desc(schema.assets.createdAt))
    .limit(1);
  if (!source || !(await headObject(source.storageKey)))
    return { ok: false, error: "Upload your video first" };

  const r = redis();
  const countKey = previewCountKey(projectId);
  const used = await r.incr(countKey);
  if (used === 1) await r.expire(countKey, PREVIEW_COUNT_TTL_SEC);
  if (used > PREVIEW_LIMIT)
    return {
      ok: false,
      error: `You've used the ${PREVIEW_LIMIT} free previews for this video.`,
      left: 0,
    };
  const previewId = crypto.randomUUID();
  try {
    // a first status, so the first poll has something to show; the worker overwrites it
    await r.set(
      previewStatusKey(previewId),
      JSON.stringify({ status: "working", progress: 0, message: "Queued" }),
      "EX",
      PREVIEW_STATUS_TTL_SEC,
    );
    await enqueueJob({
      job_id: previewId,
      project_id: projectId,
      user_id: user.id,
      type: "style_preview",
      payload: {
        source_key: source.storageKey,
        preset: parsed.data.preset,
        preview_id: previewId,
        seconds: PREVIEW_SECONDS,
      },
    });
  } catch (e) {
    await r.decr(countKey).catch(() => {});
    throw e;
  }
  return { ok: true, previewId, left: previewsLeft(used) };
}

export type PreviewStatusResult =
  | {
      ok: true;
      status: "working" | "done" | "failed";
      progress: number;
      message: string;
      url?: string;
      error?: string;
    }
  | { ok: false; error: string };

/** The worker's progress on one preview; a finished one comes with a signed link to play it. */
export async function stylePreviewStatus(
  projectId: string,
  previewId: string,
): Promise<PreviewStatusResult> {
  const user = await requireUser("/simple/new");
  const ids = z.object({ projectId: z.string().uuid(), previewId: z.string().uuid() });
  if (!ids.safeParse({ projectId, previewId }).success)
    return { ok: false, error: "Unknown preview" };
  const [project] = await db
    .select({ userId: schema.projects.userId, deletedAt: schema.projects.deletedAt })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, user.id)));
  if (!project || project.deletedAt) return { ok: false, error: "Project not found" };
  const s = parsePreviewStatus(await redis().get(previewStatusKey(previewId)));
  // not written yet (or expired): still queued as far as the page can tell; the page times out
  if (!s) return { ok: true, status: "working", progress: 0, message: "Queued" };
  if (s.status === "working")
    return { ok: true, status: "working", progress: s.progress, message: s.message };
  if (s.status === "failed")
    return { ok: true, status: "failed", progress: s.progress, message: s.message, error: s.error };
  if (!s.key || !isProjectKey(s.key, project.userId, projectId))
    return { ok: true, status: "failed", progress: 0, message: "", error: "Preview not found" };
  return {
    ok: true,
    status: "done",
    progress: 100,
    message: s.message,
    url: await presignGet(s.key),
  };
}
