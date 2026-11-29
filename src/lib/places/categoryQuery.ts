import type { PlaceCategory } from "@/app/api/places/nearby/categories";

// Typed words that mean a whole category (answered by the nearby search, not by text search).
const CATEGORY_WORDS: { category: PlaceCategory; label: string; words: string[] }[] = [
  { category: "cafe", label: "Cafés", words: ["cafe", "cafes", "coffee"] },
  { category: "restaurant", label: "Restaurants", words: ["restaurant", "restaurants", "food"] },
  { category: "pharmacy", label: "Pharmacies", words: ["pharmacy", "pharmacies", "drugstore"] },
  { category: "library", label: "Libraries", words: ["library", "libraries"] },
  {
    category: "washroom",
    label: "Washrooms",
    words: ["washroom", "washrooms", "restroom", "restrooms", "toilet", "toilets"],
  },
  { category: "transit", label: "Transit", words: ["transit", "subway", "bus", "station"] },
];

// What may follow the category word and still mean "close to me".
const FILLERS = ["near me", "nearby", "near by", "around me", "close to me", "around here"];

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * "cafe", "cafes", "coffee near me" and the half-typed "caf" or "cafe nea" all mean the same
 * category search, so they give the same places as the Cafés tile.
 */
export function categoryFor(q: string) {
  const [head = "", ...rest] = strip(q.trim()).split(/\s+/);
  const tail = rest.join(" ");
  if (head.length < 2) return undefined;
  if (tail && !FILLERS.some((f) => f.startsWith(tail))) return undefined;
  return CATEGORY_WORDS.find((c) => c.words.some((w) => (tail ? w === head : w.startsWith(head))));
}
