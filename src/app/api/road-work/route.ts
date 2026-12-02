import { NextResponse } from "next/server";
import { parseWorkZones } from "@/lib/routing/road-work";

export const dynamic = "force-dynamic";

/** City of Toronto Open Data: road restrictions, updated through the day. */
const FEED_URL = "https://secure.toronto.ca/opendata/cart/road_restrictions/v3?format=json";
const TTL_MS = 10 * 60 * 1000;

// Held per server instance: the feed is a few MB, over the 2 MB limit of Next's data cache.
let cached: { at: number; feed: unknown } | null = null;

export async function GET() {
  try {
    const now = Date.now();
    if (!cached || now - cached.at > TTL_MS) {
      const res = await fetch(FEED_URL, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`feed answered ${res.status}`);
      const feed: unknown = await res.json();
      parseWorkZones(feed, now); // reject a broken feed before keeping it
      cached = { at: now, feed };
    }
    return NextResponse.json({ zones: parseWorkZones(cached.feed, now) });
  } catch (e) {
    console.error("road work feed unavailable", e);
    return NextResponse.json(
      { error: { code: "UPSTREAM", message: "Road work data is unavailable." } },
      { status: 502 },
    );
  }
}
