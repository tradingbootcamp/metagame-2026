import { env } from "@/env";

export type LoggedSignup = {
  email: string;
  name?: string;
  interests: string[];
  notes?: string;
};

export type SignupOutcome = { saved: boolean; ms: number };

/** Typed by strangers: one line, capped, and no markdown or links of their own. */
const plain = (text: string, max: number) =>
  text
    .replace(/\s+/g, " ")
    .slice(0, max)
    .replace(/[\\*_~`|>#[\]()<:]/g, "\\$&");

export function formatSignup(
  { email, name, interests, notes }: LoggedSignup,
  outcome?: SignupOutcome,
): string {
  const icon = !outcome ? "⏳" : outcome.saved ? "✅" : "❌";
  const title =
    interests.length || notes ? "Signup follow-up" : "Mailing-list signup";
  const who = [name && plain(name, 100), plain(email, 200)]
    .filter(Boolean)
    .join(" · ");
  return [
    `${icon} **${title}:** ${who}`,
    interests.length > 0 && `🔹 **Interests:** ${interests.join(", ")}`,
    notes && `🔹 **Notes:** ${plain(notes, 600)}`,
    outcome &&
      (outcome.saved
        ? `-# Saved to Airtable in ${(outcome.ms / 1000).toFixed(1)}s`
        : "**Not saved to Airtable; add them by hand**"),
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Shows a signup in the staff signups channel. With `messageId` it updates that
 * message. Returns the message's id, or null if it didn't go out; never throws,
 * since a signup shouldn't fail over its log.
 */
export async function logSignup(
  content: string,
  messageId?: string | null,
): Promise<string | null> {
  const webhook = env.DISCORD_SIGNUPS_WEBHOOK_URL;
  if (!webhook) return null;
  try {
    const url = new URL(webhook);
    if (messageId) url.pathname += `/messages/${messageId}`;
    else url.searchParams.set("wait", "true");
    const res = await fetch(url, {
      method: messageId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) throw new Error(`Discord responded ${res.status}`);
    return ((await res.json()) as { id: string }).id;
  } catch (err) {
    console.error("[signup-log] couldn't post:", err);
    return null;
  }
}
