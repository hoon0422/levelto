import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  createTtlCachedLoader,
  FetchTimeoutError,
  fetchWithTimeout,
  resolveFetch,
  type FetchLike,
} from "./fetch-cache";
import type { StaticPatternsFile, StaticStopsFile } from "./types";

export type { FetchLike } from "./fetch-cache";
export type ReadFileLike = (filePath: string) => Promise<string>;

export const DEFAULT_STATIC_STORE_TTL_MS = 3_600_000;
export const DEFAULT_STATIC_STORE_TIMEOUT_MS = 5_000;

export type TtcStaticUnavailableReason =
  "FETCH_ERROR" | "HTTP_ERROR" | "TIMEOUT" | "READ_ERROR" | "PARSE_ERROR" | "INVALID_SCHEMA";

export interface TtcStaticData {
  stops: StaticStopsFile;
  patterns: StaticPatternsFile;
  routeStopIds: Map<string, Set<string>>;
}

export type TtcStaticStoreResult =
  | { status: "OK"; data: TtcStaticData }
  | { status: "UNAVAILABLE"; reason: TtcStaticUnavailableReason; message: string };

export interface TtcStaticStoreOptions {
  baseUrl?: string;
  fetchFn?: FetchLike;
  readFileFn?: ReadFileLike;
  now?: () => number;
  ttlMs?: number;
  timeoutMs?: number;
  localDir?: string;
}

export interface TtcStaticStore {
  getData(): Promise<TtcStaticStoreResult>;
  clearCache(): void;
}

class StaticStoreLoadError extends Error {
  readonly reason: TtcStaticUnavailableReason;

  constructor(reason: TtcStaticUnavailableReason, message: string) {
    super(message);
    this.name = "StaticStoreLoadError";
    this.reason = reason;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateStopsFile(raw: unknown): StaticStopsFile {
  if (
    !isPlainObject(raw) ||
    raw.schemaVersion !== 1 ||
    !isPlainObject(raw.parents) ||
    !isPlainObject(raw.stops)
  ) {
    throw new StaticStoreLoadError("INVALID_SCHEMA", "Invalid TTC stops.json schema");
  }
  return raw as unknown as StaticStopsFile;
}

function validatePatternsFile(raw: unknown): StaticPatternsFile {
  if (!isPlainObject(raw) || raw.schemaVersion !== 1 || !isPlainObject(raw.routes)) {
    throw new StaticStoreLoadError("INVALID_SCHEMA", "Invalid TTC patterns.json schema");
  }
  return raw as unknown as StaticPatternsFile;
}

function buildRouteStopIds(patterns: StaticPatternsFile): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const [routeKey, entry] of Object.entries(patterns.routes)) {
    const normalizedKey = routeKey.trim().toUpperCase();
    let stopSet = index.get(normalizedKey);
    if (!stopSet) {
      stopSet = new Set<string>();
      index.set(normalizedKey, stopSet);
    }
    for (const pattern of entry.patterns) {
      for (const stopId of pattern.stopIds) {
        stopSet.add(stopId);
      }
    }
  }
  return index;
}

function defaultReadFile(filePath: string): Promise<string> {
  return readFile(filePath, "utf-8");
}

function resolveBaseUrl(raw?: string): string {
  const candidate = (raw !== undefined ? raw : process.env.NEXT_PUBLIC_TILES_BASE_URL) ?? "";
  return candidate.trim().replace(/\/+$/, "");
}

function parseJsonSafe(rawText: string, label: string): unknown {
  try {
    return JSON.parse(rawText);
  } catch (err) {
    throw new StaticStoreLoadError(
      "PARSE_ERROR",
      `Failed to parse TTC ${label}: ${err instanceof Error ? err.message : "invalid JSON"}`,
    );
  }
}

async function loadLocalPair(
  readFileFn: ReadFileLike,
  localDir: string,
): Promise<{ stopsRaw: unknown; patternsRaw: unknown }> {
  let stopsText: string;
  let patternsText: string;
  try {
    [stopsText, patternsText] = await Promise.all([
      readFileFn(path.join(localDir, "stops.json")),
      readFileFn(path.join(localDir, "patterns.json")),
    ]);
  } catch (err) {
    throw new StaticStoreLoadError(
      "READ_ERROR",
      err instanceof Error ? err.message : "Failed to read local TTC static index",
    );
  }

  return {
    stopsRaw: parseJsonSafe(stopsText, "stops.json"),
    patternsRaw: parseJsonSafe(patternsText, "patterns.json"),
  };
}

async function fetchJsonWithSignal(
  fetchFn: FetchLike,
  url: string,
  label: string,
  signal: AbortSignal,
): Promise<unknown> {
  const res = await fetchFn(url, { signal });
  if (!res.ok) {
    throw new StaticStoreLoadError("HTTP_ERROR", `TTC ${label} returned HTTP ${res.status}`);
  }
  try {
    return await res.json();
  } catch (err) {
    throw new StaticStoreLoadError(
      "PARSE_ERROR",
      `Failed to parse TTC ${label}: ${err instanceof Error ? err.message : "invalid JSON"}`,
    );
  }
}

async function loadRemotePair(
  fetchFn: FetchLike,
  baseUrl: string,
  timeoutMs: number,
): Promise<{ stopsRaw: unknown; patternsRaw: unknown }> {
  try {
    const [stopsRaw, patternsRaw] = await fetchWithTimeout(
      timeoutMs,
      `TTC static store timed out after ${timeoutMs}ms`,
      (signal) =>
        Promise.all([
          fetchJsonWithSignal(fetchFn, `${baseUrl}/ttc/stops.json`, "stops.json", signal),
          fetchJsonWithSignal(fetchFn, `${baseUrl}/ttc/patterns.json`, "patterns.json", signal),
        ]),
    );
    return { stopsRaw, patternsRaw };
  } catch (err) {
    if (err instanceof StaticStoreLoadError) {
      throw err;
    }
    if (err instanceof FetchTimeoutError) {
      throw new StaticStoreLoadError("TIMEOUT", err.message);
    }
    throw new StaticStoreLoadError(
      "FETCH_ERROR",
      err instanceof Error ? err.message : "Failed to fetch TTC static index",
    );
  }
}

/**
 * Create a 1-hour TTL cached, in-flight-coalesced, fail-safe TTC static GTFS store.
 */
export function createTtcStaticStore(options: TtcStaticStoreOptions = {}): TtcStaticStore {
  const ttlMs = options.ttlMs ?? DEFAULT_STATIC_STORE_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_STATIC_STORE_TIMEOUT_MS;
  const readFileFn: ReadFileLike = options.readFileFn ?? defaultReadFile;

  async function loadUncached(): Promise<TtcStaticStoreResult> {
    try {
      const baseUrl = resolveBaseUrl(options.baseUrl);
      const { stopsRaw, patternsRaw } = baseUrl
        ? await loadRemotePair(resolveFetch(options.fetchFn), baseUrl, timeoutMs)
        : await loadLocalPair(
            readFileFn,
            options.localDir ?? path.join(process.cwd(), "public", "data", "ttc"),
          );

      const stops = validateStopsFile(stopsRaw);
      const patterns = validatePatternsFile(patternsRaw);
      const data: TtcStaticData = {
        stops,
        patterns,
        routeStopIds: buildRouteStopIds(patterns),
      };
      return { status: "OK", data };
    } catch (err) {
      if (err instanceof StaticStoreLoadError) {
        return {
          status: "UNAVAILABLE",
          reason: err.reason,
          message: err.message,
        };
      }
      return {
        status: "UNAVAILABLE",
        reason: "FETCH_ERROR",
        message: err instanceof Error ? err.message : "Failed to load TTC static index",
      };
    }
  }

  const loader = createTtlCachedLoader({
    ttlMs,
    now: options.now,
    load: loadUncached,
  });

  return {
    getData: () => loader.get(),
    clearCache(): void {
      loader.clear();
    },
  };
}

const defaultStaticStore = createTtcStaticStore();

/**
 * Load TTC static stops and route patterns using the shared 1-hour TTL cache.
 */
export function getTtcStaticData(): Promise<TtcStaticStoreResult> {
  return defaultStaticStore.getData();
}

/**
 * Clear the shared module-level TTC static store cache (intended for tests).
 */
export function resetTtcStaticStoreCache(): void {
  defaultStaticStore.clearCache();
}
