import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerEnv } from "@/lib/env";
import { createQuota } from "@/lib/google/quota";
import { openStatusText } from "@/lib/google/hours";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{10,200}$/) });

// websiteUri, nationalPhoneNumber and currentOpeningHours put this call in the Place Details
// Enterprise SKU (1,000 free requests per month). Paul approved this tier for the hackathon demo.
// Whether requesting `photos` also changes the billed SKU is unconfirmed, so the cap stays low.
const FIELD_MASK = [
  "id",
  "displayName",
  "location",
  "formattedAddress",
  "accessibilityOptions",
  "primaryTypeDisplayName",
  "currentOpeningHours",
  "rating",
  "userRatingCount",
  "websiteUri",
  "nationalPhoneNumber",
  "photos.name",
  "photos.authorAttributions",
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
  websiteUri?: string;
  nationalPhoneNumber?: string;
  photos?: { name: string; authorAttributions?: { displayName?: string; uri?: string }[] }[];
};

const err = (status: number, code: string, message: string) =>
  NextResponse.json({ error: { code, message } }, { status });

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return err(400, "INVALID_REQUEST", "Expected { id }.");

  const key = getServerEnv().GOOGLE_MAPS_SERVER_API_KEY;
  if (!key) return err(503, "NOT_CONFIGURED", "Place details are not configured on this server.");
  if (!takeQuota())
    return err(429, "DAILY_LIMIT", "Daily place details limit reached. Try again tomorrow.");

  let res: Response;
  try {
    res = await fetch(`https://places.googleapis.com/v1/places/${parsed.data.id}`, {
      headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": FIELD_MASK },
      cache: "no-store", // Places terms: never cache or store responses.
    });
  } catch {
    return err(502, "UPSTREAM_UNREACHABLE", "Could not reach Google Places.");
  }
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    console.error("places details failed", res.status, detail?.error?.message);
    return err(502, "UPSTREAM_ERROR", `Google Places returned ${res.status}.`);
  }

  const p = (await res.json()) as GooglePlace;
  if (!p.location) return err(502, "UPSTREAM_ERROR", "Google returned a place without a location.");
  const photo = p.photos?.[0];
  const author = photo?.authorAttributions?.[0];
  return NextResponse.json({
    place: {
      id: p.id,
      name: p.displayName?.text ?? "Unnamed place",
      location: { lat: p.location.latitude, lng: p.location.longitude },
      // Missing field means "no info" (null), not false.
      entrance: p.accessibilityOptions?.wheelchairAccessibleEntrance ?? null,
      washroom: p.accessibilityOptions?.wheelchairAccessibleRestroom ?? null,
      seating: p.accessibilityOptions?.wheelchairAccessibleSeating ?? null,
      parking: p.accessibilityOptions?.wheelchairAccessibleParking ?? null,
      address: (p.formattedAddress ?? "").split(",")[0],
      fullAddress: p.formattedAddress ?? "",
      typeLabel: p.primaryTypeDisplayName?.text ?? null,
      openText: openStatusText(p.currentOpeningHours),
      rating: p.rating ?? null,
      ratingCount: p.userRatingCount ?? null,
      website: p.websiteUri ?? null,
      phone: p.nationalPhoneNumber ?? null,
      photo: photo ? { name: photo.name, author: author?.displayName ?? null } : null,
    },
  });
}
