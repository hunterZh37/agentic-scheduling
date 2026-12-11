import { NextRequest, NextResponse } from "next/server";
import { DateTime } from "luxon";
import { optionalEnv } from "@/lib/env";
import { OWNER_TIMEZONE } from "@/lib/clientConfig";
import { widgetKeyMatches } from "@/lib/agent/glassesAsk";
import { buildLensToday, loadTodaySources, type TodaySources } from "@/lib/glasses/today";
import { buildWidgetText } from "@/lib/glasses/widget";

export const runtime = "nodejs";
export const maxDuration = 30;

// The glasses Dashboard widget: today's list as finished text.
//
//   GET /api/agent/widget?k=<widget key>
//   -> 200 { title, card, expanded }
//
// The Even app polls this itself (at most once a minute) and cannot send an
// Authorization header, so the credential is the `k` query value: a key
// DERIVED from GLASSES_TOKEN (lib/agent/glassesAsk widgetKey) that only this
// read-only route accepts. Logs may record it; a leak shows today's list and
// nothing else, and rotating GLASSES_TOKEN revokes it. Sections view: no
// reserved blocks, the same as the lens.

const CACHE_MS = 15 * 1000;
let cache: { at: number; day: string; src: TodaySources } | null = null;

export async function GET(req: NextRequest): Promise<NextResponse> {
  const token = optionalEnv("GLASSES_TOKEN");
  if (!token) return NextResponse.json({ error: "glasses_not_configured" }, { status: 503 });
  if (!widgetKeyMatches(token, new URL(req.url).searchParams.get("k"))) {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    console.warn(JSON.stringify({ event: "glasses_widget_rejected", ip }));
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const now = DateTime.now().setZone(OWNER_TIMEZONE);
  const day = now.startOf("day");
  const dayKey = day.toISODate()!;
  if (!cache || cache.day !== dayKey || now.toMillis() - cache.at > CACHE_MS) {
    cache = { at: now.toMillis(), day: dayKey, src: await loadTodaySources(day) };
  }
  const text = buildWidgetText(buildLensToday(cache.src, day, now, OWNER_TIMEZONE, "sections"));
  return NextResponse.json(text, { headers: { "cache-control": "no-store" } });
}
