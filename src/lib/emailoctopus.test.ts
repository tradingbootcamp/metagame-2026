import { afterEach, beforeEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  EMAILOCTOPUS_API_KEY: "key" as string | undefined,
}));
vi.mock("@/env", () => ({ env }));

import { subscribe, subscribeIfNew, unsubscribe } from "./emailoctopus";

const fetchMock = vi.fn();
beforeEach(() => {
  env.EMAILOCTOPUS_API_KEY = "key";
  fetchMock.mockReset().mockImplementation(async () => Response.json({}));
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers({ now: new Date("2026-12-29T06:00:00Z"), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const body = () => JSON.parse(fetchMock.mock.lastCall?.[1].body);

it("adds or updates the contact the way the Zap does", async () => {
  expect(await subscribe({ email: "ada@x.test", name: "Ada" })).toBe(true);
  expect(fetchMock.mock.lastCall?.[1].method).toBe("PUT");
  expect(body()).toEqual({
    email_address: "ada@x.test",
    fields: { FullName: "Ada", OptInAt: "2026-12-29" },
    tags: { "metagame-interest": true },
    status: "subscribed",
  });
});

it("leaves an existing name alone when none is given", async () => {
  await subscribe({ email: "ada@x.test" });
  expect(body().fields).toEqual({ OptInAt: "2026-12-29" });
});

it("throws when refused, tries a stall again, and does nothing without a key", async () => {
  fetchMock.mockResolvedValueOnce(new Response("bad email", { status: 422 }));
  await expect(subscribe({ email: "ada@x" })).rejects.toThrow("422: bad email");
  fetchMock.mockRejectedValueOnce(new Error("stalled"));
  expect(await subscribe({ email: "ada@x.test" })).toBe(true);
  fetchMock.mockClear();
  env.EMAILOCTOPUS_API_KEY = undefined;
  expect(await subscribe({ email: "ada@x.test" })).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("adds a new contact, and leaves one it already has alone", async () => {
  expect(await subscribeIfNew({ email: "ada@x.test", name: "Ada" })).toBe(
    "added",
  );
  expect(fetchMock.mock.lastCall?.[1].method).toBe("POST");
  expect(body()).toEqual({
    email_address: "ada@x.test",
    fields: { FullName: "Ada", OptInAt: "2026-12-29" },
    tags: ["metagame-interest"],
    status: "subscribed",
  });
  fetchMock
    .mockClear()
    .mockResolvedValueOnce(new Response("", { status: 409 }));
  expect(await subscribeIfNew({ email: "ada@x.test" })).toBe("known");
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("doesn't repeat an add that may have landed", async () => {
  fetchMock.mockRejectedValue(new Error("stalled"));
  await expect(subscribeIfNew({ email: "ada@x.test" })).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("unsubscribes without touching anything else", async () => {
  expect(await unsubscribe("ada@x.test")).toBe(true);
  expect(fetchMock.mock.lastCall?.[1].method).toBe("PUT");
  expect(body()).toEqual({
    email_address: "ada@x.test",
    status: "unsubscribed",
  });
});
