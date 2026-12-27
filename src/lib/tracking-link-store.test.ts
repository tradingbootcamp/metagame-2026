import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import * as schema from "@/db/schema";

const client = new PGlite();
const db = drizzle({ client, schema, casing: "snake_case" });
const mocks = vi.hoisted(() => ({
  env: { AIRTABLE_API_KEY: undefined as string | undefined },
  revalidateTag: vi.fn(),
}));
vi.mock("@/db", () => ({ getDb: () => db, schema }));
vi.mock("@/env", () => ({ env: mocks.env }));
vi.mock("next/cache", () => ({
  unstable_cache: (load: unknown) => load,
  revalidateTag: mocks.revalidateTag,
}));

const {
  createTrackingLink,
  findTrackingLink,
  listTrackingLinks,
  loadLinkOptions,
  updateTrackingLink,
} = await import("./tracking-link-store");

const link = {
  slug: "puzzle-world",
  destination: "https://metagame.games/",
  source: "discord",
  medium: "social",
  campaign: "metagame-2026",
  placement: "Puzzle World",
  internalName: "Puzzle World · discord",
  createdBy: "Libi",
};

beforeAll(() => migrate(db, { migrationsFolder: "drizzle" }));
beforeEach(async () => {
  await db.delete(schema.trackingLinks);
  mocks.env.AIRTABLE_API_KEY = undefined;
  mocks.revalidateTag.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
afterAll(() => client.close());

it("creates a link that can then be found, and clears the cache", async () => {
  const created = await createTrackingLink(link);
  expect(created).toMatchObject({ ...link, active: true, template: false });
  expect(mocks.revalidateTag).toHaveBeenCalledWith("tracking-links", {
    expire: 0,
  });
  expect(await findTrackingLink("puzzle-world")).toEqual(created);
  expect(await findTrackingLink("nope")).toBeNull();
});

it("refuses a taken slug and leaves the first link alone", async () => {
  await createTrackingLink(link);
  const second = { ...link, destination: "https://metagame.games/team" };
  expect(await createTrackingLink(second)).toBeNull();
  expect(await listTrackingLinks()).toMatchObject([link]);
});

it("edits a link in place and clears the cache", async () => {
  const created = await createTrackingLink(link);
  mocks.revalidateTag.mockClear();
  const { slug, createdBy, ...fields } = link;
  const edit = {
    ...fields,
    destination: "https://metagame.games/team",
    active: false,
    template: true,
  };
  await updateTrackingLink(slug, edit);
  expect(await findTrackingLink(slug)).toEqual({
    ...created,
    ...edit,
    createdBy,
  });
  expect(mocks.revalidateTag).toHaveBeenCalledOnce();
  expect(await updateTrackingLink("nope", edit)).toBeNull();
});

it("offers the values links already use, without Airtable", async () => {
  await createTrackingLink({ ...link, campaign: "metagame-2027" });
  expect(await loadLinkOptions()).toEqual({
    source: ["discord"],
    medium: ["social"],
    campaign: ["metagame-2026", "metagame-2027"],
    placement: ["Puzzle World"],
  });
});

it("adds Airtable's suggestions, keeping one spelling of each", async () => {
  mocks.env.AIRTABLE_API_KEY = "key";
  await createTrackingLink(link);
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(
      url.includes("/meta/")
        ? {
            tables: [
              {
                id: "tblcujqHGF3UeD4wU",
                fields: [
                  {
                    name: "Source",
                    options: { choices: [{ name: "Discord" }] },
                  },
                ],
              },
            ],
          }
        : { records: [{ fields: { "Server Name": "Crosscord" } }] },
    ),
  );
  expect(await loadLinkOptions()).toMatchObject({
    source: ["Discord"],
    placement: ["Crosscord", "Puzzle World"],
  });
});

it("still offers what it knows when Airtable is down", async () => {
  mocks.env.AIRTABLE_API_KEY = "key";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async () => new Response("no", { status: 503 }));
  await createTrackingLink(link);
  expect((await loadLinkOptions()).source).toEqual(["discord"]);
});
