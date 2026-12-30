import { after } from "next/server";
import { recordSignup, signupCreatedAt } from "@/lib/airtable";
import { airtableFetchPatient } from "@/lib/airtable-config";
import { subscribeIfNew } from "@/lib/emailoctopus";
import { reportError } from "@/lib/error-report";

/**
 * Puts a ticket buyer on the mailing list unless their email has been on it
 * before, unsubscribed or not. True if this purchase added them. Airtable's
 * copy is saved after the response, since it can be slow to answer.
 */
export async function addBuyerToMailingList({
  email,
  name,
  test,
  source,
}: {
  email: string;
  name?: string;
  test: boolean;
  source: string;
}): Promise<boolean> {
  // Test purchases stay off the real list.
  const result = test
    ? null
    : await subscribeIfNew({ email, name }).catch((err) => {
        console.error(`[${source}] EmailOctopus failed:`, err);
        return null;
      });
  if (result === "known") return false;
  if (result === "added") {
    after(async () => {
      try {
        await recordSignup(email, { name }, airtableFetchPatient);
      } catch (error) {
        await reportError({
          source,
          summary:
            "A ticket buyer is on the mailing list, but Airtable didn't take their signup",
          details: { Buyer: email, Name: name },
          error,
          mention: false,
        });
      }
    });
    return true;
  }
  // Without EmailOctopus, a new Airtable row still gets them added by Zapier.
  if ((await signupCreatedAt(email)) !== null) return false;
  await recordSignup(email, { name, test });
  return true;
}
