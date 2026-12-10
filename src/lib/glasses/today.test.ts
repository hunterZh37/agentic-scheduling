import { describe, it, expect } from "vitest";
import { DateTime } from "luxon";
import { buildLensToday, type TodaySources } from "./today";

const TZ = "America/Los_Angeles";
const day = DateTime.fromISO("2026-12-10T00:00", { zone: TZ });
const now = DateTime.fromISO("2026-12-10T14:26", { zone: TZ });
const iso = (hm: string) => DateTime.fromISO(`2026-12-10T${hm}`, { zone: TZ }).toUTC().toISO()!;

const todo = (id: string, title: string, extra: object = {}) => ({
  id, title, done: false, sortOrder: 0, startTime: null, endTime: null,
  location: null, videoLink: null, phone: null, ...extra,
});

const src: TodaySources = {
  events: [{ id: "e1", title: "Meeting with Lukas", start: iso("11:00"), end: iso("11:30"), allDay: false, accountEmail: "a@x.com" }],
  dayBookings: [],
  dayBirthdays: [],
  todos: [
    todo("t1", "Write HRI SDC reviews (4)", {
      rolledFromId: "t0",
      items: [1, 2, 3, 4, 5].map((n) => ({ id: `i${n}`, title: `r${n}`, done: false, sortOrder: n })),
    }),
    todo("t2", "Work on O1-A hackathon", { rolledFromId: "t9" }),
  ],
  blocks: [
    {
      id: "b1", title: "Lunch/Dinner", startTime: iso("14:30"), endTime: iso("15:20"),
      timezone: TZ, recurrenceRule: null, visible: true, done: false,
    },
  ],
  checked: [`event:e1:${iso("11:00")}:a@x.com`],
  warnings: [],
};

describe("buildLensToday", () => {
  it("Sections: untimed actionables first, then the day's events, now-line after the past ones", () => {
    const t = buildLensToday(src, day, now, TZ, "sections");
    expect(t.date).toBe("Thu Dec 10");
    expect(t.now).toBe("2:26 PM");
    expect(t.rows.map((r) => [r.title, r.tag, r.done, r.carriedOver])).toEqual([
      ["Write HRI SDC reviews (4)", "0 of 5", false, true],
      ["Work on O1-A hackathon", "Actionable", false, true],
      ["Meeting with Lukas", "Event", true, false],
    ]);
    expect(t.rows[0].time).toBeNull();
    expect(t.rows[2].time).toMatch(/^11:00\s*[–-]\s*11:30\s*AM$/);
    expect(t.nowIndex).toBe(3);
  });

  it("Timeline: reserved blocks join in clock order and the now-line sits above the next one", () => {
    const t = buildLensToday(src, day, now, TZ, "timeline");
    expect(t.rows.map((r) => r.title)).toEqual([
      "Write HRI SDC reviews (4)",
      "Work on O1-A hackathon",
      "Meeting with Lukas",
      "Lunch/Dinner",
    ]);
    expect(t.rows[3].tag).toBe("Reserved");
    expect(t.nowIndex).toBe(3);
  });

  it("hides the now-line on a day that is not today", () => {
    expect(buildLensToday(src, day.plus({ days: 1 }), now, TZ, "sections").nowIndex).toBe(-1);
  });
});
