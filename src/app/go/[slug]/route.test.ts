import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findTrackingLink: vi.fn(),
  reportErrorOnce: vi.fn(async () => {}),
}));
vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: (task: () => unknown) => void task(),
}));
vi.mock("@/lib/error-report", () => ({
  reportErrorOnce: mocks.reportErrorOnce,
}));
vi.mock("@/lib/tracking-link-store", () => ({
  findTrackingLink: mocks.findTrackingLink,
}));

import { GET } from "./route";

const visit = () =>
  GET(new Request("https://metagame.games/go/partiful"), {
    params: Promise.resolve({ slug: "partiful" }),
  });

describe("/go when the lookup fails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.findTrackingLink.mockRejectedValue(new Error("timed out"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("sends the visitor to the homepage and reports it in production", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const res = await visit();
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/");
    expect(mocks.reportErrorOnce).toHaveBeenCalledWith(
      "go-lookup",
      expect.objectContaining({ details: { Link: "/go/partiful" } }),
    );
  });

  it("stays quiet outside production", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await visit()).status).toBe(302);
    expect(mocks.reportErrorOnce).not.toHaveBeenCalled();
  });
});
