import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TileSource } from "@/lib/routing/types";
import { getSharedTileSource, resetSharedTileSource } from "./tileSource";

const source = { index: {}, getTile: async () => null } as unknown as TileSource;

describe("getSharedTileSource", () => {
  beforeEach(resetSharedTileSource);

  it("loads once and shares the result", async () => {
    const load = vi.fn(async () => source);
    const [a, b] = await Promise.all([getSharedTileSource(load), getSharedTileSource(load)]);
    expect(a).toBe(source);
    expect(b).toBe(source);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failed load", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(source);
    await expect(getSharedTileSource(load)).rejects.toThrow("offline");
    await expect(getSharedTileSource(load)).resolves.toBe(source);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
