// One-time copy of Airtable's "Tracking Links" table into tracking_links. The
// production deploy runs it between migrating and going live, so /go never sees
// an empty table. It does nothing once the table has rows. Delete this and its
// workflow step after the first deploy that runs it.
import { neon } from "@neondatabase/serverless";
import { routeLocalDatabase } from "../src/db/local-endpoint.mjs";
import { loadDbEnv } from "./lib/db-env.mjs";

const AIRTABLE = process.env.AIRTABLE_URL ?? "https://api.airtable.com";
const TABLE = `${AIRTABLE}/v0/appROpPV6XUP4CSqX/tblcujqHGF3UeD4wU`;
const TRIES = 3;

const log = (message) => console.log(`[import-links] ${message}`);
const dryRun = process.argv.includes("--dry-run");

async function readPage(offset) {
  const params = new URLSearchParams({ pageSize: "100" });
  if (offset) params.set("offset", offset);
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${TABLE}?${params}`, {
        headers: { Authorization: `Bearer ${process.env.AIRTABLE_API_KEY}` },
        // Airtable can take a while to answer after a quiet spell.
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`Airtable responded ${res.status}`);
      return await res.json();
    } catch (error) {
      if (attempt === TRIES) throw error;
      log(`try ${attempt} failed (${error.message}); trying again`);
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
}

async function readLinks() {
  const records = [];
  let offset;
  do {
    const page = await readPage(offset);
    records.push(...page.records);
    offset = page.offset;
  } while (offset);

  const links = records.map(({ createdTime, fields }) => ({
    slug: (fields.Slug ?? "").trim().toLowerCase(),
    destination: fields.Destination ?? "",
    source: fields.Source ?? "",
    medium: fields.Medium ?? "",
    campaign: fields.Campaign ?? "",
    placement: fields.Placement ?? "",
    internal_name: fields["Internal Name"] ?? "",
    created_by: fields["Created By"] ?? "",
    active: fields.Active === true,
    template: fields.Template === true,
    created_at: createdTime,
  }));
  // Numbers, not names: this log is public.
  const broken = links.filter((link) => !link.slug || !link.destination).length;
  const repeated = links.length - new Set(links.map((l) => l.slug)).size;
  if (!links.length || broken || repeated)
    throw new Error(
      `${links.length} links, ${broken} without a slug or destination, ${repeated} repeated; fix them in Airtable first`,
    );
  return links;
}

if (dryRun) {
  log(`${(await readLinks()).length} links ready to copy`);
  process.exit(0);
}

loadDbEnv({ production: true });
const url = process.env.DATABASE_URL;
if (!url) {
  log("DATABASE_URL not set, skipping");
  process.exit(0);
}
routeLocalDatabase(url);
const sql = neon(url);

const [{ n }] = await sql.query(
  "select count(*)::int as n from tracking_links",
);
if (n > 0) {
  log(`already has ${n} links, nothing to do`);
  process.exit(0);
}

const links = await readLinks();
// One statement, so it's all of them or none.
const inserted = await sql.query(
  `insert into tracking_links (slug, destination, source, medium, campaign,
     placement, internal_name, created_by, active, template, created_at)
   select slug, destination, source, medium, campaign,
     placement, internal_name, created_by, active, template, created_at
   from json_populate_recordset(null::tracking_links, $1::json)
   returning id`,
  [JSON.stringify(links)],
);
log(`copied ${inserted.length} links`);
