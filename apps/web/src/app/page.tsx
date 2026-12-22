import { LandingV1 } from "@/components/landing/page-v1";
import { LandingV2 } from "@/components/landing-v2/page-v2";
import { SimpleLanding } from "@/components/landing-simple/page";

// Keep explicit overrides and the /v1 and /v2 routes available for comparison.
export default function LandingPage() {
  if (process.env.NEXT_PUBLIC_LANDING === "v1") return <LandingV1 />;
  if (process.env.NEXT_PUBLIC_LANDING === "v2") return <LandingV2 />;
  return <SimpleLanding />;
}
