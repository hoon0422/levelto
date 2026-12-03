import { NextResponse } from "next/server";
import { z } from "zod";
import { queryGoogleTransit } from "@/lib/google/routes";
import { TRANSIT_ROUTING_PREFERENCES, TRANSIT_TRAVEL_MODES } from "@/lib/routing";
import { enrichTransitItineraries } from "@/lib/ttc";

export const dynamic = "force-dynamic";

const latLngSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

const bodySchema = z
  .object({
    origin: latLngSchema,
    destination: latLngSchema,
    departureTime: z.iso.datetime({ offset: true }).optional(),
    arrivalTime: z.iso.datetime({ offset: true }).optional(),
    routingPreference: z.enum(TRANSIT_ROUTING_PREFERENCES).optional(),
    allowedTravelModes: z.array(z.enum(TRANSIT_TRAVEL_MODES)).optional(),
  })
  .refine((data) => !(data.departureTime !== undefined && data.arrivalTime !== undefined), {
    message: "Specify either departureTime or arrivalTime, not both.",
  });

const err = (status: number, code: string, message: string) =>
  NextResponse.json({ error: { code, message } }, { status });

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return err(
      400,
      "INVALID_REQUEST",
      "Expected { origin: {lat, lng}, destination: {lat, lng} } and at most one of departureTime or arrivalTime.",
    );
  }

  const result = await queryGoogleTransit(parsed.data);
  if (result.status !== "OK") {
    return err(result.httpStatus, result.code, result.message);
  }

  let itineraries = result.itineraries;
  try {
    itineraries = await enrichTransitItineraries(result.itineraries);
  } catch (enrichError) {
    console.error(
      "ttc:enrichTransitItineraries failed, falling back to unenriched itineraries",
      enrichError,
    );
  }

  return NextResponse.json({ itineraries }, { headers: { "Cache-Control": "no-store" } });
}
