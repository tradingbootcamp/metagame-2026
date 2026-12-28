import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// Mailing-list form submissions, saved here before they're copied to Airtable.
export const signups = pgTable("signups", {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull(),
  name: text(),
  interests: text()
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  notes: text(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  // Null until Airtable has it.
  copiedAt: timestamp({ withTimezone: true }),
  // Set while a request is copying the row, so two can't overwrite each other.
  claimedUntil: timestamp({ withTimezone: true }),
});
