import { after, NextResponse } from "next/server";
import { reportErrorOnce } from "@/lib/error-report";
import {
  buildDestinationUrl,
  isAllowedDestination,
  PROMO_PARAM,
  promoCode,
} from "@/lib/tracking-links";
import { findTrackingLink } from "@/lib/tracking-link-store";
import { siteOrigin } from "@/lib/site-origin";

export const runtime = "nodejs";

const redirect = (to: string) =>
  NextResponse.redirect(to, {
    status: 302,
    headers: { "Cache-Control": "no-store" },
  });

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const origin = siteOrigin(request);
  const slug = (await params).slug.toLowerCase();
  const promo = promoCode(new URL(request.url).searchParams.get(PROMO_PARAM));

  let target = origin + "/";
  try {
    const link = await findTrackingLink(slug);
    if (link && isAllowedDestination(link.destination, origin)) {
      target = link.active ? buildDestinationUrl(link) : link.destination;
    }
  } catch (err) {
    console.error(`[go] lookup failed for ${slug}:`, err);
    if (process.env.VERCEL_ENV === "production") {
      // One key for every slug, so an outage doesn't post once per link.
      after(() =>
        reportErrorOnce("go-lookup", {
          source: "Short link",
          summary:
            "Couldn't look up a /go link; the visitor was sent to the homepage",
          details: { Link: `/go/${slug}` },
          error: err,
          mention: false,
        }),
      );
    }
  }
  if (promo) {
    const url = new URL(target);
    url.searchParams.set(PROMO_PARAM, promo);
    target = url.toString();
  }
  return redirect(target);
}
