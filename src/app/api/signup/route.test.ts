import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: { CRON_SECRET: "secret" as string | undefined },
  after: vi.fn(),
  saveSignup: vi.fn(),
  copySignups: vi.fn(),
  retrySignups: vi.fn(),
  recordSignup: vi.fn(),
  reportError: vi.fn(),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: mocks.after,
}));
vi.mock("@/env", () => ({ env: mocks.env }));
vi.mock("@/lib/throttle", () => ({ throttled: async () => null }));
vi.mock("@/lib/signup-store", () => ({
  saveSignup: mocks.saveSignup,
  copySignups: mocks.copySignups,
  retrySignups: mocks.retrySignups,
}));
vi.mock("@/lib/airtable", () => ({ recordSignup: mocks.recordSignup }));
vi.mock("@/lib/error-report", () => ({ reportError: mocks.reportError }));

import { POST } from "./route";
import { GET } from "./retry/route";

const submit = () =>
  POST(
    new Request("https://x.test/api/signup", {
      method: "POST",
      body: JSON.stringify({
        email: " ada@x.test ",
        name: "Ada",
        interests: ["speaking", "nonsense"],
      }),
    }),
  );
const cron = (auth?: string) =>
  GET(
    new Request("https://x.test/api/signup/retry", {
      headers: auth ? { authorization: auth } : {},
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.CRON_SECRET = "secret";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("answers once the signup is saved, and copies it afterwards", async () => {
  mocks.copySignups.mockRejectedValue(new Error("Airtable is down"));
  const res = await submit();
  expect(res.status).toBe(200);
  expect(mocks.saveSignup).toHaveBeenCalledWith({
    email: "ada@x.test",
    name: "Ada",
    interests: ["speaking"],
    notes: undefined,
  });
  expect(mocks.copySignups).not.toHaveBeenCalled();
  await mocks.after.mock.calls[0][0]();
  expect(mocks.copySignups).toHaveBeenCalledOnce();
  expect(mocks.reportError).not.toHaveBeenCalled();
});

it("goes straight to Airtable when the database is down", async () => {
  mocks.saveSignup.mockRejectedValue(new Error("no database"));
  mocks.recordSignup.mockResolvedValue({ stored: true });
  expect((await submit()).status).toBe(200);
  expect(mocks.recordSignup).toHaveBeenCalledWith("ada@x.test", {
    name: "Ada",
    interests: ["speaking"],
    notes: undefined,
  });
});

it("fails and alerts only when both are down", async () => {
  mocks.saveSignup.mockRejectedValue(new Error("no database"));
  mocks.recordSignup.mockRejectedValue(new Error("no Airtable"));
  expect((await submit()).status).toBe(500);
  expect(mocks.reportError).toHaveBeenCalledOnce();
});

it("retries only for the cron's secret", async () => {
  mocks.retrySignups.mockResolvedValue({ copied: 1, failed: 0, overdue: 0 });
  expect((await cron()).status).toBe(401);
  expect((await cron("Bearer nope")).status).toBe(401);
  mocks.env.CRON_SECRET = undefined;
  expect((await cron("Bearer undefined")).status).toBe(401);
  expect(mocks.retrySignups).not.toHaveBeenCalled();
  mocks.env.CRON_SECRET = "secret";
  expect((await cron("Bearer secret")).status).toBe(200);
});
