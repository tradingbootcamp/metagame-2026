import "server-only";
import { desc, eq } from "drizzle-orm";
import { revalidateTag, unstable_cache } from "next/cache";
import { getDb, schema } from "@/db";
import { env } from "@/env";
import { airtableConfig, airtableFetch } from "@/lib/airtable-config";
import {
  PREFERRED_CAMPAIGN,
  UTM_SELECT_FIELDS,
  type LinkEdit,
  type LinkOptions,
  type NewTrackingLink,
  type TrackingLink,
  type UtmSelectField,
} from "@/lib/tracking-links";

const { trackingLinks } = schema;

const LINKS_TAG = "tracking-links";

const toLink = (row: typeof trackingLinks.$inferSelect): TrackingLink => ({
  id: row.id,
  slug: row.slug,
  destination: row.destination,
  source: row.source,
  medium: row.medium,
  campaign: row.campaign,
  placement: row.placement,
  internalName: row.internalName,
  createdBy: row.createdBy,
  createdAt: row.createdAt.toISOString(),
  active: row.active,
  template: row.template,
});

/**
 * Every link, newest first. Cached until one changes, so /go rarely wakes the
 * database. Changes made by hand in SQL show up on the next deploy.
 */
export const listTrackingLinks = unstable_cache(
  async (): Promise<TrackingLink[]> =>
    (
      await getDb()
        .select()
        .from(trackingLinks)
        .orderBy(desc(trackingLinks.createdAt))
    ).map(toLink),
  [
    "tracking-links",
    env.DATABASE_URL ? new URL(env.DATABASE_URL).host : "",
    process.env.VERCEL_DEPLOYMENT_ID ?? "",
  ],
  {
    tags: [LINKS_TAG],
    revalidate: process.env.NODE_ENV === "production" ? false : 5,
  },
);

export async function findTrackingLink(
  slug: string,
): Promise<TrackingLink | null> {
  const links = await listTrackingLinks();
  return links.find((link) => link.slug === slug) ?? null;
}

/** Null when the slug is already taken. */
export async function createTrackingLink(
  link: NewTrackingLink,
): Promise<TrackingLink | null> {
  const [row] = await getDb()
    .insert(trackingLinks)
    .values(link)
    .onConflictDoNothing({ target: trackingLinks.slug })
    .returning();
  // Even when taken: the cached list may be what missed it.
  revalidateTag(LINKS_TAG, { expire: 0 });
  return row ? toLink(row) : null;
}

/** Null when there's no such link. */
export async function updateTrackingLink(
  slug: string,
  edit: LinkEdit,
): Promise<TrackingLink | null> {
  const [row] = await getDb()
    .update(trackingLinks)
    .set(edit)
    .where(eq(trackingLinks.slug, slug))
    .returning();
  revalidateTag(LINKS_TAG, { expire: 0 });
  return row ? toLink(row) : null;
}

// --- Form suggestions ---

const FIELD_NAMES: Record<UtmSelectField, string> = {
  source: "Source",
  medium: "Medium",
  campaign: "Campaign",
  placement: "Placement",
};
const SUGGESTIONS_TTL_SECONDS = 300;
const CRM_NAME_FIELD = "Server Name";

async function airtableJson(path: string): Promise<unknown> {
  const res = await airtableFetch(`https://api.airtable.com/v0/${path}`, {
    headers: { Authorization: `Bearer ${env.AIRTABLE_API_KEY}` },
    next: { revalidate: SUGGESTIONS_TTL_SECONDS },
  });
  if (!res.ok) throw new Error(`Airtable responded ${res.status}`);
  return res.json();
}

/** The old table's choice lists; new Discord servers come from the outreach CRM. */
async function airtableSuggestions(): Promise<LinkOptions> {
  const { baseId, trackingLinksTableId, discordOutreachTableId } =
    airtableConfig;
  const crmFields = new URLSearchParams({
    "fields[]": CRM_NAME_FIELD,
    pageSize: "100",
  });
  const [schemaBody, crmBody] = await Promise.all([
    airtableJson(`meta/bases/${baseId}/tables`),
    airtableJson(`${baseId}/${discordOutreachTableId}?${crmFields}`),
  ]);
  const { tables } = schemaBody as {
    tables: {
      id: string;
      fields: { name: string; options?: { choices?: { name: string }[] } }[];
    }[];
  };
  const table = tables.find((t) => t.id === trackingLinksTableId);
  const choices = (field: UtmSelectField) =>
    table?.fields
      .find((f) => f.name === FIELD_NAMES[field])
      ?.options?.choices?.map((c) => c.name) ?? [];
  const { records } = crmBody as {
    records: { fields: Record<string, unknown> }[];
  };
  const servers = records
    .map((r) => r.fields[CRM_NAME_FIELD])
    .filter((v): v is string => typeof v === "string" && v.trim() !== "");
  return {
    source: choices("source"),
    medium: choices("medium"),
    campaign: choices("campaign"),
    placement: [...choices("placement"), ...servers],
  };
}

/** What the form offers: values links already use, plus Airtable's when it answers. */
export async function loadLinkOptions(): Promise<LinkOptions> {
  const [links, suggested] = await Promise.all([
    listTrackingLinks(),
    env.AIRTABLE_API_KEY
      ? airtableSuggestions().catch((err) => {
          console.error("[links] Airtable suggestions unavailable:", err);
          return null;
        })
      : null,
  ]);
  const options = {} as LinkOptions;
  for (const field of UTM_SELECT_FIELDS) {
    const bySpelling = new Map<string, string>();
    for (const value of [
      ...(suggested?.[field] ?? []),
      ...(field === "campaign" ? [PREFERRED_CAMPAIGN] : []),
      ...links.map((link) => link[field]),
    ]) {
      const key = value.toLowerCase();
      if (value && !bySpelling.has(key)) bySpelling.set(key, value);
    }
    options[field] = [...bySpelling.values()];
  }
  return options;
}
