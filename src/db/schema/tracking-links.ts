import { boolean, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { timestamps } from "./auth";

// Short links served at /go/{slug}, made at /backstage/links.
export const trackingLinks = pgTable("tracking_links", {
  id: uuid().primaryKey().defaultRandom(),
  // Always lowercase; printed on posters, so never edited.
  slug: text().notNull().unique(),
  destination: text().notNull(),
  source: text().notNull(),
  medium: text().notNull(),
  campaign: text().notNull(),
  placement: text().notNull(),
  internalName: text().notNull().default(""),
  // A name, not an account: links outlive accounts and some predate them.
  createdBy: text().notNull().default(""),
  // Off still redirects, just without UTMs.
  active: boolean().notNull().default(true),
  template: boolean().notNull().default(false),
  ...timestamps,
});
