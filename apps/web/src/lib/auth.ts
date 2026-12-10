import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { db, schema } from "@/db";
import { createSupabaseServer } from "@/lib/supabase/server";
import { adminEmails, notifyAdmins } from "@/lib/notify";
import { siteUrl } from "@/lib/site";
import { UNLIMITED_CREDITS } from "@/config/pricing";

/** The owner's account: every reel free, the longest plan, never asked to buy reels. */
const UNLIMITED_EMAILS = ["divy2009@gmail.com"];

export function isUnlimited(email: string): boolean {
  return UNLIMITED_EMAILS.includes(email.trim().toLowerCase());
}

export interface SessionUser {
  id: string;
  email: string;
}

/**
 * Current Supabase user, or null. The session's JWT is verified here with the project's public
 * signing key (ES256, cached), so this costs no call to Supabase unless the token has expired and
 * is refreshed. Once per request (layout and page share it).
 */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await createSupabaseServer();
  const { data } = await supabase.auth.getClaims();
  const c = data?.claims;
  if (!c?.sub || typeof c.email !== "string" || !c.email) return null;
  return { id: c.sub, email: c.email };
});

/** The signed-in user's profile: one read, written only on the first visit or a new email. */
const profileOf = cache(async (user: SessionUser) => {
  const [row] = await db
    .select({
      credits: schema.profiles.credits,
      plan: schema.profiles.plan,
      email: schema.profiles.email,
    })
    .from(schema.profiles)
    .where(eq(schema.profiles.userId, user.id));
  if (!row) {
    await ensureProfile(user);
    return { credits: 1, plan: "free" };
  }
  if (row.email !== user.email)
    await db
      .update(schema.profiles)
      .set({ email: user.email })
      .where(eq(schema.profiles.userId, user.id));
  return row;
});

/** Redirects to /login when signed out; ensures a `profiles` row exists (free plan, 1 credit). */
export async function requireUser(
  next = "/dashboard",
): Promise<SessionUser & { credits: number; plan: string; unlimited: boolean }> {
  const user = await getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  const profile = await profileOf(user);
  if (isUnlimited(user.email))
    return { ...user, credits: UNLIMITED_CREDITS, plan: "creator", unlimited: true };
  return {
    ...user,
    credits: profile?.credits ?? 0,
    plan: profile?.plan ?? "free",
    unlimited: false,
  };
}

/** The first visit after signing up makes the profile (free plan, 1 credit) and tells the admins. */
async function ensureProfile(user: SessionUser): Promise<void> {
  const [created] = await db
    .insert(schema.profiles)
    .values({ userId: user.id, email: user.email })
    .onConflictDoNothing({ target: schema.profiles.userId })
    .returning({ userId: schema.profiles.userId });
  if (created) {
    await db.insert(schema.creditLedger).values({ userId: user.id, delta: 1, reason: "signup" });
    await notifyAdmins(
      `New sign-up: ${user.email}`,
      `${user.email} just signed up on Rasika (${new Date().toUTCString()}).

Every sign-up: ${siteUrl}/admin`,
    );
  }
}

/** The admin pages: signed in with an email listed in ADMIN_EMAILS, or a 404. */
export async function requireAdmin() {
  const user = await requireUser("/admin");
  if (!adminEmails().includes(user.email.toLowerCase())) notFound();
  return user;
}

/** For Route Handlers: returns the user or a 401 Response. */
export async function requireApiUser(): Promise<SessionUser | Response> {
  const user = await getUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  await profileOf(user);
  return user;
}

export const profilesTable = schema.profiles;
export const byUser = (userId: string) => eq(schema.projects.userId, userId);
