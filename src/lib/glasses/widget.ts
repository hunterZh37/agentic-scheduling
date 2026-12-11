// Text for the glasses Dashboard widget (GET /api/agent/widget). The Even app
// renders widget text itself: one fixed 20 px font, 28 px lines, no bold or
// sizes, top-left aligned, at most 512 UTF-8 bytes per refreshed container.
// So hierarchy comes from layout, and the server hands back finished strings:
//
//   Thu Dec 10                 4:28 PM      <- header: date left, clock right
//   11:00a  x Meeting with Lukas            <- times in their own column, so
//   3:42p   ewfawef                            they line up; one line per
//   now     - - - - - - - - - - -                     title, so the columns never
//           Write HRI SDC reviews (4)...       drift apart
//
// The *Times and *Tasks strings are parallel: line i of one belongs to line i
// of the other. Titles are cut to one line, since a wrapped title would push
// the task column out of step with the time column.
import type { LensRow, LensToday } from "./today";

export const WIDGET_TEXT_MAX_BYTES = 512;
/// Body lines in each view: 224 px of 28 px lines.
const BODY_LINES = 8;
/// Characters that fit the task column at the 20 px font, about 10 px each:
/// Card 240 px, Expanded 440 px. A little under, so nothing clips mid-letter.
const CARD_TITLE_CHARS = 22;
const EXPANDED_TITLE_CHARS = 40;
/// Plain ASCII: a box-drawing bar is not in every font and renders as empty boxes.
const NOW_BAR = "- - - - - - - - - - -";

export interface WidgetColumns {
  times: string;
  tasks: string;
}

export interface WidgetText {
  /// "Thu Dec 10"
  date: string;
  /// "4:28 PM", the moment of this refresh.
  clock: string;
  cardTimes: string;
  cardTasks: string;
  expandedTimes: string;
  expandedTasks: string;
  // Plugin 0.2.0's single-column layout binds these three (strings). Kept
  // until every installed copy is on 0.3.0 or later.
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

export function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 3).trimEnd()}...`;
}

/// The task cell: finished items are prefixed "x ", like a ticked box.
export function taskCell(r: LensRow, max: number): string {
  return clip(r.done ? `x ${r.title}` : r.title, max);
}

export interface Line {
  time: string;
  task: string;
}

/// The day as aligned lines, the now-line where the dashboard draws its red line.
export function dayLines(t: LensToday, titleChars: number): Line[] {
  const lines: Line[] = t.rows.map((r) => ({ time: startTime(r.time), task: taskCell(r, titleChars) }));
  if (t.nowIndex >= 0) lines.splice(t.nowIndex, 0, { time: "now", task: NOW_BAR });
  return lines;
}

/// Keep `max` lines and both columns under the byte cap; the last kept line
/// becomes "+N more" when anything was left out.
export function fitColumns(lines: Line[], max = BODY_LINES, maxBytes = WIDGET_TEXT_MAX_BYTES): WidgetColumns {
  if (lines.length === 0) return { times: "", tasks: "Nothing on today." };
  const join = (ls: Line[], k: keyof Line) => ls.map((l) => l[k]).join("\n");
  let kept = lines.slice(0, max);
  const over = (ls: Line[]) => bytes(join(ls, "task")) > maxBytes || bytes(join(ls, "time")) > maxBytes;
  if (lines.length > max || over(kept)) {
    kept = kept.slice(0, max - 1);
    while (kept.length && over([...kept, { time: "", task: "+99 more" }])) kept = kept.slice(0, -1);
    kept = [...kept, { time: "", task: `+${lines.length - kept.length} more` }];
  }
  return { times: join(kept, "time"), tasks: join(kept, "task") };
}

/// One column, time before the title, for the 0.2.0 layout.
function singleColumn(c: WidgetColumns): string {
  const times = c.times.split("\n");
  return c.tasks
    .split("\n")
    .map((task, i) => [times[i], task].filter(Boolean).join("  "))
    .join("\n");
}

export function buildWidgetText(t: LensToday): WidgetText {
  const card = fitColumns(dayLines(t, CARD_TITLE_CHARS));
  const expanded = fitColumns(dayLines(t, EXPANDED_TITLE_CHARS));
  return {
    date: t.date,
    clock: t.now,
    cardTimes: card.times,
    cardTasks: card.tasks,
    expandedTimes: expanded.times,
    expandedTasks: expanded.tasks,
    title: `Today ${t.date}`,
    card: singleColumn(card),
    expanded: singleColumn(expanded),
  };
}
