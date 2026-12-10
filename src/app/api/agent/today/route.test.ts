import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { NextRequest } from "next/server";

// REGRESSIONS #77: a new event took up to 3 minutes to reach the lens because
// the feed was cached for 2 minutes. These pin the cache to 15 s and the
// `fresh=1` bypass the plugin uses right after Alex changes something.

vi.mock("@/lib/glasses/today", () => ({
  loadTodaySources: vi.fn(async () => ({
    events: [], dayBookings: [], dayBirthdays: [], todos: [], blocks: [], checked: [], warnings: [],
  })),
  buildLensToday: vi.fn(() => ({ rows: [] })),
}));

import { loadTodaySources } from "@/lib/glasses/today";

const TOKEN = "test-glasses-token-0123456789";
const req = (query = "") =>
  ({
    url: `https://bookwithhunter.com/api/agent/today${query}`,
    headers: new Headers({ authorization: `Bearer ${TOKEN}` }),
  }) as unknown as NextRequest;

let GET: (r: NextRequest) => Promise<Response>;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T22:00:00Z"));
  vi.stubEnv("GLASSES_TOKEN", TOKEN);
  vi.mocked(loadTodaySources).mockClear();
  vi.resetModules(); // the route's cache is module state: start empty each test
  ({ GET } = await import("./route"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("GET /api/agent/today freshness", () => {
  it("serves a repeat poll inside 15 s from the cache", async () => {
    await GET(req());
    vi.advanceTimersByTime(10_000);
    await GET(req());
    expect(loadTodaySources).toHaveBeenCalledTimes(1);
  });

  it("reloads after 15 s, so a new event shows within one poll", async () => {
    await GET(req());
    vi.advanceTimersByTime(16_000);
    await GET(req());
    expect(loadTodaySources).toHaveBeenCalledTimes(2);
  });

  it("fresh=1 skips the cache (after Alex adds or removes something)", async () => {
    await GET(req());
    await GET(req("?fresh=1"));
    expect(loadTodaySources).toHaveBeenCalledTimes(2);
  });
});
