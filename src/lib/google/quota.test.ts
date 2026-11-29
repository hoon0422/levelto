import { expect, it } from "vitest";
import { createQuota } from "./quota";

it("stops at the daily limit and resets the next day", () => {
  let t = new Date("2026-11-28T10:00:00Z");
  const take = createQuota(2, 100, () => t);
  expect([take(), take(), take()]).toEqual([true, true, false]);
  t = new Date("2026-11-29T10:00:00Z");
  expect(take()).toBe(true);
});

it("stops at the monthly limit even when the daily limit is not reached", () => {
  let t = new Date("2026-11-01T10:00:00Z");
  const take = createQuota(10, 3, () => t);
  expect([take(), take(), take()]).toEqual([true, true, true]);
  t = new Date("2026-11-02T10:00:00Z");
  expect(take()).toBe(false);
  t = new Date("2026-12-01T10:00:00Z");
  expect(take()).toBe(true);
});
