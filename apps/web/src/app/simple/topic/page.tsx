import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { briefKind } from "@/config/briefs";
import { plans } from "@/config/pricing";
import { requireUser } from "@/lib/auth";
import { creditCost } from "@/lib/wizard-schema";
import { TopicMaker } from "@/components/simple/topic-maker";
import { T } from "@/components/simple/lang";
import { simpleProfile } from "../profile";

export const metadata: Metadata = { title: "Reel from a topic", robots: { index: false } };
export const dynamic = "force-dynamic";

/** "No video?": one screen for the toon explainer (a cartoon host explains a topic). */
export default async function SimpleTopic() {
  const user = await requireUser("/simple/topic");
  const profile = await simpleProfile();
  if (!profile) redirect("/simple/setup");
  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  const kind = briefKind("toon")!;
  // the same length and price createBriefEdit charges for a toon film
  const cost = creditCost(Math.min(kind.maxSeconds, plan.maxSeconds));
  if (!user.unlimited && user.credits < cost)
    return (
      <div className="sm-wrap">
        <h1 className="sm-h1">
          <T en="You need more credits" hi="और क्रेडिट चाहिए" />
        </h1>
        <p className="sm-sub">
          <T
            en={`A cartoon explainer needs ${cost} credits; you have ${user.credits}. Pay by UPI, no subscription.`}
            hi={`कार्टून वाली रील के लिए ${cost} क्रेडिट चाहिए, आपके पास ${user.credits} हैं। UPI से पेमेंट, कोई सब्सक्रिप्शन नहीं।`}
          />
        </p>
        <Link href="/dashboard/credits" className="sm-btn mt-6">
          <T en="Buy credits" hi="क्रेडिट खरीदें" />
        </Link>
      </div>
    );
  return (
    <TopicMaker
      brand={{ name: profile.name, handle: profile.handle }}
      cost={cost}
      unlimited={user.unlimited}
    />
  );
}
