import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tasks: [] as Promise<void>[],
  recordSignup: vi.fn(),
  reportError: vi.fn(),
  logSignup: vi.fn(),
  subscribe: vi.fn(),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => Promise<void>) => mocks.tasks.push(task()),
}));
vi.mock("@/lib/throttle", () => ({ throttled: async () => null }));
vi.mock("@/lib/airtable", () => ({ recordSignup: mocks.recordSignup }));
vi.mock("@/lib/emailoctopus", () => ({ subscribe: mocks.subscribe }));
vi.mock("@/lib/error-report", () => ({ reportError: mocks.reportError }));

vi.mock("@/lib/signup-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/signup-log")>()),
  logSignup: mocks.logSignup,
}));

import { airtableFetchPatient } from "@/lib/airtable-config";
import { POST } from "./route";

const submit = (body: object) =>
  POST(
    new Request("https://x.test/api/signup", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.tasks.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("answers while Airtable is still thinking, and waits its turn per email", async () => {
  let finish = () => {};
  mocks.recordSignup.mockResolvedValue({ stored: true });
  mocks.recordSignup.mockImplementationOnce(
    () => new Promise((done) => (finish = () => done({ stored: true }))),
  );
  const first = await submit({ email: " ada@x.test ", name: "Ada" });
  expect(first.status).toBe(200);
  const followup = await submit({
    email: "ada@x.test",
    interests: ["speaking", "nonsense"],
  });
  expect(followup.status).toBe(200);
  await submit({ email: "bob@x.test" });
  await mocks.tasks[2];
  expect(mocks.recordSignup.mock.calls.map(([email]) => email)).toEqual([
    "ada@x.test",
    "bob@x.test",
  ]);

  finish();
  await Promise.all(mocks.tasks);
  expect(mocks.recordSignup).toHaveBeenLastCalledWith(
    "ada@x.test",
    {
      name: undefined,
      interests: ["speaking"],
      notes: undefined,
      rejoin: true,
    },
    airtableFetchPatient,
  );
  expect(mocks.reportError).not.toHaveBeenCalled();
});

it("reports everything needed to add the person when Airtable never answers", async () => {
  mocks.recordSignup.mockRejectedValue(new Error("timed out"));
  await submit({ email: "ada@x.test", name: "Ada", notes: "Hi" });
  await Promise.all(mocks.tasks);
  expect(mocks.reportError).toHaveBeenCalledOnce();
  expect(mocks.reportError.mock.calls[0][0].details).toEqual({
    Email: "ada@x.test",
    Name: "Ada",
    Interests: "",
    Notes: "Hi",
  });
});

it("refuses a bad email", async () => {
  expect((await submit({ email: "nope" })).status).toBe(400);
  expect(mocks.tasks).toHaveLength(0);
});

it("logs the signup before answering, then updates that message", async () => {
  mocks.logSignup.mockResolvedValue("42");
  mocks.recordSignup.mockResolvedValueOnce({ stored: true });
  await submit({ email: "ada@x.test" });
  expect(mocks.logSignup.mock.calls[0]).toEqual([
    "⏳ **Mailing-list signup:** ada@x.test",
  ]);
  await Promise.all(mocks.tasks);
  expect(mocks.logSignup).toHaveBeenLastCalledWith(
    expect.stringMatching(/^✅/),
    "42",
  );

  mocks.recordSignup.mockRejectedValueOnce(new Error("timed out"));
  await submit({ email: "bob@x.test" });
  await Promise.all(mocks.tasks);
  expect(mocks.logSignup).toHaveBeenLastCalledWith(
    expect.stringMatching(/^❌/),
    "42",
  );
});

it.each([
  { list: true, airtable: true, icon: "✅", alerts: 0 },
  { list: true, airtable: false, icon: "⚠️", alerts: 1, mention: false },
  { list: false, airtable: true, icon: "⚠️", alerts: 1, mention: false },
  { list: false, airtable: false, icon: "❌", alerts: 1, mention: true },
])(
  "always answers ok, and pings only if nothing took it (list $list, Airtable $airtable)",
  async ({ list, airtable, icon, alerts, mention }) => {
    if (list) mocks.subscribe.mockResolvedValue(true);
    else mocks.subscribe.mockRejectedValue(new Error("no list"));
    if (airtable) mocks.recordSignup.mockResolvedValue({ stored: true });
    else mocks.recordSignup.mockRejectedValue(new Error("no Airtable"));
    expect((await submit({ email: "ada@x.test", name: "Ada" })).status).toBe(
      200,
    );
    expect(mocks.subscribe).toHaveBeenCalledOnce();
    await Promise.all(mocks.tasks);
    expect(mocks.logSignup.mock.lastCall?.[0].startsWith(icon)).toBe(true);
    expect(mocks.reportError).toHaveBeenCalledTimes(alerts);
    if (alerts)
      expect(mocks.reportError.mock.calls[0][0].mention).toBe(mention);
  },
);
