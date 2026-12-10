import { CORE, FROM, escapeHtml, getResend } from "@/lib/email";
import { reportError } from "@/lib/error-report";
import { retryRateLimited } from "@/lib/resend-retry";
import { emailSubject, readEmail } from "@/lib/sent-emails";
import { ticketYear } from "@/lib/tickets";

const TICKET_HOLDERS_SEGMENT_IDS: Record<number, string> = {
  2026: "352cb53c-55e4-48d4-8a11-fa32aaa73f1e",
  2027: "64246e5b-159c-4eb7-906b-fcb489a5dc87",
};

const OPENER =
  '<p style="margin:0 0 18px;font-size:17px;line-height:1.6;color:#1b1b1b;">We are less than a week out';

export type TicketFollowUp = {
  to: string;
  name?: string;
  ticketType?: string;
  /** Payment id the one-week-out send is idempotent on. */
  paymentId: string;
  test: boolean;
  /** reportError source, e.g. "Stripe webhook". */
  source: string;
};

export type TicketHolderContact = {
  email: string;
  name?: string;
  ticketType?: string;
  /** Which Metagame the ticket admits to; picks the segment. */
  year: number;
  test: boolean;
  /** reportError source, e.g. "Ticket claim". */
  source: string;
};

function splitName(name: string | undefined) {
  const [firstName, ...rest] = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return { firstName, lastName: rest.join(" ") || undefined };
}

/**
 * The EmailOctopus template as a one-to-one send: its merge-tag footer lines
 * go, and a greeting lands above the opening paragraph.
 */
export function renderOneWeekOutEmail(
  source: string,
  firstName: string | undefined,
): { subject: string; html: string } {
  const subject = emailSubject(source, "one-week-out");

  let html = source
    .replace(
      / &#183; <a href="\{\{UnsubscribeURL\}\}"[^>]*>unsubscribe<\/a>/,
      "",
    )
    .replace(/^[ \t]*<p[^>]*>\{\{SenderInfoLine\}\}<\/p>[ \t]*\r?\n/m, "")
    .replace(
      /^[ \t]*<p[^>]*><a href="\{\{RewardsURL\}\}"[^>]*>Powered by EmailOctopus<\/a><\/p>[ \t]*\r?\n/m,
      "",
    );
  const leftover = html.match(/\{\{\w+\}\}/g);
  if (leftover)
    throw new Error(`one-week-out email still has ${leftover.join(", ")}`);

  if (!html.includes(OPENER))
    throw new Error("one-week-out email opening paragraph not found");
  const greeting = `<p style="margin:0 0 18px;font-size:17px;line-height:1.6;color:#1b1b1b;">Hi ${escapeHtml(firstName ?? "") || "there"},</p>`;
  html = html.replace(OPENER, `${greeting}\n${OPENER}`);

  return { subject, html };
}

type Resend = NonNullable<ReturnType<typeof getResend>>;

// Create errors on an address Resend already has (e.g. from General), so an
// existing contact is added to the segment instead.
async function upsertTicketHolder(
  resend: Resend,
  { email, name, ticketType, year }: TicketHolderContact,
): Promise<void> {
  const segmentId = TICKET_HOLDERS_SEGMENT_IDS[year];
  if (!segmentId) throw new Error(`No ticket-holders segment for ${year}`);
  const { firstName, lastName } = splitName(name);
  const created = await retryRateLimited(() =>
    resend.contacts.create({
      email,
      firstName,
      lastName,
      properties: { ticket_type: ticketType ?? "" },
      segments: [{ id: segmentId }],
    }),
  );
  if (!created.error) return;
  if (!/exist/i.test(created.error.message))
    throw new Error(`Resend contact failed: ${created.error.message}`);
  const { error } = await retryRateLimited(() =>
    resend.contacts.segments.add({ email, segmentId }),
  );
  if (error) throw new Error(`Resend segment add failed: ${error.message}`);
}

/**
 * Puts a ticket holder in their year's ticket-holders segment. Soft-fails
 * through reportError, so it can never break the ticket or claim behind it.
 */
export async function addTicketHolderContact(
  contact: TicketHolderContact,
): Promise<void> {
  if (contact.test) return;
  const resend = getResend();
  if (!resend) {
    console.warn(
      `[email] Resend not configured — ticket-holder contact skipped: ${contact.email}`,
    );
    return;
  }
  try {
    await upsertTicketHolder(resend, contact);
  } catch (err) {
    console.error(`[${contact.source}] ticket-holder contact failed:`, err);
    await reportError({
      source: contact.source,
      summary:
        "Adding a ticket holder to Resend failed (the ticket itself is fine)",
      details: { Email: contact.email, Year: String(contact.year) },
      error: err,
      mention: false,
    });
  }
}

/**
 * After a paid ticket: the buyer joins their year's ticket-holders segment
 * and, for 2026, gets the one-week-out logistics email. The two steps run
 * independently and soft-fail through reportError, so they can never break
 * the ticket itself.
 */
export async function followUpTicketPurchase({
  to,
  name,
  ticketType,
  paymentId,
  test,
  source,
}: TicketFollowUp): Promise<void> {
  if (test) return;
  const resend = getResend();
  if (!resend) {
    console.warn(
      `[email] Resend not configured — ticket follow-up skipped: ${to}`,
    );
    return;
  }
  const year = ticketYear(ticketType);
  const errors: string[] = [];

  try {
    await upsertTicketHolder(resend, {
      email: to,
      name,
      ticketType,
      year,
      test,
      source,
    });
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  // The one-week-out email is 2026 logistics; 2027 buyers hear from us later.
  if (year === 2026)
    try {
      const source = await readEmail("one-week-out");
      if (source == null) throw new Error("one-week-out email not found");
      const { subject, html } = renderOneWeekOutEmail(
        source,
        splitName(name).firstName,
      );
      const { error } = await retryRateLimited(() =>
        resend.emails.send(
          { from: FROM, to, replyTo: [CORE], subject, html },
          { idempotencyKey: `one-week-out/${paymentId}` },
        ),
      );
      if (error) throw new Error(`Resend send failed: ${error.message}`);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }

  if (!errors.length) return;
  const err = new Error(errors.join("; "));
  console.error(`[${source}] ticket follow-up failed:`, err);
  await reportError({
    source,
    summary:
      "Ticket follow-up (Resend contact + one-week-out email) failed (the ticket itself is fine)",
    details: { Buyer: to, Payment: paymentId },
    error: err,
    mention: false,
  });
}
