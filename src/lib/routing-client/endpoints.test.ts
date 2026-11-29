import { describe, expect, it } from "vitest";
import {
  blankEndpoint,
  buildEndpoints,
  isBlank,
  moveStop,
  nearestRow,
  stopRows,
  swapEndpoints,
  withStops,
} from "./endpoints";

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
      via: [],
      destination: { name: "Daon Cafe", address: "1 A St", location: { lat: 43.67, lng: -79.39 } },
    };
    const swapped = swapEndpoints(trip);
    expect(swapped.origin).toBe(trip.destination);
    expect(swapped.destination).toBe(trip.origin);
    expect(swapEndpoints(swapped)).toEqual(trip);
  });
});

describe("stops", () => {
  const at = (name: string) => ({ name, address: null, location: { lat: 43.67, lng: -79.39 } });
  it("makes the last row the destination and the rows before it the stops", () => {
    const trip = withStops(DEFAULT_ORIGIN, [at("A"), at("B"), at("C")]);
    expect(trip.via.map((e) => e.name)).toEqual(["A", "B"]);
    expect(trip.destination.name).toBe("C");
    expect(stopRows(trip).map((e) => e.name)).toEqual(["A", "B", "C"]);
  });
  it("reverses the whole order when swapping, and swapping twice restores it", () => {
    const trip = withStops(DEFAULT_ORIGIN, [at("A"), at("B"), at("C")]);
    const swapped = swapEndpoints(trip);
    expect(swapped.origin).toBe(trip.destination);
    expect(swapped.via.map((e) => e.name)).toEqual(["B", "A"]);
    expect(swapped.destination).toBe(trip.origin);
    expect(swapEndpoints(swapped)).toEqual(trip);
  });
  it("tells an empty row from a chosen place", () => {
    expect(isBlank(blankEndpoint(DEFAULT_ORIGIN.location))).toBe(true);
    expect(isBlank(at("A"))).toBe(false);
  });
});

describe("moveStop", () => {
  const rows = ["A", "B", "C", "D"];
  it("moves a row down and up, the others keep their order", () => {
    expect(moveStop(rows, 0, 2)).toEqual(["B", "C", "A", "D"]);
    expect(moveStop(rows, 3, 1)).toEqual(["A", "D", "B", "C"]);
    expect(moveStop(rows, 1, 2)).toEqual(["A", "C", "B", "D"]);
  });
  it("can make a stop the destination and the destination a stop", () => {
    expect(moveStop(rows, 0, 3).at(-1)).toBe("A");
    expect(moveStop(rows, 3, 0)[0]).toBe("D");
  });
  it("leaves the order alone for the same or an out-of-range position", () => {
    expect(moveStop(rows, 2, 2)).toBe(rows);
    expect(moveStop(rows, -1, 2)).toBe(rows);
    expect(moveStop(rows, 1, 4)).toBe(rows);
  });
  it("does not change the rows it is given", () => {
    const copy = [...rows];
    moveStop(rows, 0, 3);
    expect(rows).toEqual(copy);
  });
  it("reordering back restores the trip", () => {
    expect(moveStop(moveStop(rows, 0, 2), 2, 0)).toEqual(rows);
  });
});

describe("nearestRow", () => {
  it("picks the row centre closest to the pointer, clamped at both ends", () => {
    const centers = [100, 150, 200];
    expect(nearestRow(centers, 60)).toBe(0);
    expect(nearestRow(centers, 140)).toBe(1);
    expect(nearestRow(centers, 176)).toBe(2);
    expect(nearestRow(centers, 900)).toBe(2);
  });
});
