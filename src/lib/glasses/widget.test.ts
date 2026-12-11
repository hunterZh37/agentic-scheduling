import { describe, it, expect } from "vitest";
import { buildWidgetText, clip, fitColumns, startTime, WIDGET_TEXT_MAX_BYTES, type Line } from "./widget";
import type { LensRow, LensToday } from "./today";

const row = (title: string, extra: Partial<LensRow> = {}): LensRow => ({
  key: title, kind: "event", tag: "Event", title, time: null, done: false, carriedOver: false, recurring: false, ...extra,
});

const today: LensToday = {
  date: "Thu Dec 10", now: "4:28 PM", timezone: "America/Los_Angeles", view: "sections", warnings: [],
  rows: [
    row("Write HRI SDC reviews (4) – due Dec 11 AoE", { kind: "todo", tag: "0 of 5", carriedOver: true }),
    row("Meeting with Lukas", { time: "11:00 – 11:30 AM", done: true }),
    row("ewfawef", { kind: "todo", tag: "Actionable", time: "3:42 – 3:48 PM" }),
  ],
  nowIndex: 3,
};

const lines = (s: string) => s.split("\n");

describe("widget text", () => {
  it("shows the start time only", () => {
    expect(startTime("11:00 – 11:30 AM")).toBe("11:00a");
    expect(startTime("11:30 AM – 12:15 PM")).toBe("11:30a");
    expect(startTime("3:42 – 3:48 PM")).toBe("3:42p");
    expect(startTime(null)).toBe("");
  });

  it("puts the date and the clock in the header, not in the list", () => {
    const t = buildWidgetText(today);
    expect(t.date).toBe("Thu Dec 10");
    expect(t.clock).toBe("4:28 PM");
    expect(t.cardTasks).not.toContain("Dec 10");
  });

  it("keeps times and tasks in step, line for line, with the now-line in both", () => {
    const t = buildWidgetText(today);
    expect(lines(t.cardTimes)).toEqual(["", "11:00a", "3:42p", "now"]);
    expect(lines(t.cardTasks)).toEqual(["Write HRI SDC revie...", "x Meeting with Lukas", "ewfawef", "- - - - - - - - - - -"]);
    expect(lines(t.expandedTimes)).toHaveLength(lines(t.expandedTasks).length);
  });

  it("cuts titles to one line so a long one cannot push the columns out of step", () => {
    const t = buildWidgetText(today);
    for (const task of lines(t.cardTasks)) expect(task.length).toBeLessThanOrEqual(22);
    expect(lines(t.expandedTasks)[0]).toBe("Write HRI SDC reviews (4) – due Dec 1...");
    expect(clip("short", 10)).toBe("short");
  });

  it("shows every Today item, finished and past ones included (#78)", () => {
    const t = buildWidgetText(today);
    expect(lines(t.cardTasks)).toHaveLength(today.rows.length + 1); // + now-line
  });

  it("still serves the one-column text plugin 0.2.0 binds", () => {
    const t = buildWidgetText(today);
    expect(t.title).toBe("Today Thu Dec 10");
    expect(lines(t.card)).toEqual([
      "Write HRI SDC revie...",
      "11:00a  x Meeting with Lukas",
      "3:42p  ewfawef",
      "now  - - - - - - - - - - -",
    ]);
  });

  it("says nothing is on for an empty day without a now-line", () => {
    const t = buildWidgetText({ ...today, rows: [], nowIndex: -1 });
    expect(t.cardTasks).toBe("Nothing on today.");
    expect(t.card).toBe("Nothing on today.");
  });

  it("caps at 8 lines and 512 bytes, ending with +N more, columns still in step", () => {
    const many: Line[] = Array.from({ length: 30 }, (_, i) => ({ time: "9:00a", task: `Item ${i}` }));
    const c = fitColumns(many);
    expect(lines(c.tasks)).toHaveLength(8);
    expect(lines(c.times)).toHaveLength(8);
    expect(lines(c.tasks).at(-1)).toBe("+23 more");
    const wide: Line[] = Array.from({ length: 8 }, () => ({ time: "9:00a", task: "é".repeat(60) }));
    const w = fitColumns(wide);
    expect(new TextEncoder().encode(w.tasks).length).toBeLessThanOrEqual(WIDGET_TEXT_MAX_BYTES);
    expect(lines(w.tasks)).toHaveLength(lines(w.times).length);
  });
});
