import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerEnv } from "@/lib/env";
import { createQuota } from "@/lib/google/quota";
import { openStatusText } from "@/lib/google/hours";
import { dedupeStops } from "@/lib/places/dedupeTransit";
import { isInToronto } from "@/lib/places/toronto";
import { CATEGORY_TYPES, categorySchema } from "./categories";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  category: categorySchema,
  origin: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  radiusM: z.number().positive().max(5000),
});

// rating, userRatingCount and currentOpeningHours put this call in the Nearby Search Enterprise SKU
// (1,000 free requests per month). Paul approved this tier for the hackathon demo.
const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.location",
  "places.formattedAddress",
  "places.accessibilityOptions",
  "places.primaryTypeDisplayName",
  "places.currentOpeningHours",
  "places.rating",
  "places.userRatingCount",
].join(",");
// 30/day and 900/month, both under the 1,000 free requests.
const takeQuota = createQuota(30, 900);

type GooglePlace = {
  id: string;
  displayName?: { text?: string };
  location?: { latitude: number; longitude: number };
  formattedAddress?: string;
  accessibilityOptions?: {
    wheelchairAccessibleEntrance?: boolean;
    wheelchairAccessibleRestroom?: boolean;
    wheelchairAccessibleSeating?: boolean;
    wheelchairAccessibleParking?: boolean;
  };
  primaryTypeDisplayName?: { text?: string };
  currentOpeningHours?: { openNow?: boolean; nextOpenTime?: string; nextCloseTime?: string };
  rating?: number;
  userRatingCount?: number;
};

const err = (status: number, code: string, message: string) =>
  NextResponse.json({ error: { code, message } }, { status });

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return err(
      400,
      "INVALID_REQUEST",
      "Expected { category, origin: {lat, lng}, radiusM <= 5000 }.",
    );

  const key = getServerEnv().GOOGLE_MAPS_SERVER_API_KEY;
  if (!key) return err(503, "NOT_CONFIGURED", "Place search is not configured on this server.");
  if (!takeQuota())
    return err(429, "DAILY_LIMIT", "Daily place search limit reached. Try again tomorrow.");

  const { origin, radiusM, category } = parsed.data;
  let res: Response;
  try {
    res = await fetch("https://places.googleapis.com/v1/places:searchNearby", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": FIELD_MASK,
      },
      body: JSON.stringify({
        includedPrimaryTypes: CATEGORY_TYPES[category],
        maxResultCount: 20,
        locationRestriction: {
          circle: { center: { latitude: origin.lat, longitude: origin.lng }, radius: radiusM },
        },
      }),
      cache: "no-store", // Places terms: never cache or store responses.
    });
  } catch {
    return err(502, "UPSTREAM_UNREACHABLE", "Could not reach Google Places.");
  }

  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    console.error("places:searchNearby failed", res.status, detail?.error?.message);
    return err(502, "UPSTREAM_ERROR", `Google Places returned ${res.status}.`);
  }

  const data = (await res.json()) as { places?: GooglePlace[] };
  const places = (data.places ?? []).flatMap((p) => {
    if (!p.location) return [];
    const location = { lat: p.location.latitude, lng: p.location.longitude };
    if (!isInToronto({ location, formattedAddress: p.formattedAddress })) return [];
    return [
      {
        id: p.id,
        name: p.displayName?.text ?? "Unnamed place",
        location,
        // Missing field means "no info" (null), not false.
        entrance: p.accessibilityOptions?.wheelchairAccessibleEntrance ?? null,
        washroom: p.accessibilityOptions?.wheelchairAccessibleRestroom ?? null,
        seating: p.accessibilityOptions?.wheelchairAccessibleSeating ?? null,
        parking: p.accessibilityOptions?.wheelchairAccessibleParking ?? null,
        // Street line only, e.g. "475 Yonge St".
        address: (p.formattedAddress ?? "").split(",")[0],
        typeLabel: p.primaryTypeDisplayName?.text ?? null,
        openText: openStatusText(p.currentOpeningHours),
        rating: p.rating ?? null,
        ratingCount: p.userRatingCount ?? null,
      },
    ];
  });
  return NextResponse.json({ places: category === "transit" ? dedupeStops(places) : places });
}
