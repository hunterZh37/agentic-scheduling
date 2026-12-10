// Request parsing and token check for POST /api/agent/ask (the owner's glasses).
// Kept out of the route file because Next.js allows only handler exports there.
import { createHash, timingSafeEqual } from "node:crypto";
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
