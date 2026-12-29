import { afterEach, beforeEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  DISCORD_SIGNUPS_WEBHOOK_URL: undefined as string | undefined,
}));
vi.mock("@/env", () => ({ env }));

import { formatSignup, logSignup } from "./signup-log";

const fetchMock = vi.fn();
beforeEach(() => {
  env.DISCORD_SIGNUPS_WEBHOOK_URL = "https://discord.test/api/webhooks/1/tok";
  fetchMock
    .mockReset()
    .mockImplementation(async () => Response.json({ id: "42" }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllGlobals());

it("posts a signup, then updates the same message", async () => {
  const id = await logSignup("waiting");
  expect(id).toBe("42");
  await logSignup("saved", id);
  const calls = fetchMock.mock.calls.map(([url, init]) => [
    init.method,
    String(url),
    JSON.parse(init.body),
  ]);
  const quiet = { allowed_mentions: { parse: [] } };
  expect(calls).toEqual([
    [
      "POST",
      "https://discord.test/api/webhooks/1/tok?wait=true",
      { content: "waiting", ...quiet },
    ],
    [
      "PATCH",
      "https://discord.test/api/webhooks/1/tok/messages/42",
      { content: "saved", ...quiet },
    ],
  ]);
});

it("never fails the signup when Discord does, or isn't set up", async () => {
  fetchMock.mockResolvedValueOnce(new Response("slow down", { status: 429 }));
  expect(await logSignup("x")).toBeNull();
  fetchMock.mockRejectedValueOnce(new Error("offline"));
  expect(await logSignup("x")).toBeNull();
  env.DISCORD_SIGNUPS_WEBHOOK_URL = undefined;
  expect(await logSignup("x")).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("shows where the signup has got to", () => {
  const ada = { email: "ada@x.test", name: "Ada", interests: [] };
  expect(formatSignup(ada)).toBe(
    "⏳ **Mailing-list signup:** Ada · ada@x.test",
  );
  expect(formatSignup(ada, { saved: true, ms: 14_230 })).toBe(
    "✅ **Mailing-list signup:** Ada · ada@x.test\n-# Saved to Airtable in 14.2s",
  );
  expect(formatSignup(ada, { saved: false, ms: 9 })).toContain(
    "add them by hand",
  );
});

it("keeps what people typed to one plain, short line", () => {
  const text = formatSignup({
    email: "a@x.test",
    name: "**Bob**\n# hi [x](https://evil.test)",
    interests: ["speaking"],
    notes: "n".repeat(5000),
  });
  expect(text.split("\n")).toHaveLength(3);
  expect(text).toContain(
    "\\*\\*Bob\\*\\* \\# hi \\[x\\]\\(https\\://evil.test\\)",
  );
  expect(text.length).toBeLessThan(2000);
});
