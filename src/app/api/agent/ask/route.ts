import { NextRequest, NextResponse } from "next/server";
import { optionalEnv } from "@/lib/env";
import { runPrivateAgent } from "@/lib/agent/run";
import { tokenMatches, toMessages, decodeAudio, GLASSES_CORS } from "@/lib/agent/glassesAsk";
import { pcm16ToWav, transcribeBlob } from "@/lib/sms/transcribe";
import { classifyAgentError } from "@/lib/agent/errorKind";
import { checkGlassesAllowed } from "@/lib/agent/rateLimit";

export const runtime = "nodejs";
export const maxDuration = 60;

// The owner's smart glasses (Even Realities G2 plugin): message in, reply out.
//
//   POST /api/agent/ask
//   Authorization: Bearer <GLASSES_TOKEN>
//   { "text": "what's on tomorrow?", "history": [{ "role": "user"|"assistant", "content": "..." }] }
//   or { "audio": "<base64 PCM, 16 kHz s16le mono, max 60 s>", "history": [...] }
//   -> 200 { "heard": "<the text Alex answered>", "reply": "..." }
//
// Audio is the glasses microphone, transcribed here with Whisper (the same
// path as WhatsApp voice notes). The SDK delivers raw PCM, not text.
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

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: GLASSES_CORS });

export function OPTIONS(): NextResponse {
  return new NextResponse(null, { status: 204, headers: GLASSES_CORS });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const expected = optionalEnv("GLASSES_TOKEN");
  if (!expected) return json({ error: "glasses_not_configured" }, 503);
  if (!tokenMatches(expected, req.headers.get("authorization"))) {
    console.warn(JSON.stringify({ event: "glasses_ask_rejected", ip }));
    return json({ error: "unauthorized" }, 401);
  }
  if (!checkGlassesAllowed()) {
    console.warn(JSON.stringify({ event: "glasses_ask_rate_limited", ip }));
    return json({ error: "rate_limited" }, 429);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  // Voice: transcribe first, then treat the transcript as the typed text.
  let voice = false;
  if (body && typeof body === "object" && "audio" in body) {
    const audio = decodeAudio(body.audio);
    if ("error" in audio) return json({ error: audio.error }, 400);
    const wav = pcm16ToWav(audio.pcm);
    const text = await transcribeBlob(new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" }), "glasses.wav");
    if (!text) return json({ heard: "", reply: "I didn't catch that. Try again." });
    body = { ...body, text };
    voice = true;
  }

  const parsed = toMessages(body);
  if ("error" in parsed) return json({ error: parsed.error }, 400);

  const last = parsed.messages[parsed.messages.length - 1].content;
  console.info(
    JSON.stringify({ event: "glasses_ask", ip, voice, turns: parsed.messages.length, text: last.slice(0, 200) })
  );

  try {
    const reply = await runPrivateAgent(parsed.messages, {
      signal: req.signal,
      channel: "glasses",
      ...(voice ? { voiceTranscript: last } : {}),
    });
    return json({ heard: last, reply });
  } catch (err) {
    if (req.signal.aborted) return json({ error: "aborted" }, 499);
    const { kind, message } = classifyAgentError(err);
    const status = kind === "overloaded" ? 503 : kind === "error" ? 500 : 502;
    return json({ error: "agent_error", kind, message }, status);
  }
}
