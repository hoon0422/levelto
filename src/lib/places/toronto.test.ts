import { describe, expect, it } from "vitest";
import { isInToronto, isInTorontoBounds } from "./toronto";

describe("isInTorontoBounds", () => {
  it("accepts coordinates inside Toronto and rejects distant coordinates", () => {
    expect(isInTorontoBounds({ lat: 43.6709, lng: -79.3857 })).toBe(true); // Bloor-Yonge
    expect(isInTorontoBounds({ lat: 43.7764, lng: -79.2578 })).toBe(true); // Scarborough
    expect(isInTorontoBounds({ lat: 45.4215, lng: -75.6972 })).toBe(false); // Ottawa
    expect(isInTorontoBounds({ lat: 48.8584, lng: 2.2945 })).toBe(false); // Paris
  });
});

describe("isInToronto", () => {
  it("accepts Toronto and former boroughs via addressComponents", () => {
    expect(
      isInToronto({
        location: { lat: 43.6452, lng: -79.3806 },
        addressComponents: [{ longText: "Toronto", shortText: "Toronto", types: ["locality"] }],
      }),
    ).toBe(true);

    expect(
      isInToronto({
        location: { lat: 43.7764, lng: -79.2578 },
        addressComponents: [
          { longText: "Scarborough", types: ["sublocality_level_1"] },
          { longText: "Toronto", types: ["locality"] },
        ],
      }),
    ).toBe(true);

    expect(
      isInToronto({
        location: { lat: 43.7254, lng: -79.4522 },
        addressComponents: [{ longText: "North York", types: ["locality"] }],
      }),
    ).toBe(true);
  });

  it("rejects GTA municipalities that fall inside the rectangular bbox corners", () => {
    // Pearson Airport (Mississauga) lies inside the SW/W corner of TORONTO_BOUNDS
    expect(
      isInToronto({
        location: { lat: 43.6777, lng: -79.6248 },
        addressComponents: [
          { longText: "Mississauga", types: ["locality"] },
          { longText: "Regional Municipality of Peel", types: ["administrative_area_level_2"] },
        ],
        formattedAddress: "6301 Silver Dart Dr, Mississauga, ON L5P 1B2, Canada",
      }),
    ).toBe(false);

    // Vaughan Mills lies inside the NW corner of TORONTO_BOUNDS
    expect(
      isInToronto({
        location: { lat: 43.8255, lng: -79.5381 },
        addressComponents: [
          { longText: "Vaughan", types: ["locality"] },
          { longText: "Regional Municipality of York", types: ["administrative_area_level_2"] },
        ],
        formattedAddress: "1 Bass Pro Mills Dr, Vaughan, ON L4K 5W4, Canada",
      }),
    ).toBe(false);

    // Markham just north of Steeles
    expect(
      isInToronto({
        location: { lat: 43.845, lng: -79.35 },
        addressComponents: [{ longText: "Markham", types: ["locality"] }],
      }),
    ).toBe(false);
  });

  it("falls back to formattedAddress when addressComponents are absent", () => {
    expect(
      isInToronto({
        location: { lat: 43.66, lng: -79.38 },
        formattedAddress: "475 Yonge St, Toronto, ON M4Y 1X7, Canada",
      }),
    ).toBe(true);

    expect(
      isInToronto({
        location: { lat: 43.7764, lng: -79.2578 },
        formattedAddress: "300 Borough Dr, Scarborough, ON M1P 4P5, Canada",
      }),
    ).toBe(true);

    expect(
      isInToronto({
        location: { lat: 43.6777, lng: -79.6248 },
        formattedAddress: "6301 Silver Dart Dr, Mississauga, ON L5P 1B2, Canada",
      }),
    ).toBe(false);
  });
});
