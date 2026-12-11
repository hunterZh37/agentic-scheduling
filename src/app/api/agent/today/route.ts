import { NextRequest, NextResponse } from "next/server";
import { DateTime } from "luxon";
import { optionalEnv } from "@/lib/env";
import { OWNER_TIMEZONE } from "@/lib/clientConfig";
import { tokenMatches, widgetKey, GLASSES_CORS } from "@/lib/agent/glassesAsk";
import { buildLensToday, loadTodaySources, type TodaySources } from "@/lib/glasses/today";

export const runtime = "nodejs";
export const maxDuration = 30;

// The dashboard's Schedule "Today" list for the owner's glasses, always on.
//
//   GET /api/agent/today?view=timeline|sections[&fresh=1]
//   Authorization: Bearer <GLASSES_TOKEN>
//   -> 200 { date, now, timezone, view, rows: [{ key, kind, tag, title, time, done, carriedOver, recurring }], nowIndex, warnings }
//
// Read-only and no model call. Same token as /api/agent/ask. The sources are
// cached for CACHE_MS per server instance, and `fresh=1` skips the cache (the
// plugin sends it right after Alex changes something). The plugin polls only
// while the Even app is open on an unlocked phone, so this costs database
// compute only while the glasses are in use (see the Neon compute-limit
// outage). The now-line is re-laid out on every request.
//
// CACHE_MS was 2 minutes: with a 60 s poll a new event took up to 3 minutes
// to reach the lens (REGRESSIONS #77).

const CACHE_MS = 15 * 1000;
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
  const fresh = new URL(req.url).searchParams.get("fresh") === "1";
  if (fresh || !cache || cache.day !== dayKey || now.toMillis() - cache.at > CACHE_MS) {
    cache = { at: now.toMillis(), day: dayKey, src: await loadTodaySources(day) };
  }
  // widgetKey: the read-only key the Dashboard widget sends in its URL. Handed
  // to the plugin here (this route needs the full token), which stores it where
  // the widget's config reads it.
  return NextResponse.json({ ...buildLensToday(cache.src, day, now, OWNER_TIMEZONE, view), widgetKey: widgetKey(expected) }, {
    headers: { ...GLASSES_CORS, "cache-control": "no-store" },
  });
}
