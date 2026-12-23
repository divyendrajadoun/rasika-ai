import { Sparkles } from "lucide-react";
import Link from "next/link";
import { MobileTabs } from "@/components/dashboard/mobile-tabs";
import { Wordmark } from "@/components/brand/wordmark";
import { ThemeToggle } from "@/components/theme-toggle";
import { signOut } from "@/app/login/actions";
import { LiquidGlass } from "@/components/motion/liquid-glass";
import { requireUser } from "@/lib/auth";
import { adminEmails } from "@/lib/notify";

/**
 * The app shell: one ground everywhere and a floating bar of liquid glass at the top (the "no
 * sidebar" archetype: the product has two destinations). The reels scroll under the glass. The bar
 * names the product, the two destinations, the account's credits and plan, and the one way out.
 */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const isAdmin = adminEmails().includes(user.email.toLowerCase());
  return (
    <div data-app className="min-h-dvh">
      <header className="wrap sticky top-3 z-[60] pt-3">
        <div data-glass="bar" className="flex h-[52px] items-center justify-between gap-4 px-5">
          <div className="flex items-center gap-8">
            <Wordmark href="/dashboard" />
            <nav className="hidden items-center gap-6 text-[14px] sm:flex" aria-label="Dashboard">
              <Link href="/dashboard" className="link">
                Projects
              </Link>
              <Link href="/dashboard/new" className="link">
                New edit
              </Link>
              <Link href="/dashboard/credits" className="link">
                Credits
              </Link>
              <Link href="/help" className="link">
                Help
              </Link>
              {isAdmin && (
                <Link href="/admin" className="link">
                  Admin
                </Link>
              )}
            </nav>
          </div>
          <div className="flex items-center gap-5 text-[14px]">
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- /mode sets a cookie: a full load, never prefetched */}
            <a
              href="/mode/simple"
              title="The three-step maker"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[var(--gold)] px-3 text-[13px] font-semibold text-[var(--ink)] transition-opacity hover:opacity-90"
            >
              <Sparkles className="size-3.5" aria-hidden />
              <span className="sm:hidden">Simple</span>
              <span className="hidden sm:inline">Simple mode</span>
            </a>
            <Link
              href="/dashboard/credits"
              className="link hidden opacity-80 sm:inline"
              title="Credits left: buy more"
            >
              {user.unlimited ? (
                <span className="font-medium opacity-100">Unlimited reels</span>
              ) : (
                <>
                  <span className="font-medium tabular-nums opacity-100">{user.credits}</span>{" "}
                  credit
                  {user.credits === 1 ? "" : "s"}
                </>
              )}
            </Link>
            <span className="hidden max-w-[200px] truncate opacity-80 lg:inline">{user.email}</span>
            <ThemeToggle className="text-[14px]" />
            <form action={signOut}>
              <button type="submit" className="link h-11 font-medium">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main id="main" className="wrap py-8 pb-28 sm:py-10">
        {children}
      </main>
      <MobileTabs />
      <LiquidGlass />
    </div>
  );
}
