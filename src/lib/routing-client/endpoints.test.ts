import { describe, expect, it } from "vitest";
import { ORIGIN_LABEL, buildEndpoints } from "./endpoints";

describe("buildEndpoints", () => {
  const origin = { lat: 43.6709, lng: -79.3857 };
  const place = { name: "Toronto Reference Library", location: { lat: 43.6719, lng: -79.386 } };
  it("starts at the origin and ends at the selected place", () => {
    const e = buildEndpoints(origin, place, "789 Yonge St, Toronto");
    expect(e.origin).toEqual({ name: ORIGIN_LABEL, address: null, location: origin });
    expect(e.destination).toEqual({
      name: place.name,
      address: "789 Yonge St, Toronto",
      location: place.location,
    });
  });
  it("allows a destination without an address while details load", () => {
    expect(buildEndpoints(origin, place, null).destination.address).toBeNull();
  });
});
