import { after, NextResponse } from "next/server";
import { recordSignup } from "@/lib/airtable";
import { airtableFetchPatient } from "@/lib/airtable-config";
import { subscribe } from "@/lib/emailoctopus";
import { reportError } from "@/lib/error-report";
import { isInterestValue, type InterestValue } from "@/lib/interests";
import { formatSignup, logSignup, type SignupOutcome } from "@/lib/signup-log";
import { throttled } from "@/lib/throttle";

// Room for a slow read and a slow write, each tried twice for a minute.
export const maxDuration = 300;

export async function POST(request: Request) {
  let body: {
    email?: unknown;
    name?: unknown;
    interests?: unknown;
    notes?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const { email, name, interests, notes } = body;
  if (typeof email !== "string" || !email.includes("@")) {
    return NextResponse.json({ error: "Invalid email" }, { status: 400 });
  }
  const trimmedName = typeof name === "string" ? name.trim() : "";
  // Whitelist so client input can't typecast stray options into the table.
  const validInterests = Array.isArray(interests)
    ? interests.filter(isInterestValue)
    : [];
  const trimmedNotes = typeof notes === "string" ? notes.trim() : "";

  const limited = await throttled(request, "signup");
  if (limited) return limited;

  // Airtable can take longer than anyone will watch a form, so they get an
  // answer now and a failure goes to Discord with what's needed to add them.
  const signup = {
    email: email.trim(),
    name: trimmedName || undefined,
    interests: validInterests,
    notes: trimmedNotes || undefined,
  };
  // Before answering, so there's a record even if the server dies mid-save.
  const [messageId, list] = await Promise.all([
    logSignup(formatSignup(signup)),
    joinList(signup),
  ]);
  after(() => storeInTurn(signup, messageId, list));
  return NextResponse.json({ ok: true });
}

type Signup = {
  email: string;
  name?: string;
  interests: InterestValue[];
  notes?: string;
};

type ListResult = { list: SignupOutcome["list"]; error?: unknown };

// A failure isn't shown to the person: the Airtable row still gets them on the
// list through Zapier.
async function joinList(signup: Signup): Promise<ListResult> {
  try {
    return { list: (await subscribe(signup)) ? "added" : "off" };
  } catch (error) {
    console.error("[signup] EmailOctopus failed:", error);
    return { list: "failed", error };
  }
}

const storing = new Map<string, Promise<void>>();

// One at a time per email: each write replaces the row's interests, so the
// follow-up form could otherwise lose its answers to a slow first signup.
function storeInTurn(
  signup: Signup,
  messageId: string | null,
  joined: ListResult,
): Promise<void> {
  const turn = (storing.get(signup.email) ?? Promise.resolve())
    .then(() => store(signup, messageId, joined))
    .finally(() => {
      if (storing.get(signup.email) === turn) storing.delete(signup.email);
    });
  storing.set(signup.email, turn);
  return turn;
}

async function store(
  signup: Signup,
  messageId: string | null,
  { list, error: listError }: ListResult,
): Promise<void> {
  const { email, ...fields } = signup;
  const start = Date.now();
  let airtableError: unknown;
  try {
    const { stored } = await recordSignup(
      email,
      { ...fields, rejoin: true },
      airtableFetchPatient,
    );
    if (!stored) {
      if (process.env.NODE_ENV !== "production") return;
      throw new Error("Airtable is not configured");
    }
  } catch (err) {
    console.error("[signup] failed to store email:", err);
    airtableError = err;
  }
  const airtable = airtableError ? "failed" : "saved";
  await logSignup(
    formatSignup(signup, { list, airtable, ms: Date.now() - start }),
    messageId,
  );
  if (!airtableError && !listError) return;

  const lost = airtableError && list !== "added";
  await reportError({
    source: "Mailing-list signup",
    summary: lost
      ? "The signup wasn't saved, but the person was told they're on the list. Add them by hand"
      : airtableError
        ? "They're on the mailing list, but Airtable didn't take the signup"
        : "EmailOctopus didn't take the signup. It's in Airtable, so check that Zapier adds them",
    details: {
      Email: email,
      Name: fields.name,
      Interests: fields.interests.join(", "),
      Notes: fields.notes,
    },
    error: airtableError ?? listError,
    mention: Boolean(lost),
  });
}
