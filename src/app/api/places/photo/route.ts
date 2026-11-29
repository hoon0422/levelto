import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env";
import { createQuota } from "@/lib/google/quota";

export const dynamic = "force-dynamic";

// Place Details Photos SKU: 1,000 free requests per month. Same 30/day and 900/month cap as details.
const takeQuota = createQuota(30, 900);
const NAME = /^places\/[A-Za-z0-9_-]{10,200}\/photos\/[A-Za-z0-9_-]{10,1000}$/;

const err = (status: number, message: string) =>
  NextResponse.json({ error: { message } }, { status });

/** Proxies one Google place photo so the API key stays on the server. Nothing is stored. */
export async function GET(request: Request) {
  const name = new URL(request.url).searchParams.get("name") ?? "";
  if (!NAME.test(name)) return err(400, "Expected ?name=places/{id}/photos/{ref}.");

  const key = getServerEnv().GOOGLE_MAPS_SERVER_API_KEY;
  if (!key) return err(503, "Photos are not configured on this server.");
  if (!takeQuota()) return err(429, "Daily photo limit reached.");

  let res: Response;
  try {
    res = await fetch(`https://places.googleapis.com/v1/${name}/media?maxWidthPx=800`, {
      headers: { "X-Goog-Api-Key": key },
      cache: "no-store", // Places terms: never cache or store responses.
    });
  } catch {
    return err(502, "Could not reach Google Places.");
  }
  if (!res.ok) {
    console.error("places photo failed", res.status);
    return err(502, `Google Places returned ${res.status}.`);
  }
  return new Response(res.body, {
    headers: {
      "Content-Type": res.headers.get("Content-Type") ?? "image/jpeg",
      "Cache-Control": "no-store",
    },
  });
}
