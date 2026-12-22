import Link from "next/link";
import { brand } from "@/config/brand";
import { requireUser } from "@/lib/auth";
import { LangProvider, LangToggle, T } from "@/components/simple/lang";
import { Mark } from "@/components/simple/mark";
import "@/components/simple/simple.css";

/**
 * Simple mode: the three-step maker for shops, small brands and creators. Its own paper look;
 * Studio (the full dashboard) is one link away and remembered once chosen.
 */
export default async function SimpleLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser("/simple");
  return (
    <div data-simple data-theme="light" lang="en">
      <LangProvider>
        <header className="sm-top">
          <div className="sm-top-in">
            <Link href="/simple" className="sm-brand">
              <Mark size={30} />
              {brand.name}
            </Link>
            <div className="sm-top-right">
              <LangToggle />
              <Link href="/dashboard/credits" className="sm-link" title="Buy credits">
                {user.unlimited ? "∞" : user.credits}{" "}
                <T en={user.credits === 1 ? "credit" : "credits"} hi="क्रेडिट" />
              </Link>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- /mode sets a cookie: a full load, never prefetched */}
              <a href="/mode/studio" className="sm-link">
                <T en="Studio" hi="स्टूडियो" />
              </a>
            </div>
          </div>
        </header>
        <main id="main">{children}</main>
      </LangProvider>
    </div>
  );
}
