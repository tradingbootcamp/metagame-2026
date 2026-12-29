import { env } from "@/env";
import { fetchWithinRetrying } from "@/lib/fetch-timeout";

// The "Audience" list. Not a secret: it does nothing without the API key.
const LIST_ID = "aa1e7728-7f34-11f1-be03-6741f3f890ae";
const INTEREST_TAG = "metagame-interest";

const send = fetchWithinRetrying(3_000);

/**
 * Puts someone on the mailing list, with the same fields and tag the
 * Airtable → Zapier route sets. Resubscribes anyone who had unsubscribed, so
 * only call it for people asking to join. False when no key is set.
 */
export async function subscribe({
  email,
  name,
}: {
  email: string;
  name?: string;
}): Promise<boolean> {
  const key = env.EMAILOCTOPUS_API_KEY;
  if (!key) return false;
  const res = await send(
    `https://api.emailoctopus.com/lists/${LIST_ID}/contacts`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email_address: email,
        fields: {
          ...(name && { FullName: name }),
          OptInAt: new Date().toISOString().slice(0, 10),
        },
        tags: { [INTEREST_TAG]: true },
        status: "subscribed",
      }),
    },
  );
  if (!res.ok) {
    throw new Error(
      `EmailOctopus responded ${res.status}: ${await res.text()}`,
    );
  }
  return true;
}
