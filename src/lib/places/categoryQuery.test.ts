import { expect, it } from "vitest";
import { categoryFor } from "./categoryQuery";

it("treats cafe, cafes near me and half-typed forms as the same category", () => {
  for (const q of [
    "cafe",
    "Cafe",
    "cafes",
    "caf",
    "Café",
    "coffee",
    "cafe nea",
    "cafes near me",
    "cafe nearby",
  ])
    expect(categoryFor(q)?.category, q).toBe("cafe");
  expect(categoryFor("restaurants near me")?.category).toBe("restaurant");
});

it("maps the new category words, including half-typed forms", () => {
  const cases: [string, string][] = [
    ["pharmacy", "pharmacy"],
    ["pharmacies near me", "pharmacy"],
    ["drugstore", "pharmacy"],
    ["library", "library"],
    ["libraries", "library"],
    ["washroom", "washroom"],
    ["restroom nearby", "washroom"],
    ["toilet", "washroom"],
    ["transit", "transit"],
    ["subway", "transit"],
    ["bus", "transit"],
    ["station", "transit"],
  ];
  for (const [q, c] of cases) expect(categoryFor(q)?.category, q).toBe(c);
});

it("does not turn other text into a category", () => {
  for (const q of ["c", "cafe royal", "cafeteria downtown", "yonge st", "near me", "cafe far"])
    expect(categoryFor(q), q).toBeUndefined();
});
