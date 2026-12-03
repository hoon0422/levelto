import {
  createTtlCachedLoader,
  FetchTimeoutError,
  fetchWithTimeout,
  resolveFetch,
  type FetchLike,
} from "./fetch-cache";
import { decodeGtfsRtFeedMessage, GtfsRtDecodeError } from "./gtfs-rt-decoder";
import { getStationNameAliases, normalizeStopName } from "./normalize";
import type {
  GtfsRtAlert,
  GtfsRtFeedResult,
  LiveElevatorAlertsResult,
  StaticParentStation,
  StaticStopsFile,
  VerifiedElevatorAlert,
} from "./types";

export const TTC_GTFS_RT_ACCESSIBILITY_URL =
  "https://gtfsrt.ttc.ca/alerts/accessibility?format=binary";

export const DEFAULT_GTFS_RT_TTL_MS = 120_000;
export const DEFAULT_GTFS_RT_TIMEOUT_MS = 3_000;

const ELEVATOR_WORD_RE = /\belevator\b/i;

export type { FetchLike } from "./fetch-cache";

export interface GtfsRtElevatorClientOptions {
  fetchFn?: FetchLike;
  now?: () => number;
  ttlMs?: number;
  timeoutMs?: number;
}

export interface GtfsRtElevatorClient {
  fetchFeed(): Promise<GtfsRtFeedResult>;
  getAlertsForStops(stops: StaticStopsFile): Promise<LiveElevatorAlertsResult>;
  clearCache(): void;
}

/**
 * Extract the `<Station>:` prefix before the first colon in an alert header.
 */
export function extractStationPrefix(headerText: string): string | null {
  const colonIdx = headerText.indexOf(":");
  if (colonIdx <= 0) return null;
  const prefix = headerText.slice(0, colonIdx).trim();
  return prefix.length > 0 ? prefix : null;
}

function resolveParentStation(
  stopId: string,
  stops: StaticStopsFile,
): { parentStationId: string; parent: StaticParentStation } | null {
  const directParent = stops.parents[stopId];
  if (directParent) {
    return { parentStationId: stopId, parent: directParent };
  }
  const stop = stops.stops[stopId];
  if (!stop?.parentStationId) {
    return null;
  }
  const parent = stops.parents[stop.parentStationId];
  if (!parent) {
    return null;
  }
  return { parentStationId: stop.parentStationId, parent };
}

/**
 * Cross-check `\belevator\b` alerts by matching `<Station>:` prefix against resolved
 * `parent_station` names (with official TTC aliases), discarding substring false matches.
 */
export function filterElevatorAlerts(
  alerts: GtfsRtAlert[],
  stops: StaticStopsFile,
): VerifiedElevatorAlert[] {
  const verified: VerifiedElevatorAlert[] = [];

  for (const alert of alerts) {
    if (!ELEVATOR_WORD_RE.test(alert.headerText)) {
      continue;
    }

    const stationPrefix = extractStationPrefix(alert.headerText);
    if (!stationPrefix) {
      continue;
    }

    const prefixNorm = normalizeStopName(stationPrefix);
    if (!prefixNorm) {
      continue;
    }
    const prefixVariants = new Set(getStationNameAliases(prefixNorm));

    const parentStationIds: string[] = [];
    const parentIdSet = new Set<string>();
    const stopIds: string[] = [];
    const stopIdSet = new Set<string>();
    let primaryStationName: string | null = null;

    for (const entity of alert.informedEntities) {
      const stopId = entity.stopId?.trim();
      if (!stopId) continue;

      const resolved = resolveParentStation(stopId, stops);
      if (!resolved) continue;

      const parentNorm = resolved.parent.normalizedName || normalizeStopName(resolved.parent.name);
      const parentAliases = getStationNameAliases(parentNorm);
      const matchesPrefix = parentAliases.some((alias) => prefixVariants.has(alias));
      if (!matchesPrefix) {
        continue;
      }

      if (primaryStationName === null) {
        primaryStationName = resolved.parent.name;
      }
      if (!parentIdSet.has(resolved.parentStationId)) {
        parentIdSet.add(resolved.parentStationId);
        parentStationIds.push(resolved.parentStationId);
      }
      if (!stopIdSet.has(stopId)) {
        stopIdSet.add(stopId);
        stopIds.push(stopId);
      }
    }

    if (parentStationIds.length === 0 || primaryStationName === null) {
      continue;
    }

    verified.push({
      id: alert.id,
      stationName: primaryStationName,
      stationPrefix,
      headerText: alert.headerText,
      parentStationIds,
      stopIds,
      activePeriods: alert.activePeriods,
    });
  }

  return verified;
}

/**
 * Create a cached, timeout-protected, fail-safe GTFS-RT elevator alert client.
 */
export function createGtfsRtElevatorClient(
  options: GtfsRtElevatorClientOptions = {},
): GtfsRtElevatorClient {
  const ttlMs = options.ttlMs ?? DEFAULT_GTFS_RT_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_GTFS_RT_TIMEOUT_MS;

  async function loadFeedUncached(): Promise<GtfsRtFeedResult> {
    let fetchFn: FetchLike;
    try {
      fetchFn = resolveFetch(options.fetchFn);
    } catch (err) {
      return {
        status: "UNAVAILABLE",
        reason: "FETCH_ERROR",
        message: err instanceof Error ? err.message : "Fetch unavailable",
      };
    }

    try {
      return await fetchWithTimeout(
        timeoutMs,
        `TTC GTFS-RT request timed out after ${timeoutMs}ms`,
        async (signal) => {
          const response = await fetchFn(TTC_GTFS_RT_ACCESSIBILITY_URL, {
            signal,
            cache: "no-store",
          });
          if (!response.ok) {
            return {
              status: "UNAVAILABLE" as const,
              reason: "HTTP_ERROR" as const,
              message: `TTC GTFS-RT returned HTTP ${response.status}`,
            };
          }
          const bytes = new Uint8Array(await response.arrayBuffer());
          const decoded = decodeGtfsRtFeedMessage(bytes);
          const elevatorAlerts = decoded.alerts.filter((alert) =>
            ELEVATOR_WORD_RE.test(alert.headerText),
          );

          return {
            status: "OK" as const,
            feedTimestamp: decoded.headerTimestamp,
            alerts: elevatorAlerts,
          };
        },
      );
    } catch (err) {
      if (err instanceof FetchTimeoutError) {
        return {
          status: "UNAVAILABLE",
          reason: "TIMEOUT",
          message: err.message,
        };
      }
      if (err instanceof GtfsRtDecodeError) {
        return {
          status: "UNAVAILABLE",
          reason: "DECODE_ERROR",
          message: err.message,
        };
      }
      return {
        status: "UNAVAILABLE",
        reason: "FETCH_ERROR",
        message: err instanceof Error ? err.message : "Failed to fetch TTC GTFS-RT feed",
      };
    }
  }

  const loader = createTtlCachedLoader({
    ttlMs,
    now: options.now,
    load: loadFeedUncached,
  });

  return {
    fetchFeed: () => loader.get(),
    async getAlertsForStops(stops: StaticStopsFile): Promise<LiveElevatorAlertsResult> {
      const feed = await loader.get();
      if (feed.status !== "OK") {
        return feed;
      }
      return {
        status: "OK",
        feedTimestamp: feed.feedTimestamp,
        alerts: filterElevatorAlerts(feed.alerts, stops),
      };
    },
    clearCache(): void {
      loader.clear();
    },
  };
}

const defaultClient = createGtfsRtElevatorClient();

/**
 * Fetch and verify live TTC elevator outage alerts using the shared 2-minute TTL cache.
 */
export function getLiveElevatorAlerts(stops: StaticStopsFile): Promise<LiveElevatorAlertsResult> {
  return defaultClient.getAlertsForStops(stops);
}

/**
 * Clear the shared module-level GTFS-RT elevator alert cache (intended for tests).
 */
export function resetLiveElevatorAlertsCache(): void {
  defaultClient.clearCache();
}
