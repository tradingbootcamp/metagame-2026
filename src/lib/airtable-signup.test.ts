import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/env", () => ({ env: { AIRTABLE_API_KEY: "key" } }));

import { recordSignup } from "./airtable";

const send = vi.fn();
const written = () =>
  JSON.parse(send.mock.lastCall?.[1].body).records[0].fields;
beforeEach(() => {
  send
    .mockReset()
    .mockImplementation(async () => Response.json({ records: [] }));
});

it("clears an earlier unsubscribe when someone asks to join", async () => {
  await recordSignup("ada@x.test", { rejoin: true }, send);
  expect(written().Unsubscribe).toBe(false);
});

it("never touches it otherwise, so a purchase can't undo an unsubscribe", async () => {
  await recordSignup("ada@x.test", { name: "Ada" }, send);
  expect(written()).not.toHaveProperty("Unsubscribe");
});
