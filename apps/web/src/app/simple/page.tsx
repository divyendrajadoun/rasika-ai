import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { ACTIVE_STATUSES, listProjects } from "@/lib/projects";
import { fmtDuration } from "@/components/dashboard/project-card";
import { T } from "@/components/simple/lang";
import { ShootCard } from "@/components/simple/shoot-card";
import { simpleProfile } from "./profile";

export const metadata: Metadata = { title: "Your reels", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Simple home: the business, its credits, one big way in and the reels made so far. */
export default async function SimpleHome() {
  const user = await requireUser("/simple");
  const [profile, projects] = await Promise.all([simpleProfile(), listProjects(user.id)]);
  if (!profile) redirect("/simple/setup");
  const today = new Date().toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  });
  const reels = projects.filter((p) => p.status !== "draft");

  return (
    <div className="sm-wrap sm-wrap-wide">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="sm-h2 truncate" style={{ fontSize: "1.75rem" }}>
            {profile.name}
          </h1>
          <p className="sm-kicker mt-1">
            {today} ·{" "}
            {user.unlimited ? (
              <T en="unlimited reels" hi="अनलिमिटेड रील" />
            ) : (
              <>
                {user.credits} <T en={user.credits === 1 ? "credit" : "credits"} hi="क्रेडिट" />
              </>
            )}
          </p>
        </div>
        <Link href="/simple/setup" className="sm-logo-box" title="Edit your business">
          {profile.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- presigned storage URL
            <img src={profile.logoUrl} alt={`${profile.name} logo`} />
          ) : (
            <span className="sm-h2">{profile.name.slice(0, 1).toUpperCase()}</span>
          )}
        </Link>
      </div>

      <Link href="/simple/new" className="sm-hero-card">
        <span className="sm-plus" aria-hidden>
          <Plus className="size-5" />
        </span>
        <h2>
          <T en="Make a new reel" hi="नई रील बनाएँ" />
        </h2>
        <p>
          <T
            en="New stock or a new idea? Film it on your phone. We do the rest."
            hi="नया माल या नया आइडिया? फ़ोन पर रिकॉर्ड करें, बाकी हम करेंगे।"
          />
        </p>
        <u>
          <T en="Start" hi="शुरू करें" /> →
        </u>
      </Link>
      <ShootCard className="mt-4" />
      <Link href="/simple/topic" className="sm-alt-card mt-3">
        <span>
          <b>
            <T en="No video?" hi="वीडियो नहीं है?" />
          </b>{" "}
          <T
            en="Type a topic and a cartoon host explains it."
            hi="एक विषय लिखें, कार्टून होस्ट उसे समझाएगा।"
          />
        </span>
        <ChevronRight className="size-5 flex-none" aria-hidden />
      </Link>

      <h2 className="sm-h2 mt-10">
        <T en="My reels" hi="मेरी रील" />
      </h2>
      {reels.length === 0 ? (
        <p className="sm-sub">
          <T
            en="Your reels will appear here. Your first one is free."
            hi="आपकी रील यहाँ दिखेंगी। पहली रील मुफ़्त है।"
          />
        </p>
      ) : (
        <ul className="sm-reels">
          {reels.map((p) => {
            const status = p.job?.status ?? p.status;
            return (
              <li key={p.id}>
                <Link href={`/simple/p/${p.id}`} className="sm-reel">
                  <div className="sm-reel-thumb">
                    {p.thumbnailUrl && (
                      // eslint-disable-next-line @next/next/no-img-element -- presigned storage URL
                      <img src={p.thumbnailUrl} alt="" loading="lazy" />
                    )}
                    {ACTIVE_STATUSES.has(status) && (
                      <span className="sm-state">
                        <T en="Making…" hi="बन रही है…" />
                      </span>
                    )}
                    {status === "failed" && (
                      <span className="sm-state" style={{ background: "#fde8e1" }}>
                        <T en="Needs a retry" hi="फिर से कोशिश करें" />
                      </span>
                    )}
                    {p.durationSec ? (
                      <span className="sm-time">{fmtDuration(p.durationSec)}</span>
                    ) : null}
                  </div>
                  <p className="sm-reel-title mt-2">{p.title}</p>
                  <p className="sm-reel-meta">
                    {p.createdAt.toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      timeZone: "Asia/Kolkata",
                    })}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <p className="sm-sub mt-10">
        <T
          en="Need scripts, AI presenters or films from a link?"
          hi="स्क्रिप्ट, AI प्रेज़ेंटर या लिंक से फ़िल्म चाहिए?"
        />{" "}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- /mode sets a cookie: a full load, never prefetched */}
        <a href="/mode/studio" className="sm-link">
          <T en="Open Studio" hi="स्टूडियो खोलें" />
        </a>
      </p>
    </div>
  );
}
