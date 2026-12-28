import { afterEach, expect, it, vi } from "vitest";
vi.mock("@/lib/tracking-link-store", () => ({
  listTrackingLinks: vi.fn(),
}));
import { listTrackingLinks } from "@/lib/tracking-link-store";
import type { TrackingLink } from "@/lib/tracking-links";
const berkeley = {
  slug: "berkeley",
  destination: "https://metagame.games/",
  source: "poster",
  medium: "print",
  campaign: "metagame-2026",
  placement: "Berkeley",
  active: true,
  template: false,
} as TrackingLink;
afterEach(() => vi.resetModules());
it("builds the catalog from tracking links once and shares concurrent reads", async () => {
  vi.mocked(listTrackingLinks).mockResolvedValue([berkeley]);
  const { loadPosterCatalog } = await import("./poster-catalog");
  const [catalog, concurrent] = await Promise.all([
    loadPosterCatalog(),
    loadPosterCatalog(),
  ]);
  expect(catalog).toEqual(concurrent);
  expect(catalog.map((item) => item.label)).toEqual(["Berkeley"]);
  expect(listTrackingLinks).toHaveBeenCalledTimes(1);
});
it("fails closed and retries after Airtable fails", async () => {
  vi.mocked(listTrackingLinks)
    .mockRejectedValueOnce(new Error("private error"))
    .mockResolvedValueOnce([]);
  const { loadPosterCatalog } = await import("./poster-catalog");
  await expect(loadPosterCatalog()).rejects.toThrow(
    "Poster catalog unavailable",
  );
  await expect(loadPosterCatalog()).resolves.toEqual([]);
});
