import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { plans } from "@/config/pricing";
import { requireUser } from "@/lib/auth";
import { aiImagesEnabled } from "@/lib/ai-images";
import { Maker } from "@/components/simple/maker";
import { T } from "@/components/simple/lang";
import { simpleProfile } from "../profile";

export const metadata: Metadata = { title: "New reel", robots: { index: false } };
export const dynamic = "force-dynamic";

/** The three steps: pick your video, add your stuff, pick a style. */
export default async function SimpleNew({
  searchParams,
}: {
  searchParams: Promise<{ style?: string; title?: string; source?: string }>;
}) {
  const user = await requireUser("/simple/new");
  const profile = await simpleProfile();
  if (!profile) redirect("/simple/setup");
  const { style, title, source } = await searchParams;
  const plan = plans.find((p) => p.id === user.plan) ?? plans[0]!;
  if (user.credits < 1)
    return (
      <div className="sm-wrap">
        <h1 className="sm-h1">
          <T en="You've used your free reel" hi="आपकी मुफ़्त रील बन चुकी है" />
        </h1>
        <p className="sm-sub">
          <T
            en="Buy credits to keep going. 1 credit = 1 reel up to 90 seconds. Pay by UPI, no subscription."
            hi="आगे बढ़ने के लिए क्रेडिट लें। 1 क्रेडिट = 90 सेकंड तक की 1 रील। UPI से पेमेंट, कोई सब्सक्रिप्शन नहीं।"
          />
        </p>
        <Link href="/dashboard/credits" className="sm-btn mt-6">
          <T en="Buy credits" hi="क्रेडिट खरीदें" />
        </Link>
      </div>
    );
  return (
    <Maker
      profile={{
        name: profile.name,
        handle: profile.handle,
        type: profile.type,
        logoUrl: profile.logoUrl,
      }}
      credits={user.credits}
      unlimited={user.unlimited}
      maxSeconds={plan.maxSeconds}
      planName={plan.name}
      aiImagesEnabled={aiImagesEnabled()}
      initialStyle={style && /^[a-z0-9-]+$/.test(style) ? style : undefined}
      initialTitle={(title ?? "").slice(0, 80)}
      initialReference={source === "reference"}
    />
  );
}
