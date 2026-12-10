import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("@/lib/agent/run", () => ({ runPrivateAgent: vi.fn() }));
vi.mock("@/lib/agent/rateLimit", () => ({ checkGlassesAllowed: vi.fn(() => true) }));
vi.mock("@/lib/sms/transcribe", async (orig) => ({
  ...(await orig<typeof import("@/lib/sms/transcribe")>()),
  transcribeBlob: vi.fn(async () => "what is on tomorrow"),
}));

import { POST, OPTIONS } from "./route";
import { transcribeBlob } from "@/lib/sms/transcribe";
import { runPrivateAgent } from "@/lib/agent/run";
import { checkGlassesAllowed } from "@/lib/agent/rateLimit";
import { toMessages } from "@/lib/agent/glassesAsk";

const TOKEN = "test-glasses-token-0123456789";

function mockReq(body: unknown, auth?: string): NextRequest {
  const headers = new Headers({ "x-forwarded-for": "1.2.3.4" });
  if (auth) headers.set("authorization", auth);
  return { headers, json: async () => body, signal: new AbortController().signal } as unknown as NextRequest;
}

beforeEach(() => {
  vi.stubEnv("GLASSES_TOKEN", TOKEN);
  vi.mocked(checkGlassesAllowed).mockReturnValue(true);
  vi.mocked(runPrivateAgent).mockResolvedValue("You have coffee with Sam at 3 PM.");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/agent/ask", () => {
  it("runs the private agent on the glasses channel and returns the reply", async () => {
    const res = await POST(mockReq({ text: "what's on today?" }, `Bearer ${TOKEN}`));
    expect(res.status).toBe(200);
    expect((await res.json()).reply).toBe("You have coffee with Sam at 3 PM.");
    expect(vi.mocked(runPrivateAgent).mock.calls[0][1]).toMatchObject({ channel: "glasses" });
  });

  it("rejects a missing or wrong token without running the agent", async () => {
    vi.mocked(runPrivateAgent).mockClear();
    expect((await POST(mockReq({ text: "hi" }))).status).toBe(401);
    expect((await POST(mockReq({ text: "hi" }, "Bearer nope"))).status).toBe(401);
    expect((await POST(mockReq({ text: "hi" }, TOKEN))).status).toBe(401);
    expect(runPrivateAgent).not.toHaveBeenCalled();
  });

  it("is off (503) when GLASSES_TOKEN is not set", async () => {
    vi.stubEnv("GLASSES_TOKEN", "");
    expect((await POST(mockReq({ text: "hi" }, "Bearer "))).status).toBe(503);
  });

  it("returns 429 past the rate limit", async () => {
    vi.mocked(checkGlassesAllowed).mockReturnValue(false);
    expect((await POST(mockReq({ text: "hi" }, `Bearer ${TOKEN}`))).status).toBe(429);
  });

  it("returns 400 for empty text", async () => {
    expect((await POST(mockReq({ text: "  " }, `Bearer ${TOKEN}`))).status).toBe(400);
  });
});

describe("glasses voice and CORS", () => {
  const pcm = (bytes: number) => Buffer.alloc(bytes).toString("base64");

  it("transcribes audio, answers it, and says what it heard", async () => {
    const res = await POST(mockReq({ audio: pcm(32000) }, `Bearer ${TOKEN}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ heard: "what is on tomorrow", reply: "You have coffee with Sam at 3 PM." });
    const blob = vi.mocked(transcribeBlob).mock.calls.at(-1)![0] as Blob;
    expect(blob.size).toBe(32000 + 44);
    expect(vi.mocked(runPrivateAgent).mock.calls.at(-1)![1]).toMatchObject({ voiceTranscript: "what is on tomorrow" });
  });

  it("does not run the agent when nothing was heard", async () => {
    vi.mocked(transcribeBlob).mockResolvedValueOnce("");
    vi.mocked(runPrivateAgent).mockClear();
    const res = await POST(mockReq({ audio: pcm(32000) }, `Bearer ${TOKEN}`));
    expect((await res.json()).heard).toBe("");
    expect(runPrivateAgent).not.toHaveBeenCalled();
  });

  it("rejects too-short and too-long recordings", async () => {
    expect((await POST(mockReq({ audio: pcm(100) }, `Bearer ${TOKEN}`))).status).toBe(400);
    expect((await POST(mockReq({ audio: pcm(61 * 32000) }, `Bearer ${TOKEN}`))).status).toBe(400);
  });

  it("sends CORS headers on the preflight and on a 401", async () => {
    const pre = OPTIONS();
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-headers")).toContain("authorization");
    const res = await POST(mockReq({ text: "hi" }));
    expect(res.status).toBe(401);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("toMessages", () => {
  it("appends the new text after the history, text only", () => {
    const r = toMessages({
      text: "yes",
      history: [
        { role: "user", content: "delete coffee with Sam", images: ["data:x"] },
        { role: "assistant", content: "Delete Coffee with Sam, Thu 3 PM? Confirm?" },
      ],
    });
    expect(r).toEqual({
      messages: [
        { role: "user", content: "delete coffee with Sam" },
        { role: "assistant", content: "Delete Coffee with Sam, Thu 3 PM? Confirm?" },
        { role: "user", content: "yes" },
      ],
    });
  });

  it("drops leading assistant turns and rejects bad roles", () => {
    expect(toMessages({ text: "hi", history: [{ role: "assistant", content: "x" }] })).toEqual({
      messages: [{ role: "user", content: "hi" }],
    });
    expect(toMessages({ text: "hi", history: [{ role: "system", content: "x" }] })).toEqual({
      error: "invalid_history",
    });
  });
});
