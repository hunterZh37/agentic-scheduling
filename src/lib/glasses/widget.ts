// Text for the glasses Dashboard widget (GET /api/agent/widget). The Even app
// renders widget text itself: fixed 20 px font, 28 px lines, wrapping and
// clipping, at most 512 UTF-8 bytes per refreshed container. So the server
// hands back finished strings, already cut to fit.
import type { LensRow, LensToday } from "./today";

export const WIDGET_TEXT_MAX_BYTES = 512;
/// Body lines that fit each view: Card body is 224 px (8 lines of 28), and so
/// is Expanded; Card is narrower (352 vs 576 px), so its lines are shorter.
const CARD_LINES = 8;
const EXPANDED_LINES = 8;

export interface WidgetText {
  title: string;
  card: string;
  expanded: string;
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/// "11:00 – 11:30 AM" -> "11:00a", the start only: the widget is narrow.
export function startTime(time: string | null): string {
  if (!time) return "";
  if (time === "All day") return "all day";
  const m = time.match(/^(\d{1,2}(?::\d{2})?)\s*(AM|PM)?/i);
  if (!m) return time;
  const ampm = (m[2] ?? time.match(/(AM|PM)\s*$/i)?.[1] ?? "").toLowerCase().charAt(0);
  return `${m[1]}${ampm}`;
}

export function widgetLine(r: LensRow): string {
  const mark = r.done ? "x" : "-";
  const t = startTime(r.time);
  return t ? `${mark} ${t} ${r.title}` : `${mark} ${r.title}`;
}

/// Join lines up to `maxLines` and the byte cap, ending with "+N more" when
/// anything was left out.
export function fitLines(lines: string[], maxLines: number, maxBytes = WIDGET_TEXT_MAX_BYTES): string {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const rest = lines.length - i;
    const room = out.length < maxLines - (rest > 1 ? 1 : 0);
    const next = [...out, lines[i]].join("\n");
    const tail = rest > 1 ? `\n+${rest - 1} more` : "";
    if (!room || bytes(next + tail) > maxBytes) {
      out.push(`+${rest} more`);
      break;
    }
    out.push(lines[i]);
  }
  return out.join("\n") || "Nothing on today.";
}

/// Card and Expanded: every item today, the same rows as the dashboard's Today
/// list (done ones marked x), with the now-line where the dashboard draws its
/// red current-time line. An earlier "only what is still ahead" Card hid
/// finished and past items, so it looked like items were missing (#78). The
/// time is the moment of the last refresh, up to the widget's 2-minute interval.
export function buildWidgetText(t: LensToday): WidgetText {
  const rows = t.rows.map(widgetLine);
  if (t.nowIndex >= 0) rows.splice(t.nowIndex, 0, `-- now ${t.now} --`);
  return {
    title: `Today ${t.date}`,
    card: fitLines(rows, CARD_LINES),
    expanded: fitLines(rows, EXPANDED_LINES),
  };
}
