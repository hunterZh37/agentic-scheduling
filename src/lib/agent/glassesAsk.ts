// Request parsing and token check for POST /api/agent/ask (the owner's glasses).
// Kept out of the route file because Next.js allows only handler exports there.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { ChatMessage } from "./run";

const MAX_TEXT = 2000;
const MAX_HISTORY = 20;
const MAX_HISTORY_CONTENT = 4000;

function digest(s: string): Buffer {
  return createHash("sha256").update(s).digest();
}

/// Constant-time token check. Hashing first makes both sides the same length,
/// so the compare leaks neither the bytes nor the token's length.
export function tokenMatches(expected: string, header: string | null): boolean {
  const presented = header?.startsWith("Bearer ") ? header.slice(7) : "";
  if (!presented) return false;
  return timingSafeEqual(digest(presented), digest(expected));
}

/// Validate the body into the message list the agent runs on, or an error code.
export function toMessages(body: unknown): { messages: ChatMessage[] } | { error: string } {
  if (!body || typeof body !== "object") return { error: "invalid_body" };
  const { text, history } = body as { text?: unknown; history?: unknown };
  if (typeof text !== "string" || !text.trim()) return { error: "no_text" };
  if (text.length > MAX_TEXT) return { error: "text_too_long" };
  const past: ChatMessage[] = [];
  if (history !== undefined) {
    if (!Array.isArray(history)) return { error: "invalid_history" };
    for (const m of history.slice(-MAX_HISTORY)) {
      const role = (m as { role?: unknown })?.role;
      const content = (m as { content?: unknown })?.content;
      if ((role !== "user" && role !== "assistant") || typeof content !== "string") {
        return { error: "invalid_history" };
      }
      // Text only: the glasses never send images, and dropping any other
      // field keeps a crafted history from smuggling one in.
      past.push({ role, content: content.slice(0, MAX_HISTORY_CONTENT) });
    }
  }
  // The model needs the conversation to open with a user turn.
  while (past.length && past[0].role !== "user") past.shift();
  return { messages: [...past, { role: "user", content: text.trim() }] };
}

/// CORS for the glasses routes. The plugin runs in the Even app's WebView, a
/// real browser on a different origin, and sends an Authorization header, so
/// every response (errors included) needs these and the preflight needs a 204.
/// "*" is safe here: auth is a bearer token the page must hold, never a cookie.
export const GLASSES_CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-max-age": "86400",
};

/// The longest recording the glasses may send: 60 s of 16 kHz 16-bit mono.
export const MAX_AUDIO_BYTES = 60 * 16000 * 2;

/// Decode the plugin's base64 PCM, or an error code.
export function decodeAudio(b64: unknown): { pcm: Uint8Array } | { error: string } {
  if (typeof b64 !== "string" || !b64) return { error: "invalid_audio" };
  // base64 inflates by 4/3; reject before decoding a huge string.
  if (b64.length > Math.ceil(MAX_AUDIO_BYTES / 3) * 4 + 4) return { error: "audio_too_long" };
  const pcm = new Uint8Array(Buffer.from(b64, "base64"));
  // Under a quarter second is a stray tap, not speech.
  if (pcm.length < 16000 / 2) return { error: "audio_too_short" };
  return { pcm };
}

/// The glasses Dashboard widget's key. The Even app fetches widget data itself
/// and cannot send an Authorization header, so the credential must ride in the
/// URL, where request logs can see it. This key is therefore NOT the glasses
/// token: it is derived from it (HMAC), only /api/agent/widget accepts it, and
/// that route is read-only. A leaked key shows today's list and nothing more;
/// rotating GLASSES_TOKEN revokes it. The plugin derives the same value with
/// WebCrypto (glasses-plugin/src/phone.ts, widgetKeyFor).
export function widgetKey(glassesToken: string): string {
  return createHmac("sha256", glassesToken).update("alex-today-widget").digest("hex").slice(0, 40);
}

export function widgetKeyMatches(glassesToken: string, presented: string | null): boolean {
  if (!presented) return false;
  return timingSafeEqual(digest(presented), digest(widgetKey(glassesToken)));
}
