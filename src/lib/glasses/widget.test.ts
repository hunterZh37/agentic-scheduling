import { describe, it, expect } from "vitest";
import { buildWidgetText, fitLines, startTime, widgetLine, WIDGET_TEXT_MAX_BYTES } from "./widget";
import type { LensRow, LensToday } from "./today";

const row = (title: string, extra: Partial<LensRow> = {}): LensRow => ({
  key: title, kind: "event", tag: "Event", title, time: null, done: false, carriedOver: false, recurring: false, ...extra,
});

const today: LensToday = {
  date: "Thu Dec 10", now: "3:43 PM", timezone: "America/Los_Angeles", view: "sections", warnings: [],
  rows: [
    row("Write HRI SDC reviews (4)", { kind: "todo", tag: "0 of 5", carriedOver: true }),
    row("Meeting with Lukas", { time: "11:00 – 11:30 AM", done: true }),
    row("ewfawef", { kind: "todo", tag: "Actionable", time: "3:42 – 3:48 PM" }),
  ],
  nowIndex: 2,
};

describe("widget text", () => {
  it("shows the start time only", () => {
    expect(startTime("11:00 – 11:30 AM")).toBe("11:00a");
    expect(startTime("11:30 AM – 12:15 PM")).toBe("11:30a");
    expect(startTime("3:42 – 3:48 PM")).toBe("3:42p");
    expect(widgetLine(today.rows[1])).toBe("x 11:00a Meeting with Lukas");
  });

  it("Card shows every item the dashboard shows, finished and past ones included (#78)", () => {
    const t = buildWidgetText(today);
    expect(t.title).toBe("Today Thu Dec 10");
    expect(t.card).toBe(
      "- Write HRI SDC reviews (4)\nx 11:00a Meeting with Lukas\n-- now 3:43 PM --\n- 3:42p ewfawef"
    );
    // one line per Today row, plus the now-line
    expect(t.card.split("\n")).toHaveLength(today.rows.length + 1);
    expect(t.expanded).toBe(
      "- Write HRI SDC reviews (4)\nx 11:00a Meeting with Lukas\n-- now 3:43 PM --\n- 3:42p ewfawef"
    );
  });

  it("keeps the now-line on an empty day, and says nothing is on without one", () => {
    expect(buildWidgetText({ ...today, rows: [], nowIndex: 0 }).card).toBe("-- now 3:43 PM --");
    expect(buildWidgetText({ ...today, rows: [], nowIndex: -1 }).card).toBe("Nothing on today.");
  });

  it("never exceeds the line count or the 512-byte cap, and says how many it left out", () => {
    const many = Array.from({ length: 30 }, (_, i) => `- 9:00a Item number ${i} with a long title`);
    const out = fitLines(many, 8);
    expect(out.split("\n")).toHaveLength(8);
    expect(out.endsWith("+23 more")).toBe(true);
    const wide = Array.from({ length: 8 }, () => `- ${"é".repeat(60)}`);
    expect(new TextEncoder().encode(fitLines(wide, 8)).length).toBeLessThanOrEqual(WIDGET_TEXT_MAX_BYTES);
  });
});
