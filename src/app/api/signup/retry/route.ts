import { env } from "@/env";
import { reportError } from "@/lib/error-report";
import { retrySignups } from "@/lib/signup-store";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Hourly Vercel cron: copies signups Airtable didn't take the first time. */
export async function GET(request: Request) {
  const secret = env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return Response.json(await retrySignups());
  } catch (err) {
    console.error("[signup retry]", err);
    await reportError({
      source: "Mailing-list signup",
      summary: "The hourly retry of signups waiting for Airtable failed",
      error: err,
      mention: false,
    });
    return Response.json({ error: "Retry failed" }, { status: 500 });
  }
}
