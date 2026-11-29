import { DEFAULT_GRADE_LIMIT_PCT } from "@/lib/routing/presets";
import type { MobilityPresetId } from "@/lib/routing/types";

/** The three choices on the route screen and the router preset each one means. */
export const PRESET_OPTIONS: readonly {
  id: MobilityPresetId;
  label: string;
  /** Completes "About 12 to 17 min ___, estimate". */
  by: string;
}[] = [
  { id: "manual", label: "Wheelchair", by: "by wheelchair" },
  { id: "power", label: "Powered", by: "by powered wheelchair" },
  { id: "mobility_aid", label: "Cane", by: "with a cane" },
];

/** Unified default grade limit in percent (same for all presets, uphill and downhill). */
export const presetLimitPct = (id?: MobilityPresetId): number => {
  void id;
  return DEFAULT_GRADE_LIMIT_PCT;
};

export const presetBy = (id: MobilityPresetId): string =>
  PRESET_OPTIONS.find((p) => p.id === id)?.by ?? "on foot";
