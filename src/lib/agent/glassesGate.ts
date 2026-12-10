// Confirm-before-destroy gate for the GLASSES channel (POST /api/agent/ask).
//
// Speech-to-text on the glasses mishears names and times, and the bearer token
// lives on a phone. So on this channel a tool that deletes or moves something
// does NOT run in the same turn as the request that asked for it. It runs only
// when the owner's latest message is a short, explicit yes ("yes", "confirm",
// "do it"), which means Alex must have asked first and the owner answered.
//
// What this buys and what it does not: it stops a misheard sentence, or one
// request, from deleting or moving anything on its own. It is NOT a defence
// against someone holding the token, who can send "yes" as the next message.
// The token's defences are its secrecy, revocation (rotate GLASSES_TOKEN), the
// rate limit, and the per-request log.

import type { BetaRunnableTool } from "@anthropic-ai/sdk/lib/tools/BetaRunnableTool";

/// Tools that delete or move something the owner would want back.
export const GLASSES_GATED_TOOLS = new Set([
  "delete_event",
  "update_event",
  "delete_booking",
  "reschedule_booking",
  "delete_personal_block",
  "delete_actionable",
  "cancel_recurring_actionable",
  "cancel_reminder",
]);

const YES = /^(yes|yeah|yep|yup|sure|confirm|confirmed|do it|go ahead|yes please|yes do it|ok do it|okay do it)$/;

/// True when the message is nothing but an explicit yes. "yes, and also delete
/// Friday" is NOT a yes: anything extra could carry a new destructive request.
export function isExplicitYes(text: string | undefined): boolean {
  if (!text) return false;
  const t = text
    .toLowerCase()
    .replace(/[.!,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return YES.test(t);
}

export const GATED_REPLY =
  "NOT DONE. This request came from the glasses, where deletes and moves need an explicit yes first. " +
  "Do not call this tool again in this turn. Tell the owner exactly what will change (title, day, time) " +
  "and end your reply with: Confirm?";

/// Wrap the gated tools so they refuse unless `lastUserText` is an explicit yes.
export function gateDestructiveTools<T extends { name: string }>(tools: T[], lastUserText: string | undefined): T[] {
  if (isExplicitYes(lastUserText)) return tools;
  return tools.map((t) => {
    if (!GLASSES_GATED_TOOLS.has(t.name)) return t;
    const gated: BetaRunnableTool = { ...(t as unknown as BetaRunnableTool), run: () => GATED_REPLY };
    return gated as unknown as T;
  });
}
