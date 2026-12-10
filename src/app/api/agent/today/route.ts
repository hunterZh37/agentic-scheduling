import { NextRequest, NextResponse } from "next/server";
import { DateTime } from "luxon";
import { optionalEnv } from "@/lib/env";
import { OWNER_TIMEZONE } from "@/lib/clientConfig";
import { tokenMatches, GLASSES_CORS } from "@/lib/agent/glassesAsk";
import { buildLensToday, loadTodaySources, type TodaySources } from "@/lib/glasses/today";

export const runtime = "nodejs";
export const maxDuration = 30;

// The dashboard's Schedule "Today" list for the owner's glasses, always on.
//
//   GET /api/agent/today?view=timeline|sections
//   Authorization: Bearer <GLASSES_TOKEN>
//   -> 200 { date, now, timezone, view, rows: [{ key, kind, tag, title, time, done, carriedOver, recurring }], nowIndex, warnings }
//
// Read-only and no model call. Same token as /api/agent/ask. The sources are
// cached for CACHE_MS per server instance, so a plugin polling every minute
// reads the database and calendars at most once every two minutes (database
// compute is the scarce resource; see the Neon compute-limit outage). The
// now-line and done marks from the cache are re-laid out on every request.

const CACHE_MS = 2 * 60 * 1000;
let cache: { at: number; day: string; src: TodaySources } | null = null;

export function OPTIONS(): NextResponse {
  return new NextResponse(null, { status: 204, headers: GLASSES_CORS });
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const expected = optionalEnv("GLASSES_TOKEN");
  if (!expected) return NextResponse.json({ error: "glasses_not_configured" }, { status: 503, headers: GLASSES_CORS });
  if (!tokenMatches(expected, req.headers.get("authorization"))) {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    console.warn(JSON.stringify({ event: "glasses_today_rejected", ip }));
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: GLASSES_CORS });
  }

  const view = new URL(req.url).searchParams.get("view") === "sections" ? "sections" : "timeline";
  const now = DateTime.now().setZone(OWNER_TIMEZONE);
  const day = now.startOf("day");
  const dayKey = day.toISODate()!;
  if (!cache || cache.day !== dayKey || now.toMillis() - cache.at > CACHE_MS) {
    cache = { at: now.toMillis(), day: dayKey, src: await loadTodaySources(day) };
  }
  return NextResponse.json(buildLensToday(cache.src, day, now, OWNER_TIMEZONE, view), {
    headers: { ...GLASSES_CORS, "cache-control": "no-store" },
  });
}
