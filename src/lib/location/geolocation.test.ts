import { describe, expect, it } from "vitest";
import {
  BLOOR_YONGE,
  REFETCH_DISTANCE_M,
  failureFromCode,
  failureMessage,
  geoReducer,
  movedBeyond,
} from "./geolocation";

const a = { lat: 43.6709, lng: -79.3857 };

describe("movedBeyond", () => {
  it("ignores GPS jitter and short moves", () => {
    expect(movedBeyond(a, a)).toBe(false);
    expect(movedBeyond(a, { lat: a.lat + 0.001, lng: a.lng })).toBe(false); // ~111 m
  });
  it("fires past about 200 m", () => {
    expect(REFETCH_DISTANCE_M).toBe(200);
    expect(movedBeyond(a, { lat: a.lat + 0.0025, lng: a.lng })).toBe(true); // ~278 m
  });
  it("takes a custom threshold", () => {
    expect(movedBeyond(a, { lat: a.lat + 0.001, lng: a.lng }, 50)).toBe(true);
  });
});

describe("geoReducer", () => {
  it("asks, then settles or fails", () => {
    const asking = geoReducer({ status: "idle" }, { type: "request" });
    expect(asking).toEqual({ status: "asking" });
    expect(geoReducer(asking, { type: "success" })).toEqual({ status: "idle" });
    expect(geoReducer(asking, { type: "failure", reason: "denied" })).toEqual({
      status: "failed",
      reason: "denied",
    });
  });
  it("clears an old failure when asked again", () => {
    expect(geoReducer({ status: "failed", reason: "timeout" }, { type: "request" })).toEqual({
      status: "asking",
    });
  });
});

describe("BLOOR_YONGE", () => {
  it("is the fallback anchor in Toronto", () => {
    expect(BLOOR_YONGE.lat).toBeCloseTo(43.67, 2);
    expect(BLOOR_YONGE.lng).toBeCloseTo(-79.386, 2);
  });
});

describe("failures", () => {
  it("maps browser error codes", () => {
    expect(failureFromCode(1)).toBe("denied");
    expect(failureFromCode(2)).toBe("unavailable");
    expect(failureFromCode(3)).toBe("timeout");
  });
  it("explains how to enable a blocked permission", () => {
    expect(failureMessage("denied")).toMatch(/allow it/);
  });
});
