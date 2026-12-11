import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("@/lib/glasses/today", () => ({
  loadTodaySources: vi.fn(async () => ({})),
  buildLensToday: vi.fn(() => ({ date: "Thu Dec 10", now: "3:43 PM", timezone: "x", view: "sections", rows: [], nowIndex: -1, warnings: [] })),
}));

import { GET } from "./route";
import { widgetKey } from "@/lib/agent/glassesAsk";
import { loadTodaySources } from "@/lib/glasses/today";

const TOKEN = "test-glasses-token-0123456789";
const req = (k?: string) =>
  ({
    url: `https://bookwithhunter.com/api/agent/widget${k === undefined ? "" : `?k=${encodeURIComponent(k)}`}`,
    headers: new Headers(),
  }) as unknown as NextRequest;

beforeEach(() => {
  vi.stubEnv("GLASSES_TOKEN", TOKEN);
  vi.mocked(loadTodaySources).mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/agent/widget", () => {
  it("answers the derived widget key with the widget text", async () => {
    const res = await GET(req(widgetKey(TOKEN)));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: "Today Thu Dec 10", card: "All clear for the rest of today." });
  });

  it("refuses no key, a wrong key, and the glasses token itself (it must never ride in a URL)", async () => {
    for (const k of [undefined, "nope", TOKEN]) {
      expect((await GET(req(k))).status).toBe(401);
    }
    expect(loadTodaySources).not.toHaveBeenCalled();
  });

  it("the widget key is not the token and changes when the token is rotated", () => {
    expect(widgetKey(TOKEN)).not.toBe(TOKEN);
    expect(widgetKey(TOKEN)).not.toBe(widgetKey(`${TOKEN}-rotated`));
  });

  it("is off (503) when GLASSES_TOKEN is not set", async () => {
    vi.stubEnv("GLASSES_TOKEN", "");
    expect((await GET(req("x"))).status).toBe(503);
  });
});
