import { afterEach, describe, expect, it, vi } from "vitest";
import { tracedFetch } from "./airtable-trace";

const URL_WITH_EMAIL =
  "https://api.airtable.com/v0/appX/tblY?filterByFormula=a%40b.test";

function logged() {
  const warn = vi.mocked(console.warn);
  return warn.mock.calls.map(([, json]) => JSON.parse(json as string));
}

describe("tracedFetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("says nothing about a quick call", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", async () => new Response("ok"));
    expect(await (await tracedFetch(URL_WITH_EMAIL)).text()).toBe("ok");
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("logs a failure with the table but not the query, and rethrows", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const failure = new DOMException("too slow", "TimeoutError");
    vi.stubGlobal("fetch", async () => {
      throw failure;
    });
    await expect(tracedFetch(URL_WITH_EMAIL)).rejects.toBe(failure);
    expect(logged()).toMatchObject([
      { outcome: "TimeoutError", method: "GET", table: "tblY", steps: {} },
    ]);
    expect(JSON.stringify(logged())).not.toContain("b.test");
  });

  it("records how far a stalled connection got", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // Reserved address: nothing answers.
    await expect(
      tracedFetch("https://192.0.2.1/v0/appX/tblY", {
        signal: AbortSignal.timeout(300),
      }),
    ).rejects.toThrow();
    const [{ steps }] = logged();
    expect(steps.tried).toEqual(["192.0.2.1"]);
    expect(steps).not.toHaveProperty("tcp");
  });
});
