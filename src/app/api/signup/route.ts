import { after, NextResponse } from "next/server";
import { recordSignup } from "@/lib/airtable";
import { airtableFetchPatient } from "@/lib/airtable-config";
import { reportError } from "@/lib/error-report";
import { isInterestValue, type InterestValue } from "@/lib/interests";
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
  after(() => storeInTurn(signup));
  return NextResponse.json({ ok: true });
}

type Signup = {
  email: string;
  name?: string;
  interests: InterestValue[];
  notes?: string;
};

const storing = new Map<string, Promise<void>>();

// One at a time per email: each write replaces the row's interests, so the
// follow-up form could otherwise lose its answers to a slow first signup.
function storeInTurn(signup: Signup): Promise<void> {
  const turn = (storing.get(signup.email) ?? Promise.resolve())
    .then(() => store(signup))
    .finally(() => {
      if (storing.get(signup.email) === turn) storing.delete(signup.email);
    });
  storing.set(signup.email, turn);
  return turn;
}

async function store({ email, ...fields }: Signup): Promise<void> {
  try {
    const { stored } = await recordSignup(email, fields, airtableFetchPatient);
    if (!stored && process.env.NODE_ENV === "production") {
      throw new Error("Airtable is not configured");
    }
  } catch (err) {
    console.error("[signup] failed to store email:", err);
    await reportError({
      source: "Mailing-list signup",
      summary:
        "Airtable didn't take the signup, but the person was told they're on the list. Add them by hand",
      details: {
        Email: email,
        Name: fields.name,
        Interests: fields.interests.join(", "),
        Notes: fields.notes,
      },
      error: err,
    });
  }
}
