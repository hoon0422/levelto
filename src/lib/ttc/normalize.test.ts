import { describe, expect, it } from "vitest";
import {
  areStationNamesEquivalent,
  extractRouteShortNameCandidates,
  getStationNameAliases,
  normalizeStopName,
  tokenizeStopName,
} from "./normalize";

describe("normalizeStopName", () => {
  it("lowercases, strips station/platform suffixes, unifies & to and, and converts punctuation to spaces", () => {
    expect(normalizeStopName("Union Station")).toBe("union");
    expect(normalizeStopName("Union Subway Station")).toBe("union");
    expect(normalizeStopName("Union Station - Northbound Platform Towards Finch")).toBe("union");
    expect(
      normalizeStopName("Union Station - Northbound Platform Towards Vaughan Metropolitan Centre"),
    ).toBe("union");
    expect(normalizeStopName("Bloor-Yonge Station")).toBe("bloor yonge");
    expect(normalizeStopName("St. George Station")).toBe("st george");
    expect(normalizeStopName("Aga Khan Park & Museum")).toBe("aga khan park and museum");
    expect(normalizeStopName("Finch Station - Southbound Platform")).toBe("finch");
    expect(normalizeStopName("Spadina Station - Subway Platform")).toBe("spadina");
    expect(normalizeStopName("Spadina Station - Line 1 Northbound Platform")).toBe("spadina");
    expect(normalizeStopName("Queen's Park Station")).toBe("queen s park");
  });
});

describe("station aliases", () => {
  it("expands official TTC alias pairs bidirectionally without false positives", () => {
    expect(areStationNamesEquivalent("Dundas Station", "TMU Station")).toBe(true);
    expect(areStationNamesEquivalent("TMU", "Dundas")).toBe(true);

    expect(areStationNamesEquivalent("Eglinton West Station", "Cedarvale Station")).toBe(true);
    expect(areStationNamesEquivalent("Cedarvale", "Eglinton West")).toBe(true);

    expect(areStationNamesEquivalent("Bloor Station", "Bloor-Yonge Station")).toBe(true);
    expect(areStationNamesEquivalent("Yonge Station", "Bloor-Yonge Station")).toBe(true);
    expect(areStationNamesEquivalent("Bloor", "Yonge")).toBe(true);
    expect(areStationNamesEquivalent("Bloor Station", "Yonge Station")).toBe(true);
    expect(areStationNamesEquivalent("Bloor-Yonge", "Bloor")).toBe(true);
    expect(areStationNamesEquivalent("Bloor-Yonge", "Yonge")).toBe(true);

    expect(areStationNamesEquivalent("Sheppard Station", "Sheppard-Yonge Station")).toBe(true);
    expect(areStationNamesEquivalent("Sheppard-Yonge", "Sheppard")).toBe(true);
    expect(areStationNamesEquivalent("Sheppard West Station", "Sheppard-Yonge Station")).toBe(
      false,
    );

    expect(areStationNamesEquivalent("St. George Station", "Saint George Station")).toBe(true);
    expect(areStationNamesEquivalent("Saint George", "St George")).toBe(true);

    expect(areStationNamesEquivalent("Finch", "Jane and Finch")).toBe(false);
    expect(areStationNamesEquivalent("Museum", "Aga Khan Park & Museum")).toBe(false);

    expect(getStationNameAliases("Bloor-Yonge Station")).toEqual(
      expect.arrayContaining(["bloor yonge", "bloor", "yonge"]),
    );
  });
});

describe("extractRouteShortNameCandidates", () => {
  it("extracts uppercase shortName, strips branch suffixes, and parses Line <N> or leading numbers", () => {
    expect(extractRouteShortNameCandidates({ shortName: "504A", name: "504 King" })).toEqual([
      "504A",
      "504",
    ]);
    expect(
      extractRouteShortNameCandidates({ shortName: "Line 1", name: "Line 1 (Yonge-University)" }),
    ).toEqual(["LINE 1", "1"]);
    expect(extractRouteShortNameCandidates({ name: "Line 2 (Bloor-Danforth)" })).toEqual(["2"]);
    expect(extractRouteShortNameCandidates({ name: "32C Eglinton West" })).toEqual(["32C", "32"]);
    expect(
      extractRouteShortNameCandidates({ shortName: " 929 ", name: "929 Dufferin Express" }),
    ).toEqual(["929"]);
    expect(extractRouteShortNameCandidates({})).toEqual([]);
  });

  it("tokenizes normalized stop names into non-empty words", () => {
    expect(tokenizeStopName("Bloor-Yonge Station")).toEqual(["bloor", "yonge"]);
    expect(tokenizeStopName("")).toEqual([]);
  });
});
