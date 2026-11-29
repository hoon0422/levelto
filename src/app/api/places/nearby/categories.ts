import { z } from "zod";

/** Google Places API (New) Table A primary types searched for each UI category. */
export const CATEGORY_TYPES = {
  restaurant: ["restaurant"],
  cafe: ["cafe", "coffee_shop"],
  public: ["library", "community_center", "city_hall", "post_office", "pharmacy"],
  grocery: ["supermarket", "grocery_store", "convenience_store"],
  pharmacy: ["pharmacy"],
  library: ["library"],
  transit: [
    "subway_station",
    "transit_station",
    "train_station",
    "light_rail_station",
    "bus_station",
    "bus_stop",
  ],
  // Google has no washroom dataset beyond places typed public_bathroom; accessibility is mostly unknown.
  washroom: ["public_bathroom"],
} as const;

export const categorySchema = z.enum([
  "restaurant",
  "cafe",
  "public",
  "grocery",
  "pharmacy",
  "library",
  "transit",
  "washroom",
]);
export type PlaceCategory = z.infer<typeof categorySchema>;

export const CATEGORY_LABEL: Record<PlaceCategory, string> = {
  restaurant: "Restaurants",
  cafe: "Cafes",
  public: "Public places",
  grocery: "Groceries",
  pharmacy: "Pharmacies",
  library: "Libraries",
  transit: "Transit",
  washroom: "Washrooms",
};
