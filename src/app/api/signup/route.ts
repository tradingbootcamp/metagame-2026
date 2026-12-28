import { after, NextResponse } from "next/server";
import { recordSignup } from "@/lib/airtable";
import { reportError } from "@/lib/error-report";
import { isInterestValue } from "@/lib/interests";
import { copySignups, saveSignup, type Signup } from "@/lib/signup-store";
import { throttled } from "@/lib/throttle";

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

  const signup = {
    email: email.trim(),
    name: trimmedName || undefined,
    interests: validInterests,
    notes: trimmedNotes || undefined,
  };
  try {
    await saveSignup(signup);
  } catch (err) {
    console.error("[signup] database save failed, trying Airtable:", err);
    return straightToAirtable(signup, err);
  }
  after(async () => {
    try {
      await copySignups();
    } catch (err) {
      console.error("[signup] copy failed, the hourly retry has it:", err);
    }
  });
  return NextResponse.json({ ok: true, stored: true });
}

// The database is down or missing (local dev), so Airtable is the only copy.
async function straightToAirtable(signup: Signup, databaseError: unknown) {
  const { email, ...fields } = signup;
  try {
    const result = await recordSignup(email, fields);
    if (!result.stored && process.env.NODE_ENV === "production") {
      throw new Error("Airtable is not configured", { cause: databaseError });
    }
    return NextResponse.json({ ok: true, stored: result.stored });
  } catch (err) {
    console.error("[signup] failed to store email:", err);
    await reportError({
      source: "Mailing-list signup",
      summary:
        "Neither our database nor Airtable took the signup; the person saw an error",
      details: { Email: email },
      error: err,
    });
    return NextResponse.json(
      { error: "Failed to save signup" },
      { status: 500 },
    );
  }
}
