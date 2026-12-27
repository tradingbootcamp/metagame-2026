import { SPONSOR_FORM_URL, VOLUNTEER_FORM_PATH } from "@/v2/lib/links";

// Short links: /go/{slug} → Destination with the row's UTMs appended. Rows live
// in Postgres (tracking-link-store.ts) and are managed at /backstage/links. This
// half has no server imports, so the form can use it too.

export type TrackingLink = {
  id: string;
  slug: string;
  destination: string;
  source: string;
  medium: string;
  campaign: string;
  placement: string;
  internalName: string;
  createdBy: string;
  createdAt: string;
  active: boolean;
  template: boolean;
};

export type NewTrackingLink = Omit<
  TrackingLink,
  "id" | "createdAt" | "active" | "template"
>;

/** Everything but the slug, which is already printed and posted. */
export type LinkEdit = Omit<NewTrackingLink, "slug" | "createdBy"> &
  Pick<TrackingLink, "active" | "template">;

export const GO_PREFIX = "/go/";

export { PROMO_PARAM, promoCode } from "@/lib/promo-code";

// Open fields take a typed value as well as the ones on offer. Values are stored as typed ("Puzzle World")
// and only slugified when the redirect writes the utm_* params.
export const UTM_SELECT_FIELDS = [
  "source",
  "medium",
  "campaign",
  "placement",
] as const;
export type UtmSelectField = (typeof UTM_SELECT_FIELDS)[number];
export const OPEN_SELECTS: ReadonlySet<UtmSelectField> = new Set([
  "source",
  "medium",
  "placement",
]);
export type LinkOptions = Record<UtmSelectField, string[]>;
export const UTM_VALUE_MAX = 100;

/** The option whose spelling matches case-insensitively, else the value as typed. */
export function snapToOption(
  value: string,
  options: readonly string[],
): string {
  const needle = value.trim().toLowerCase();
  return options.find((o) => o.toLowerCase() === needle) ?? value.trim();
}

/** Preselected when it's on offer; otherwise the first choice wins. */
export const PREFERRED_CAMPAIGN = "metagame-2026";
export function defaultCampaign(options: LinkOptions): string {
  return options.campaign.includes(PREFERRED_CAMPAIGN)
    ? PREFERRED_CAMPAIGN
    : (options.campaign[0] ?? "");
}

/** Destinations offered in the form; anything else goes through "Custom URL". */
export const SITE_PAGES = [
  { path: "/", label: "Homepage" },
  { path: "/#tickets", label: "Tickets" },
  { path: "/#speakers", label: "Speakers" },
  { path: "/#faq", label: "FAQ" },
  { path: SPONSOR_FORM_URL, label: "Sponsor form" },
  { path: "/childcare", label: "Childcare" },
  { path: "/team", label: "Team" },
  { path: "/last-year", label: "Last year" },
  { path: VOLUNTEER_FORM_PATH, label: "Volunteer form" },
] as const;

export const sitePageUrl = (origin: string, path: string) =>
  `${origin.replace(/\/$/, "")}${path}`;

/** The SITE_PAGES path a saved destination corresponds to, if any. */
export function matchSitePage(
  destination: string,
  origin: string,
): string | null {
  const page = SITE_PAGES.find(
    (p) => sitePageUrl(origin, p.path) === destination,
  );
  return page?.path ?? null;
}

const SLUG_MIN = 3;
const SLUG_MAX = 48;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const UTM_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
];

/** Lowercased, whitespace → hyphens, runs collapsed. Doesn't drop other characters — see `validateSlug`. */
export function normalizeSlug(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, "-").replace(/-{2,}/g, "-");
}

export function validateSlug(slug: string): string | null {
  if (slug.length < SLUG_MIN || slug.length > SLUG_MAX)
    return `Short name must be ${SLUG_MIN}–${SLUG_MAX} characters.`;
  if (!SLUG_RE.test(slug))
    return "Short name can only use lowercase letters, digits, and hyphens (not at the ends).";
  return null;
}

/** Display text → URL-safe token: "Puzzle World" → "puzzle-world". Underscores survive for utm values. */
export function slugify(input: string): string {
  return normalizeSlug(input)
    .replace(/[^a-z0-9_-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Short name from a placement, stepping past ones already in use: puzzle-world, puzzle-world-2, … */
export function suggestSlug(seed: string, taken: ReadonlySet<string>): string {
  const base = slugify(seed).replace(/_/g, "-").slice(0, SLUG_MAX);
  if (!base) return "";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base.slice(0, SLUG_MAX - String(n).length - 1)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** Only https on the site's own origin, and never back into /go/. */
export function isAllowedDestination(
  destination: string,
  siteOrigin: string,
): boolean {
  let url: URL;
  let site: URL;
  try {
    url = new URL(destination);
    site = new URL(siteOrigin);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
    return false;
  if (url.host !== site.host) return false;
  if (
    url.pathname === GO_PREFIX.slice(0, -1) ||
    url.pathname.startsWith(GO_PREFIX)
  )
    return false;
  return true;
}

export type LinkFields = Omit<NewTrackingLink, "createdBy">;
export type LinkProblem = { field: string; error: string };

const hostOf = (origin: string) => {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
};

/**
 * Validation shared by the /backstage/links form and the JSON API, so the two
 * can't drift. `raw` is FormData entries or a JSON body; a blank campaign
 * takes the default. The slug still needs its taken-check.
 */
export function parseLinkFields(
  raw: Record<string, unknown>,
  options: LinkOptions,
  origin: string,
): { ok: true; fields: LinkFields } | ({ ok: false } & LinkProblem) {
  const str = (key: string) => {
    const v = raw[key];
    return typeof v === "string" ? v.trim() : "";
  };
  const destination = str("destination");
  if (!isAllowedDestination(destination, origin)) {
    return {
      ok: false,
      field: "destination",
      error: `Destination must be an https link on ${hostOf(origin)}.`,
    };
  }
  const utm = {} as Record<UtmSelectField, string>;
  for (const field of UTM_SELECT_FIELDS) {
    const given = str(field);
    const value =
      field === "campaign" && !given
        ? defaultCampaign(options)
        : snapToOption(given, options[field]);
    if (!value) return { ok: false, field, error: "Required." };
    if (value.length > UTM_VALUE_MAX)
      return {
        ok: false,
        field,
        error: `At most ${UTM_VALUE_MAX} characters.`,
      };
    if (!OPEN_SELECTS.has(field) && !options[field].includes(value))
      return { ok: false, field, error: `Pick a ${field} from the list.` };
    utm[field] = value;
  }
  const slug = normalizeSlug(str("slug"));
  if (!slug) return { ok: false, field: "slug", error: "Required." };
  const slugProblem = validateSlug(slug);
  if (slugProblem) return { ok: false, field: "slug", error: slugProblem };
  return {
    ok: true,
    fields: {
      slug,
      destination,
      ...utm,
      internalName: str("internalName").slice(0, 120),
    },
  };
}

/** Destination with this link's UTMs, replacing any it already carried. Other params and the fragment survive. */
export function buildDestinationUrl(
  link: Pick<
    TrackingLink,
    "destination" | "slug" | "source" | "medium" | "campaign" | "placement"
  >,
): string {
  const url = new URL(link.destination);
  for (const key of UTM_PARAMS) url.searchParams.delete(key);
  url.searchParams.set("utm_source", slugify(link.source));
  url.searchParams.set("utm_medium", slugify(link.medium));
  url.searchParams.set("utm_campaign", link.campaign);
  if (link.placement)
    url.searchParams.set("utm_content", slugify(link.placement));
  url.searchParams.set("utm_term", link.slug);
  return url.toString();
}

export function shortUrl(siteOrigin: string, slug: string): string {
  return `${siteOrigin.replace(/\/$/, "")}${GO_PREFIX}${slug}`;
}
