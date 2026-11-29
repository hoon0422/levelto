import { describe, expect, it } from "vitest";
import { PRESET_OPTIONS, presetBy, presetLimitPct } from "./presetOptions";

describe("preset options", () => {
  it("maps the three screen choices to router presets", () => {
    expect(PRESET_OPTIONS.map((p) => [p.label, p.id])).toEqual([
      ["Wheelchair", "manual"],
      ["Powered", "power"],
      ["Cane", "mobility_aid"],
    ]);
  });
  it("reads the unified default grade limit regardless of preset", () => {
    expect(presetLimitPct("manual")).toBe(10);
    expect(presetLimitPct("power")).toBe(10);
    expect(presetLimitPct("mobility_aid")).toBe(10);
  });
  it("words the time estimate by preset", () => {
    expect(presetBy("manual")).toBe("by wheelchair");
    expect(presetBy("mobility_aid")).toBe("with a cane");
  });
});
