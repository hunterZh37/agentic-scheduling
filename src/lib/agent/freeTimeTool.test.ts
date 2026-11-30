import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/availability/ownerFreeTime", () => ({ findOwnerFreeTime: vi.fn() }));

import { findFreeTimeTool } from "./tools";
import { PRIVATE_SYSTEM } from "./run";
import { findOwnerFreeTime } from "@/lib/availability/ownerFreeTime";
import { DateTime } from "luxon";
import { OWNER_TIMEZONE } from "@/lib/clientConfig";

// Owner, 2026-11-30: with no time given, Alex proposes a free time and asks.

const runTool = async (args: Record<string, unknown>) => {
  const tool = findFreeTimeTool() as unknown as { run: (a: Record<string, unknown>) => Promise<string> };
  return JSON.parse(await tool.run(args));
};

beforeEach(() => {
  vi.mocked(findOwnerFreeTime).mockReset().mockResolvedValue({
    slots: [{ start: new Date("2026-12-01T17:00:00Z"), end: new Date("2026-12-01T17:30:00Z") }],
    unchecked: [{ email: "slow@example.com", message: "Didn't answer within 10 seconds." }],
  });
});

describe("find_free_time", () => {
  it("returns UTC slots with an owner-local label and names unchecked calendars", async () => {
    const local = (iso: string) => DateTime.fromISO(iso).setZone(OWNER_TIMEZONE);
    const expectedLabel =
      local("2026-12-01T17:00:00Z").toFormat("ccc LLL d, h:mm a") + " to " + local("2026-12-01T17:30:00Z").toFormat("h:mm a");
    const out = await runTool({ startISO: "2026-12-01T08:00:00Z", endISO: "2026-12-02T08:00:00Z" });
    expect(out.slots).toEqual([
      { startISO: "2026-12-01T17:00:00.000Z", endISO: "2026-12-01T17:30:00.000Z", label: expectedLabel },
    ]);
    expect(out.unchecked).toEqual(["slow@example.com"]);
  });

  it("defaults to 30 minutes, 8 AM to 9 PM, 3 options", async () => {
    await runTool({});
    expect(vi.mocked(findOwnerFreeTime)).toHaveBeenCalledWith(
      expect.objectContaining({ durationMinutes: 30, dayStartHour: 8, dayEndHour: 21, limit: 3 })
    );
  });

  it("refuses a bad range or duration without searching", async () => {
    expect((await runTool({ startISO: "2026-12-02T00:00:00Z", endISO: "2026-12-01T00:00:00Z" })).error).toBe("invalid_range");
    expect((await runTool({ durationMinutes: 0 })).error).toBe("invalid_duration");
    expect(vi.mocked(findOwnerFreeTime)).not.toHaveBeenCalled();
  });

  it("refuses a search longer than 31 days, which would query every provider for the whole span", async () => {
    const out = await runTool({ startISO: "2026-12-01T00:00:00Z", endISO: "2027-12-01T00:00:00Z" });
    expect(out.error).toBe("range_too_long");
    expect(vi.mocked(findOwnerFreeTime)).not.toHaveBeenCalled();
  });

  it("says a duration longer than waking hours can never fit, instead of 'nothing free'", async () => {
    const out = await runTool({ durationMinutes: 14 * 60 });
    expect(out.error).toBe("duration_exceeds_waking_hours");
    expect(vi.mocked(findOwnerFreeTime)).not.toHaveBeenCalled();
  });

  it("clamps the options and hours to sane bounds", async () => {
    await runTool({ limit: 50, earliestHour: -3, latestHour: 99 });
    expect(vi.mocked(findOwnerFreeTime)).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 5, dayStartHour: 0, dayEndHour: 24 })
    );
  });
});

describe("Alex's instructions for a request with no time", () => {
  it("tells Alex to propose a free time and wait for approval before creating", () => {
    expect(PRIVATE_SYSTEM).toContain("NO TIME GIVEN");
    expect(PRIVATE_SYSTEM).toContain("find_free_time");
    expect(PRIVATE_SYSTEM).toMatch(/Create it only after a clear\s+yes/);
  });

  it("covers a vague part of the day, several items at once, and recurrence", () => {
    expect(PRIVATE_SYSTEM).toMatch(/morning = earliestHour 8, latestHour 12/);
    expect(PRIVATE_SYSTEM).toMatch(/ONE find_free_time call\s+with limit = the number of items/);
    expect(PRIVATE_SYSTEM).toMatch(/propose a time for the first occurrence/);
  });

  it("no longer makes an actionable untimed by default", () => {
    expect(PRIVATE_SYSTEM).not.toMatch(/or omit\s+them for an untimed checklist item/);
    expect(PRIVATE_SYSTEM).toMatch(/untimed checklist item\) only when they say to/);
  });
});
