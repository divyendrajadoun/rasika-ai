import { NextResponse } from "next/server";
import { MODE_COOKIE } from "@/config/simple";

/**
 * Switch between Simple and Studio. The choice is remembered for a year, so "Make a new reel"
 * and the dashboard open the mode used last. `?next=` picks the page to land on (same site only).
 */
export async function GET(req: Request, { params }: { params: Promise<{ mode: string }> }) {
  const { mode } = await params;
  const url = new URL(req.url);
  if (mode !== "simple" && mode !== "studio") return NextResponse.redirect(new URL("/", url));
  const next = url.searchParams.get("next") ?? "";
  const safe = next.startsWith("/") && !next.startsWith("//") ? next : null;
  const res = NextResponse.redirect(
    new URL(safe ?? (mode === "simple" ? "/simple" : "/dashboard"), url),
  );
  res.cookies.set(MODE_COOKIE, mode, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });
  return res;
}
