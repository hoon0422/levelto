import { expect, it } from "vitest";
import { capSuggestions, shouldShowWalkTime } from "./suggestions";

const r = (id: string, min: number) => ({ id, durationSec: min * 60 });

it("keeps distant places in ranked order and caps at 10", () => {
  const many = Array.from({ length: 14 }, (_, i) => r(String(i), i * 15));
  const out = capSuggestions(many);
  expect(out).toHaveLength(10);
  expect(out.map((x) => x.id)).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
});

it("only shows walk time when the upper range is within 60 minutes", () => {
  // 46 min x 1.3 = 59.8 stays, 47 min x 1.3 = 61.1 is hidden
  expect(shouldShowWalkTime(46 * 60)).toBe(true);
  expect(shouldShowWalkTime(47 * 60)).toBe(false);
});
