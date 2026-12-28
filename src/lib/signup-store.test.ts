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
  recordSignup: vi.fn(),
  reportError: vi.fn(),
}));
vi.mock("@/db", () => ({ getDb: () => db, schema }));
vi.mock("@/lib/airtable", () => ({ recordSignup: mocks.recordSignup }));
vi.mock("@/lib/error-report", () => ({ reportError: mocks.reportError }));

const { copySignups, retrySignups, saveSignup } =
  await import("./signup-store");

const { signups } = schema;
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);
const waiting = async () =>
  (await db.select().from(signups)).filter((r) => !r.copiedAt).length;

beforeAll(() => migrate(db, { migrationsFolder: "drizzle" }));
beforeEach(async () => {
  await db.delete(signups);
  mocks.recordSignup.mockReset().mockResolvedValue({ stored: true });
  mocks.reportError.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => client.close());

it("copies a saved signup once", async () => {
  await saveSignup({ email: "ada@x.test", name: "Ada", interests: [] });
  expect(await copySignups()).toMatchObject({ copied: 1, failed: 0 });
  expect(await copySignups()).toMatchObject({ copied: 0, failed: 0 });
  expect(mocks.recordSignup.mock.calls).toEqual([
    ["ada@x.test", { name: "Ada", interests: [], notes: undefined }],
  ]);
});

it("merges an email's waiting rows, the newest answer winning", async () => {
  await db.insert(signups).values([
    {
      email: "ada@x.test",
      name: "Ada L",
      interests: ["speaking"],
      notes: "Hi",
      createdAt: at(1),
    },
    {
      email: "ada@x.test",
      name: "Ada",
      interests: ["volunteering"],
      createdAt: at(2),
    },
  ]);
  expect(await copySignups()).toMatchObject({ copied: 2 });
  expect(mocks.recordSignup.mock.calls).toEqual([
    [
      "ada@x.test",
      { name: "Ada L", interests: ["volunteering", "speaking"], notes: "Hi" },
    ],
  ]);
});

it("keeps a signup Airtable refused, and still copies the others", async () => {
  await db.insert(signups).values([
    { email: "bad@x.test", createdAt: at(2) },
    { email: "ada@x.test", createdAt: at(1) },
  ]);
  mocks.recordSignup.mockRejectedValueOnce(new Error("stalled"));
  expect(await copySignups()).toMatchObject({ copied: 1, failed: 1 });
  expect(await waiting()).toBe(1);

  await db.update(signups).set({ claimedUntil: at(1) });
  expect(await copySignups()).toMatchObject({ copied: 1, failed: 0 });
  expect(await waiting()).toBe(0);
});

it("never copies one email twice at once, and picks up a row added meanwhile", async () => {
  let finish = () => {};
  mocks.recordSignup.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ stored: true });
      }),
  );
  await saveSignup({ email: "ada@x.test", interests: [] });
  const first = copySignups();
  await vi.waitFor(() => expect(mocks.recordSignup).toHaveBeenCalledOnce());

  await saveSignup({ email: "ada@x.test", interests: ["speaking"] });
  expect(await copySignups()).toMatchObject({ copied: 0, failed: 0 });
  expect(mocks.recordSignup).toHaveBeenCalledOnce();

  finish();
  expect(await first).toMatchObject({ copied: 2 });
  expect(mocks.recordSignup.mock.calls[1][1]).toMatchObject({
    interests: ["speaking"],
  });
});

it("alerts only once a signup has waited too long, without the email", async () => {
  mocks.recordSignup.mockRejectedValue(new Error("down"));
  await db.insert(signups).values({ email: "ada@x.test", createdAt: at(5) });
  expect(await retrySignups()).toMatchObject({ failed: 1, overdue: 0 });
  expect(mocks.reportError).not.toHaveBeenCalled();

  await db.update(signups).set({ createdAt: at(40), claimedUntil: null });
  expect(await retrySignups()).toMatchObject({ failed: 1, overdue: 1 });
  expect(mocks.reportError).toHaveBeenCalledOnce();
  expect(JSON.stringify(mocks.reportError.mock.calls)).not.toContain("ada@");
});
