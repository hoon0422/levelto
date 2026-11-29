import { expect, it } from "vitest";
import { withinLimit } from "./suggestions";

const r = (id: string, min: number) => ({ id, durationSec: min * 60 });

it("keeps the ranked order and drops places whose upper time is over 30 minutes", () => {
  // 23 min x 1.3 = 29.9 stays, 24 min x 1.3 = 31.2 goes
  const out = withinLimit([r("a", 20), r("far", 72), r("b", 4), r("edge", 23), r("late", 24)]);
  expect(out.map((x) => x.id)).toEqual(["a", "b", "edge"]);
});

it("shows at most 10", () => {
  const many = Array.from({ length: 14 }, (_, i) => r(String(i), 5));
  expect(withinLimit(many)).toHaveLength(10);
});
