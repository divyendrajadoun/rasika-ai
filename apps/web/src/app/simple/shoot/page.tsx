import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SHOOT_CREDITS, SHOOT_MAX_SECONDS, plans } from "@/config/pricing";
import { requireUser } from "@/lib/auth";
import { ShootMaker } from "@/components/simple/shoot-maker";
import { T } from "@/components/simple/lang";
import { simpleProfile } from "../profile";

export const metadata: Metadata = { title: "AI Studio Shoot", robots: { index: false } };
export const dynamic = "force-dynamic";

/** AI Studio Shoot: a phone video reshot by AI in new places and studio light, the voice kept. */
export default async function SimpleShoot() {
  const user = await requireUser("/simple/shoot");
  const profile = await simpleProfile();
  if (!profile) redirect("/simple/setup");
  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  if (!user.unlimited && user.credits < SHOOT_CREDITS)
    return (
      <div className="sm-wrap">
        <h1 className="sm-h1">
          <T en="You need more credits" hi="और क्रेडिट चाहिए" />
        </h1>
        <p className="sm-sub">
          <T
            en={`An AI Studio Shoot needs ${SHOOT_CREDITS} credits; you have ${user.credits}. Pay by UPI, no subscription.`}
            hi={`AI स्टूडियो शूट के लिए ${SHOOT_CREDITS} क्रेडिट चाहिए, आपके पास ${user.credits} हैं। UPI से पेमेंट, कोई सब्सक्रिप्शन नहीं।`}
          />
        </p>
        <Link href="/dashboard/credits" className="sm-btn mt-6">
          <T en="Buy credits" hi="क्रेडिट खरीदें" />
        </Link>
      </div>
    );
  return (
    <ShootMaker
      profile={{ name: profile.name, handle: profile.handle }}
      credits={user.credits}
      unlimited={user.unlimited}
      maxSeconds={Math.min(SHOOT_MAX_SECONDS, plan.maxSeconds)}
      planName={plan.name}
    />
  );
}
