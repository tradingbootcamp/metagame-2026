import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tasks: [] as Promise<void>[],
  recordSignup: vi.fn(),
  signupCreatedAt: vi.fn(),
  subscribeIfNew: vi.fn(),
  reportError: vi.fn(),
}));
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => mocks.tasks.push(task()),
}));
vi.mock("@/lib/airtable", () => ({
  recordSignup: mocks.recordSignup,
  signupCreatedAt: mocks.signupCreatedAt,
}));
vi.mock("@/lib/emailoctopus", () => ({
  subscribeIfNew: mocks.subscribeIfNew,
}));
vi.mock("@/lib/error-report", () => ({ reportError: mocks.reportError }));

import { airtableFetchPatient } from "@/lib/airtable-config";
import { addBuyerToMailingList } from "./buyer-mailing-list";

const add = (test = false) =>
  addBuyerToMailingList({
    email: "ada@x.test",
    name: "Ada",
    test,
    source: "Stripe webhook",
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.tasks.length = 0;
  mocks.signupCreatedAt.mockResolvedValue(null);
  mocks.recordSignup.mockResolvedValue({ stored: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("adds a new buyer without waiting for Airtable", async () => {
  mocks.subscribeIfNew.mockResolvedValue("added");
  let fail: (err: Error) => void = () => {};
  mocks.recordSignup.mockReturnValue(
    new Promise((_, reject) => (fail = reject)),
  );
  expect(await add()).toBe(true);
  expect(mocks.recordSignup).toHaveBeenCalledWith(
    "ada@x.test",
    { name: "Ada" },
    airtableFetchPatient,
  );
  fail(new Error("timed out"));
  await Promise.all(mocks.tasks);
  expect(mocks.reportError).toHaveBeenCalledOnce();
});

it("leaves anyone EmailOctopus knows alone", async () => {
  mocks.subscribeIfNew.mockResolvedValue("known");
  expect(await add()).toBe(false);
  expect(mocks.recordSignup).not.toHaveBeenCalled();
});

it("goes through Airtable when EmailOctopus fails", async () => {
  mocks.subscribeIfNew.mockRejectedValue(new Error("down"));
  expect(await add()).toBe(true);
  expect(mocks.recordSignup).toHaveBeenCalledOnce();
  mocks.signupCreatedAt.mockResolvedValue(new Date());
  expect(await add()).toBe(false);
  expect(mocks.recordSignup).toHaveBeenCalledOnce();
});

it("keeps test purchases off the real list", async () => {
  expect(await add(true)).toBe(true);
  expect(mocks.subscribeIfNew).not.toHaveBeenCalled();
  expect(mocks.recordSignup).toHaveBeenCalledWith("ada@x.test", {
    name: "Ada",
    test: true,
  });
});
