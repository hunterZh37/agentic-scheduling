import { describe, it, expect } from "vitest";
import { DateTime } from "luxon";
import { ownerFreeSlots, type FreeSlotOptions } from "./ownerFreeTime";

// Owner, 2026-11-30: "when I don't specify a time for an actionable or event,
// Alex should prompt me with a time I am free and ask me whether I approve".
// These pin what "a time I am free" means: real busy time, waking hours, not
// in the past, and distinct options.

const TZ = "America/Los_Angeles";
const pt = (s: string) => DateTime.fromISO(s, { zone: TZ }).toJSDate();
const label = (d: Date) => DateTime.fromJSDate(d).setZone(TZ).toFormat("ccc HH:mm");

const base = (o: Partial<FreeSlotOptions>): FreeSlotOptions => ({
  busy: [],
  windowStart: pt("2026-12-01T00:00"),
  windowEnd: pt("2026-12-03T00:00"),
  now: pt("2026-11-30T12:00"),
  durationMinutes: 30,
  dayStartHour: 8,
  dayEndHour: 21,
  timezone: TZ,
  limit: 3,
  ...o,
});

describe("ownerFreeSlots", () => {
  it("starts at the beginning of waking hours on a free day, one option per gap", () => {
    const slots = ownerFreeSlots(
      base({ busy: [{ start: pt("2026-12-01T09:00"), end: pt("2026-12-01T12:00") }] })
    );
    expect(slots.map((s) => label(s.start))).toEqual(["Tue 08:00", "Tue 12:00", "Wed 08:00"]);
    expect(slots[0].end.getTime() - slots[0].start.getTime()).toBe(30 * 60_000);
  });

  it("skips a gap too short for the duration", () => {
    const slots = ownerFreeSlots(
      base({
        durationMinutes: 60,
        busy: [
          { start: pt("2026-12-01T08:00"), end: pt("2026-12-01T10:00") },
          { start: pt("2026-12-01T10:30"), end: pt("2026-12-01T20:30") },
        ],
        limit: 1,
      })
    );
    // 10:00-10:30 and 20:30-21:00 are too short for an hour.
    expect(slots.map((s) => label(s.start))).toEqual(["Wed 08:00"]);
  });

  it("never offers a time in the past, and rounds up to the next quarter hour", () => {
    const slots = ownerFreeSlots(
      base({ windowStart: pt("2026-11-30T00:00"), now: pt("2026-11-30T14:07"), limit: 1 })
    );
    expect(slots.map((s) => label(s.start))).toEqual(["Mon 14:15"]);
  });

  it("does not offer a slot that runs past the end of waking hours", () => {
    const slots = ownerFreeSlots(
      base({ windowStart: pt("2026-11-30T00:00"), now: pt("2026-11-30T20:45"), limit: 1 })
    );
    expect(slots.map((s) => label(s.start))).toEqual(["Tue 08:00"]);
  });

  it("respects the search window's end", () => {
    const slots = ownerFreeSlots(
      base({ windowStart: pt("2026-12-01T00:00"), windowEnd: pt("2026-12-01T08:20"), limit: 3 })
    );
    expect(slots).toEqual([]);
  });

  it("returns nothing when the whole window is busy", () => {
    const slots = ownerFreeSlots(
      base({ busy: [{ start: pt("2026-11-30T00:00"), end: pt("2026-12-04T00:00") }] })
    );
    expect(slots).toEqual([]);
  });
});
