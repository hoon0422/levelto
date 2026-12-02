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

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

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

function resolveFetch(fetchOpt?: FetchLike): FetchLike {
  if (fetchOpt) {
    return fetchOpt;
  }
  if (typeof globalThis.fetch !== "function") {
    throw new Error("Fetch implementation is unavailable in this environment");
  }
  return (input, init) => globalThis.fetch(input, init);
}

interface CachedFeed {
  expiresAtMs: number;
  feedTimestamp: number;
  alerts: GtfsRtAlert[];
}

/**
 * Create a cached, timeout-protected, fail-safe GTFS-RT elevator alert client.
 */
export function createGtfsRtElevatorClient(
  options: GtfsRtElevatorClientOptions = {},
): GtfsRtElevatorClient {
  const now = options.now ?? (() => Date.now());
  const ttlMs = options.ttlMs ?? DEFAULT_GTFS_RT_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_GTFS_RT_TIMEOUT_MS;

  let cached: CachedFeed | null = null;
  let inFlight: Promise<GtfsRtFeedResult> | null = null;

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

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new Error(`TTC GTFS-RT request timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });

    const requestPromise = (async () => {
      const response = await fetchFn(TTC_GTFS_RT_ACCESSIBILITY_URL, {
        signal: controller.signal,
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

      cached = {
        expiresAtMs: now() + ttlMs,
        feedTimestamp: decoded.headerTimestamp,
        alerts: elevatorAlerts,
      };

      return {
        status: "OK" as const,
        feedTimestamp: decoded.headerTimestamp,
        alerts: elevatorAlerts,
      };
    })();

    // Prevent unhandled rejection if timeout wins before fetchFn rejects on abort.
    requestPromise.catch(() => {});

    try {
      return await Promise.race([requestPromise, timeoutPromise]);
    } catch (err) {
      if (timedOut || (err instanceof Error && err.name === "AbortError")) {
        return {
          status: "UNAVAILABLE",
          reason: "TIMEOUT",
          message: `TTC GTFS-RT request timed out after ${timeoutMs}ms`,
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
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  async function fetchFeed(): Promise<GtfsRtFeedResult> {
    if (cached && now() < cached.expiresAtMs) {
      return {
        status: "OK",
        feedTimestamp: cached.feedTimestamp,
        alerts: cached.alerts,
      };
    }

    if (inFlight) {
      return inFlight;
    }

    const pending = loadFeedUncached().finally(() => {
      if (inFlight === pending) {
        inFlight = null;
      }
    });
    inFlight = pending;
    return pending;
  }

  return {
    fetchFeed,
    async getAlertsForStops(stops: StaticStopsFile): Promise<LiveElevatorAlertsResult> {
      const feed = await fetchFeed();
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
      cached = null;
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
