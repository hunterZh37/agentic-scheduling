// The Schedule panel's day list: everything happening on one day (calendar
// events, bookings, timed actionables, birthdays, and in Timeline view the
// reserved-block occurrences) in the order the panel shows it.
//
// Shared by the dashboard (BlocksPane) and the glasses feed (/api/agent/today)
// so the lens can never show a different day than the dashboard does.
import type { DateTime } from "luxon";
import { accountVar } from "@/lib/design/accounts";
import { dayBlockItems, mergeTimeline } from "./timeline";
import type { AgendaItem } from "./detailItem";
import type { BlockRow, DayBirthdayRow, DayBookingRow, EventRow, TodoRow } from "./BlocksPane";

export type AgendaView = "sections" | "timeline";

export interface AgendaInput {
  events: EventRow[];
  dayBookings: DayBookingRow[];
  /// Timed actionables only (startTime and endTime set).
  timedTodos: TodoRow[];
  dayBirthdays: DayBirthdayRow[];
  blocks: BlockRow[];
  /// The day, start of day in the owner's timezone.
  day: DateTime;
  view: AgendaView;
}

export function buildAgendaItems({ events, dayBookings, timedTodos, dayBirthdays, blocks, day, view }: AgendaInput): AgendaItem[] {
  const items: AgendaItem[] = [
    ...events.map((ev) => ({
      // Include start AND account: some providers return the same id for
      // multiple occurrences on a day, and one meeting present on two
      // connected calendars comes back twice with the same id and start.
      // Either collision makes React drop or duplicate a row (check one →
      // both).
      key: `event:${ev.id}:${ev.start}:${ev.accountEmail}`,
      kind: "event" as const,
      title: ev.title,
      start: ev.start,
      end: ev.end,
      allDay: ev.allDay,
      colorVar: accountVar(ev.accountEmail),
      eventId: ev.id,
      accountEmail: ev.accountEmail,
      location: ev.location,
      description: ev.description,
      videoLink: ev.videoLink,
      organizer: ev.organizer,
      attendees: ev.attendees,
      reminders: ev.reminders,
      htmlLink: ev.htmlLink,
    })),
    // Reserved blocks are deliberately NOT merged in here. They live in the
    // "Reserved time" section below, which lists the block itself rather than
    // its per-day occurrences. Listing both meant standing commitments (sleep,
    // gym, a multi-day hold) repeated down the day alongside the things that
    // are actually happening, and a long block could fill the agenda outright.
    ...dayBookings
      .filter((b) => b.status === "confirmed")
      .map((b) => ({
        key: `booking:${b.id}`,
        kind: "booking" as const,
        title: b.title,
        start: b.start,
        end: b.end,
        allDay: false,
        colorVar: "--state-booking",
        attendeeName: b.attendeeName,
        attendeeEmail: b.attendeeEmail,
        bookingId: b.id,
      })),
    ...timedTodos.map((t) => ({
      key: `todo:${t.id}`,
      kind: "todo" as const,
      title: t.title,
      start: t.startTime!,
      end: t.endTime!,
      allDay: false,
      colorVar: "--accent",
      todoId: t.id,
      done: t.done,
      carriedOver: !!t.rolledFromId,
      recurring: !!t.recurringTodoId,
      items: t.items,
      notes: t.notes,
      location: t.location ?? undefined,
      videoLink: t.videoLink ?? undefined,
      phone: t.phone ?? undefined,
    })),
    ...dayBirthdays.map((b) => ({
      key: `birthday:${b.id}`,
      kind: "birthday" as const,
      title: `${b.name}'s birthday${b.age != null ? ` (turns ${b.age})` : ""}`,
      start: b.date,
      end: b.date,
      allDay: true,
      colorVar: "--state-birthday",
    })),
  ];
  const sorted = items.sort(
    (a, b) => Number(a.allDay) - Number(b.allDay) || a.start.localeCompare(b.start)
  );
  // Timeline: the day's block occurrences join the list in clock order, so
  // the day reads "Sleep, Breakfast, the meeting, Gym" (owner, 2026-10-02).
  return view === "timeline" ? mergeTimeline(sorted, dayBlockItems(blocks, day)) : sorted;
}
