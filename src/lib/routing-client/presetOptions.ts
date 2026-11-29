import { PRESETS } from "@/lib/routing/presets";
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

/** Grade limit in percent. The router uses one limit for uphill and downhill. */
export const presetLimitPct = (id: MobilityPresetId): number => PRESETS[id].gradeLimitPct;

export const presetBy = (id: MobilityPresetId): string =>
  PRESET_OPTIONS.find((p) => p.id === id)?.by ?? "on foot";
