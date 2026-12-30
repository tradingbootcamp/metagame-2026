import { env } from "@/env";
import { fetchWithin, fetchWithinRetrying } from "@/lib/fetch-timeout";

// The "Audience" list. Not a secret: it does nothing without the API key.
const LIST_ID = "aa1e7728-7f34-11f1-be03-6741f3f890ae";
const INTEREST_TAG = "metagame-interest";

type Person = { email: string; name?: string };

const sendRetrying = fetchWithinRetrying(3_000);
// One try: a repeat of an add that landed would look like an existing contact.
const sendOnce = fetchWithin(5_000);

function contacts(
  send: typeof fetch,
  method: "POST" | "PUT",
  key: string,
  contact: object,
): Promise<Response> {
  return send(`https://api.emailoctopus.com/lists/${LIST_ID}/contacts`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(contact),
  });
}

async function assertOk(res: Response): Promise<void> {
  if (!res.ok) {
    throw new Error(
      `EmailOctopus responded ${res.status}: ${await res.text()}`,
    );
  }
}

// The same fields the Airtable → Zapier route sets.
const joining = ({ email, name }: Person) => ({
  email_address: email,
  fields: {
    ...(name && { FullName: name }),
    OptInAt: new Date().toISOString().slice(0, 10),
  },
  status: "subscribed",
});

/**
 * Puts someone on the mailing list. Resubscribes anyone who had unsubscribed,
 * so only call it for people asking to join. False when no key is set.
 */
export async function subscribe(person: Person): Promise<boolean> {
  const key = env.EMAILOCTOPUS_API_KEY;
  if (!key) return false;
  await assertOk(
    await contacts(sendRetrying, "PUT", key, {
      ...joining(person),
      tags: { [INTEREST_TAG]: true },
    }),
  );
  return true;
}

/**
 * Adds someone only if the list has never had them, so an unsubscribe stands.
 * Null when no key is set.
 */
export async function subscribeIfNew(
  person: Person,
): Promise<"added" | "known" | null> {
  const key = env.EMAILOCTOPUS_API_KEY;
  if (!key) return null;
  const res = await contacts(sendOnce, "POST", key, {
    ...joining(person),
    tags: [INTEREST_TAG],
  });
  if (res.status === 409) return "known";
  await assertOk(res);
  return "added";
}

/**
 * Unsubscribes someone, adding them as unsubscribed if they're new so a later
 * subscribeIfNew leaves them alone. False when no key is set.
 */
export async function unsubscribe(email: string): Promise<boolean> {
  const key = env.EMAILOCTOPUS_API_KEY;
  if (!key) return false;
  await assertOk(
    await contacts(sendRetrying, "PUT", key, {
      email_address: email,
      status: "unsubscribed",
    }),
  );
  return true;
}
