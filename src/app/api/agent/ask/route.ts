import { NextRequest, NextResponse } from "next/server";
import { optionalEnv } from "@/lib/env";
import { runPrivateAgent } from "@/lib/agent/run";
import { tokenMatches, toMessages } from "@/lib/agent/glassesAsk";
import { classifyAgentError } from "@/lib/agent/errorKind";
import { checkGlassesAllowed } from "@/lib/agent/rateLimit";

export const runtime = "nodejs";
export const maxDuration = 60;

// The owner's smart glasses (Even Realities G2 plugin): message in, reply out.
//
//   POST /api/agent/ask
//   Authorization: Bearer <GLASSES_TOKEN>
//   { "text": "what's on tomorrow?", "history": [{ "role": "user"|"assistant", "content": "..." }] }
//   -> 200 { "reply": "..." }
//
// This runs the PRIVATE agent (full access), so the guards are:
//   - its own token, GLASSES_TOKEN, separate from MCP_TOKEN so either can be
//     rotated without breaking the other. Unset -> the route is off (503).
//   - deletes and moves wait for an explicit "yes" turn (lib/agent/glassesGate).
//   - a rate limit (MAX_GLASSES_MESSAGES per hour).
//   - one log line per request (and per rejected token) in the Vercel logs, and
//     each turn's prompt + reply in the usage panel under "Glasses".
// The plugin keeps the conversation and sends it back as `history`, so a
// "Confirm?" from Alex and the owner's "yes" arrive in order.

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const expected = optionalEnv("GLASSES_TOKEN");
  if (!expected) {
    return NextResponse.json({ error: "glasses_not_configured" }, { status: 503 });
  }
  if (!tokenMatches(expected, req.headers.get("authorization"))) {
    console.warn(JSON.stringify({ event: "glasses_ask_rejected", ip }));
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!checkGlassesAllowed()) {
    console.warn(JSON.stringify({ event: "glasses_ask_rate_limited", ip }));
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = toMessages(body);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const last = parsed.messages[parsed.messages.length - 1].content;
  console.info(
    JSON.stringify({ event: "glasses_ask", ip, turns: parsed.messages.length, text: last.slice(0, 200) })
  );

  try {
    const reply = await runPrivateAgent(parsed.messages, { signal: req.signal, channel: "glasses" });
    return NextResponse.json({ reply });
  } catch (err) {
    if (req.signal.aborted) return NextResponse.json({ error: "aborted" }, { status: 499 });
    const { kind, message } = classifyAgentError(err);
    const status = kind === "overloaded" ? 503 : kind === "error" ? 500 : 502;
    return NextResponse.json({ error: "agent_error", kind, message }, { status });
  }
}
