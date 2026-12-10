// The dashboard's Schedule "Today" list, shaped for the owner's glasses
// (GET /api/agent/today). Same sources and the same list builder as the
// dashboard panel (components/blocks/agenda.ts), so the lens and the dashboard
// show the same rows, in the same order, with the same done marks.
import { DateTime } from "luxon";
import { prisma } from "@/lib/db";
import { getScheduleView } from "@/lib/schedule/service";
import { withItems, withProgress, progress, progressLabel } from "@/lib/todos/items";
import { formatRange } from "@/lib/timeFormat";
import { buildAgendaItems, type AgendaView } from "@/components/blocks/agenda";
import type { AgendaItem } from "@/components/blocks/detailItem";
import type { BlockRow, DayBirthdayRow, DayBookingRow, EventRow, TodoRow } from "@/components/blocks/BlocksPane";

/// Everything the Today list is built from, in the dashboard's JSON shapes.
export interface TodaySources {
  events: EventRow[];
  dayBookings: DayBookingRow[];
  dayBirthdays: DayBirthdayRow[];
  todos: TodoRow[];
  blocks: BlockRow[];
  checked: string[];
  /// Calendars that could not be read: the list may be missing their events.
  warnings: string[];
}

export interface LensRow {
  key: string;
  kind: AgendaItem["kind"];
  /// The panel's tag: "Event", "Reserved", "Actionable", "0 of 5", "Booking", "Birthday".
  tag: string;
  title: string;
  /// "11:00 – 11:30 AM", "All day", or null for an untimed actionable.
  time: string | null;
  done: boolean;
  carriedOver: boolean;
  recurring: boolean;
}

export interface LensToday {
  /// "Thu Dec 10"
  date: string;
  /// "2:26 PM", the moment this was built.
  now: string;
  timezone: string;
  view: AgendaView;
  rows: LensRow[];
  /// Where the red now-line sits: before rows[nowIndex] (rows.length = after all).
  nowIndex: number;
  warnings: string[];
}

/// Load today's sources the way the dashboard does, server-side.
export async function loadTodaySources(day: DateTime): Promise<TodaySources> {
  const start = day.startOf("day");
  const end = day.endOf("day");
  const [view, todos, blocks, checkoffs] = await Promise.all([
    getScheduleView(start.toUTC().toJSDate(), end.toUTC().toJSDate()),
    prisma.todo.findMany({ where: { date: start.toUTC().toJSDate() }, orderBy: { sortOrder: "asc" }, include: withItems }),
    prisma.personalBlock.findMany({ orderBy: { startTime: "asc" } }),
    prisma.checkoff.findMany({ select: { key: true } }),
  ]);
  // Round-trip through JSON so every Date becomes the ISO string the panel's
  // row types (and buildAgendaItems' sort) expect, exactly as over the API.
  const json = <T>(v: unknown): T => JSON.parse(JSON.stringify(v)) as T;
  return {
    events: json<EventRow[]>(view.events),
    dayBookings: json<DayBookingRow[]>(view.bookings),
    dayBirthdays: json<DayBirthdayRow[]>(
      view.birthdays.map((b) => ({ id: b.id, name: b.name, date: b.date, age: b.age }))
    ),
    todos: json<TodoRow[]>(todos.map(withProgress)),
    blocks: json<BlockRow[]>(blocks),
    checked: checkoffs.map((c) => c.key),
    warnings: view.warnings.map((w) => w.email),
  };
}

const tagFor = (item: AgendaItem): string =>
  item.kind === "event"
    ? "Event"
    : item.kind === "block"
      ? "Reserved"
      : item.kind === "todo"
        ? (progressLabel(progress(item.items ?? [])) ?? "Actionable")
        : item.kind === "birthday"
          ? "Birthday"
          : "Booking";

/// Build the lens view. Pure: the day, the moment and the timezone are inputs.
export function buildLensToday(src: TodaySources, day: DateTime, now: DateTime, tz: string, view: AgendaView): LensToday {
  const checked = new Set(src.checked);
  const untimed = src.todos.filter((t) => !t.startTime);
  const timed = src.todos.filter((t) => t.startTime && t.endTime);
  const agenda = buildAgendaItems({
    events: src.events,
    dayBookings: src.dayBookings,
    timedTodos: timed,
    dayBirthdays: src.dayBirthdays,
    blocks: src.blocks,
    day: day.startOf("day"),
    view,
  });

  // Untimed actionables sit atop the list, as on the dashboard.
  const rows: LensRow[] = [
    ...untimed.map((t) => ({
      key: `todo:${t.id}`,
      kind: "todo" as const,
      tag: progressLabel(progress(t.items ?? [])) ?? "Actionable",
      title: t.title,
      time: null,
      done: t.done,
      carriedOver: !!t.rolledFromId,
      recurring: !!t.recurringTodoId,
    })),
    ...agenda.map((item) => ({
      key: item.key,
      kind: item.kind,
      tag: tagFor(item),
      title: item.title,
      time: item.allDay ? "All day" : formatRange(new Date(item.start), new Date(item.end), tz),
      // Same rule as the panel: an actionable carries its own done flag, every
      // other row is crossed off through the check-off store by its key.
      done: item.kind === "todo" ? !!item.done : checked.has(item.key),
      carriedOver: !!item.carriedOver,
      recurring: !!item.recurring,
    })),
  ];

  // The panel's now-line rule: before the first all-day item or the first
  // item that has not ended yet. Only on today.
  let nowIndex = -1;
  if (day.hasSame(now, "day")) {
    const i = agenda.findIndex((it) => it.allDay || new Date(it.end).getTime() > now.toMillis());
    nowIndex = untimed.length + (i === -1 ? agenda.length : i);
  }

  return {
    date: day.toFormat("ccc LLL d"),
    now: now.toFormat("h:mm a"),
    timezone: tz,
    view,
    rows,
    nowIndex,
    warnings: src.warnings,
  };
}
