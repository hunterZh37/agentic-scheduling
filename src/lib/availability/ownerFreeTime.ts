import { DateTime } from "luxon";
import { prisma } from "@/lib/db";
import { fanOutBusy } from "@/lib/calendar/aggregate";
import { OWNER_TIMEZONE } from "@/lib/clientConfig";
import { actionableBusy } from "./actionableBusy";
import { expandBlocks } from "./recurrence";
import { subtractFromInterval, type Interval } from "./interval";

/// Free time for the OWNER's own plans, not for visitors. The booking page's
/// rules (bookable hours, notice, horizon, buffers) protect the owner from
/// visitors; they are the wrong filter for "when can I fit this in?". This uses
/// the owner's real busy time: every conflict-checked calendar, reserved blocks
/// (sleep, meals, gym) and timed actionables, inside waking hours.
///
/// Owner, 2026-11-30: "when I don't specify a time for an actionable or event,
/// Alex should prompt me with a time I am free and ask me whether I approve".

export interface FreeSlotOptions {
  busy: Interval[];
  windowStart: Date;
  windowEnd: Date;
  now: Date;
  durationMinutes: number;
  /// Waking hours in the owner's timezone: no slot starts before dayStartHour
  /// or ends after dayEndHour.
  dayStartHour: number;
  dayEndHour: number;
  timezone: string;
  limit: number;
}

const STEP_MINUTES = 15;

/// Up to `limit` slots, earliest first, at most one per free gap so the owner
/// sees real alternatives instead of 9:00, 9:15, 9:30. Starts are on a
/// 15-minute grid and never in the past. Pure: no I/O.
export function ownerFreeSlots(o: FreeSlotOptions): Interval[] {
  const durMs = o.durationMinutes * 60_000;
  const slots: Interval[] = [];
  const earliest = DateTime.fromJSDate(new Date(Math.max(o.windowStart.getTime(), o.now.getTime()))).setZone(
    o.timezone
  );
  const last = DateTime.fromJSDate(o.windowEnd).setZone(o.timezone);
  for (let day = earliest.startOf("day"); day <= last && slots.length < o.limit; day = day.plus({ days: 1 })) {
    const open = {
      start: DateTime.max(day.set({ hour: o.dayStartHour }), earliest).toJSDate(),
      end: DateTime.min(day.set({ hour: o.dayEndHour }), last).toJSDate(),
    };
    for (const gap of subtractFromInterval(open, o.busy)) {
      const start = roundUp(gap.start, o.timezone);
      const end = new Date(start.getTime() + durMs);
      if (end.getTime() <= gap.end.getTime()) {
        slots.push({ start, end });
        if (slots.length >= o.limit) break;
      }
    }
  }
  return slots;
}

function roundUp(d: Date, tz: string): Date {
  const t = DateTime.fromJSDate(d).setZone(tz).set({ second: 0, millisecond: 0 });
  const extra = (STEP_MINUTES - (t.minute % STEP_MINUTES)) % STEP_MINUTES;
  const rounded = t.plus({ minutes: extra });
  // A start with seconds already past the grid line moves to the next line.
  return rounded.toJSDate().getTime() < d.getTime() ? rounded.plus({ minutes: STEP_MINUTES }).toJSDate() : rounded.toJSDate();
}

export interface OwnerFreeTimeResult {
  slots: Interval[];
  /// Calendars that could not be checked: a slot may collide with them.
  unchecked: Array<{ email: string; message: string }>;
}

export async function findOwnerFreeTime(args: {
  windowStart: Date;
  windowEnd: Date;
  durationMinutes: number;
  dayStartHour?: number;
  dayEndHour?: number;
  limit?: number;
  now?: Date;
}): Promise<OwnerFreeTimeResult> {
  const now = args.now ?? new Date();
  const [{ busy, errors }, blockRows, todoBusy] = await Promise.all([
    fanOutBusy(args.windowStart, args.windowEnd),
    prisma.personalBlock.findMany({ where: { coHostId: null } }),
    actionableBusy(args.windowStart, args.windowEnd, now),
  ]);
  const blockBusy = expandBlocks(
    blockRows.map((b) => ({
      startTime: b.startTime,
      endTime: b.endTime,
      timezone: b.timezone,
      recurrenceRule: b.recurrenceRule,
    })),
    args.windowStart,
    args.windowEnd
  );
  const slots = ownerFreeSlots({
    busy: [...busy, ...blockBusy, ...todoBusy],
    windowStart: args.windowStart,
    windowEnd: args.windowEnd,
    now,
    durationMinutes: args.durationMinutes,
    dayStartHour: args.dayStartHour ?? 8,
    dayEndHour: args.dayEndHour ?? 21,
    timezone: OWNER_TIMEZONE,
    limit: args.limit ?? 3,
  });
  return { slots, unchecked: errors };
}
