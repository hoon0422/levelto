import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerEnv } from "@/lib/env";
import { createQuota } from "@/lib/google/quota";
import { rankSearchPlaces } from "@/lib/places/searchRanking";
import { capSuggestions } from "@/lib/places/suggestions";
import { isInToronto, TORONTO_BOUNDS, type AddressComponent } from "@/lib/places/toronto";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  query: z.string().trim().min(3).max(80),
  origin: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
});

// Text Search Pro SKU (all fields below are Pro): 5,000 free requests per month.
const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.location",
  "places.accessibilityOptions",
  "places.primaryType",
  "places.types",
  "places.addressComponents",
].join(",");
// 150/day x 31 = 4,650 and 4,500/month, both under the 5,000 free requests.
const takeQuota = createQuota(150, 4500);

type GooglePlace = {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  accessibilityOptions?: {
    wheelchairAccessibleEntrance?: boolean;
    wheelchairAccessibleRestroom?: boolean;
  };
  primaryType?: string;
  types?: string[];
  addressComponents?: AddressComponent[];
};

const err = (status: number, code: string, message: string) =>
  NextResponse.json({ error: { code, message } }, { status });

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return err(400, "INVALID_REQUEST", "Expected { query (3 to 80 chars), origin: {lat, lng} }.");

  const key = getServerEnv().GOOGLE_MAPS_SERVER_API_KEY;
  if (!key) return err(503, "NOT_CONFIGURED", "Place search is not configured on this server.");
  if (!takeQuota())
    return err(429, "DAILY_LIMIT", "Search suggestions are paused to stay within the free limit.");

  const { origin, query } = parsed.data;
  let res: Response;
  try {
    res = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": FIELD_MASK,
      },
      body: JSON.stringify({
        textQuery: query,
        maxResultCount: 20, // filtered to Toronto, ranked, and capped to 10; the Pro price is per request
        languageCode: "en",
        regionCode: "CA",
        locationRestriction: { rectangle: TORONTO_BOUNDS },
      }),
      cache: "no-store", // Places terms: never cache or store responses.
    });
  } catch {
    return err(502, "UPSTREAM_UNREACHABLE", "Could not reach Google Places.");
  }

  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    console.error("places:searchText failed", res.status, detail?.error?.message);
    return err(502, "UPSTREAM_ERROR", `Google Places returned ${res.status}.`);
  }

  const data = (await res.json()) as { places?: GooglePlace[] };
  const candidates = (data.places ?? []).flatMap((p) => {
    if (!p.location) return [];
    const location = { lat: p.location.latitude, lng: p.location.longitude };
    if (
      !isInToronto({
        location,
        addressComponents: p.addressComponents,
        formattedAddress: p.formattedAddress,
      })
    ) {
      return [];
    }
    return [
      {
        id: p.id,
        name: p.displayName?.text ?? "Unnamed place",
        // Figma shows the street line only, e.g. "475 Yonge St".
        address: (p.formattedAddress ?? "").split(",")[0],
        location,
        // Missing field means "no info" (null), not false.
        entrance: p.accessibilityOptions?.wheelchairAccessibleEntrance ?? null,
        washroom: p.accessibilityOptions?.wheelchairAccessibleRestroom ?? null,
        primaryType: p.primaryType,
        types: p.types,
      },
    ];
  });
  const places = capSuggestions(rankSearchPlaces(candidates, { query, origin })).map(
    ({ id, name, address, location, entrance, washroom }) => ({
      id,
      name,
      address,
      location,
      entrance,
      washroom,
    }),
  );
  return NextResponse.json({ places });
}
