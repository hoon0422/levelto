import { describe, expect, it } from "vitest";
import { buildEndpoints, swapEndpoints } from "./endpoints";

const DEFAULT_ORIGIN = {
  name: "Your location",
  address: null,
  location: { lat: 43.6709, lng: -79.3857 },
};

describe("buildEndpoints", () => {
  const place = { name: "Toronto Reference Library", location: { lat: 43.6719, lng: -79.386 } };
  it("starts at the origin and ends at the selected place", () => {
    const e = buildEndpoints(DEFAULT_ORIGIN, null, place, "789 Yonge St, Toronto");
    expect(e.origin).toEqual(DEFAULT_ORIGIN);
    expect(e.destination).toEqual({
      name: place.name,
      address: "789 Yonge St, Toronto",
      location: place.location,
    });
  });
  it("allows a destination without an address while details load", () => {
    expect(buildEndpoints(DEFAULT_ORIGIN, null, place, null).destination.address).toBeNull();
  });
  it("prefers a picked destination over the selected place", () => {
    const picked = { name: "Daon Cafe", address: "1 A St", location: { lat: 43.67, lng: -79.39 } };
    expect(buildEndpoints(DEFAULT_ORIGIN, picked, place, null).destination).toBe(picked);
  });
});

describe("swapEndpoints", () => {
  it("exchanges start and destination, and swapping twice restores the trip", () => {
    const trip = {
      origin: DEFAULT_ORIGIN,
      destination: { name: "Daon Cafe", address: "1 A St", location: { lat: 43.67, lng: -79.39 } },
    };
    const swapped = swapEndpoints(trip);
    expect(swapped.origin).toBe(trip.destination);
    expect(swapped.destination).toBe(trip.origin);
    expect(swapEndpoints(swapped)).toEqual(trip);
  });
});
