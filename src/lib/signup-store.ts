import "server-only";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { recordSignup } from "@/lib/airtable";
import { reportError } from "@/lib/error-report";
import { isInterestValue, type InterestValue } from "@/lib/interests";

const { signups } = schema;

export type Signup = {
  email: string;
  name?: string;
  interests: InterestValue[];
  notes?: string;
};

// Longer than one copy can take: two Airtable calls, each tried twice for 5s.
const CLAIM_MS = 60_000;
const RUN_MS = 45_000;
const OVERDUE_MS = 30 * 60_000;

export async function saveSignup(signup: Signup): Promise<void> {
  await getDb().insert(signups).values(signup);
}

/**
 * Takes every uncopied row of the longest-waiting email, or none if nothing is
 * waiting. An email someone else is copying is left alone: recordSignup reads
 * the row's tags and writes them back, so two at once could drop one's tags.
 */
async function claimNext() {
  const now = new Date();
  const free = or(isNull(signups.claimedUntil), lt(signups.claimedUntil, now));
  const next = sql`(
    select s.email from ${signups} s
    where s.copied_at is null
    group by s.email
    having coalesce(max(s.claimed_until), '-infinity') < ${now.toISOString()}::timestamptz
    order by min(s.created_at)
    limit 1
  )`;
  const rows = await getDb()
    .update(signups)
    .set({ claimedUntil: new Date(now.getTime() + CLAIM_MS) })
    .where(and(isNull(signups.copiedAt), free, eq(signups.email, next)))
    .returning();
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/**
 * Copies waiting signups to Airtable, oldest first. A failure keeps its claim,
 * so this run moves on to the next email and a later run retries it.
 */
export async function copySignups(): Promise<{
  copied: number;
  failed: number;
  error?: unknown;
}> {
  const stopAt = Date.now() + RUN_MS;
  let copied = 0;
  let failed = 0;
  let error: unknown;
  while (Date.now() < stopAt) {
    const rows = await claimNext();
    if (rows.length === 0) break;
    try {
      const result = await recordSignup(rows[0].email, {
        name: rows.findLast((r) => r.name)?.name ?? undefined,
        interests: rows.flatMap((r) => r.interests).filter(isInterestValue),
        notes: rows.findLast((r) => r.notes)?.notes ?? undefined,
      });
      if (!result.stored) throw new Error(`Not stored: ${result.reason}`);
      await getDb()
        .update(signups)
        .set({ copiedAt: new Date(), claimedUntil: null })
        .where(
          inArray(
            signups.id,
            rows.map((r) => r.id),
          ),
        );
      copied += rows.length;
    } catch (err) {
      console.error("[signup] copy to Airtable failed, will retry:", err);
      failed += rows.length;
      error = err;
    }
  }
  return { copied, failed, error };
}

/** The hourly retry: copies what's left, and says so if any is still stuck. */
export async function retrySignups() {
  const { copied, failed, error } = await copySignups();
  const overdue = await getDb().$count(
    signups,
    and(
      isNull(signups.copiedAt),
      lt(signups.createdAt, new Date(Date.now() - OVERDUE_MS)),
    ),
  );
  if (overdue > 0) {
    await reportError({
      source: "Mailing-list signup",
      summary:
        "Signups are saved in our database but still not in Airtable; retrying every hour",
      details: { Waiting: overdue },
      error,
    });
  }
  return { copied, failed, overdue };
}
