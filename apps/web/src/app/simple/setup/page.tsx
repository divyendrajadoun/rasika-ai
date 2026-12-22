import type { Metadata } from "next";
import { SetupForm } from "@/components/simple/setup-form";
import { simpleProfile } from "../profile";

export const metadata: Metadata = { title: "Your business", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Asked once: the business name, what it does and its logo. Editable from the home's logo. */
export default async function SimpleSetup() {
  const profile = await simpleProfile();
  return (
    <div className="sm-wrap">
      <SetupForm
        initial={
          profile
            ? {
                name: profile.name,
                handle: profile.handle,
                type: profile.type,
                logoUrl: profile.logoUrl,
              }
            : null
        }
      />
    </div>
  );
}
