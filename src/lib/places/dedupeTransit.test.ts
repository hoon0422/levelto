import { expect, it } from "vitest";
import { dedupeStops } from "./dedupeTransit";

const at = (lat: number) => ({ lat, lng: -79.3857 });

it("merges the same station listed twice and keeps the subway entry", () => {
  const out = dedupeStops([
    { name: "Bloor–Yonge Station", typeLabel: "Transit station", location: at(43.6709) },
    { name: "Bloor-Yonge", typeLabel: "Subway Station", location: at(43.671) },
    { name: "Bay", typeLabel: "Subway Station", location: at(43.67) },
  ]);
  expect(out.map((s) => s.name)).toEqual(["Bloor-Yonge", "Bay"]);
});

it("keeps stops with different names or far apart", () => {
  const out = dedupeStops([
    { name: "Bay St at Bloor St West", typeLabel: "Bus stop", location: at(43.67) },
    { name: "Bay", typeLabel: "Subway Station", location: at(43.67) },
    { name: "Bay", typeLabel: "Subway Station", location: at(43.7) },
  ]);
  expect(out).toHaveLength(3);
});
