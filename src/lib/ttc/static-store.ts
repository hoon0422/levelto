import { readFile } from "node:fs/promises";
import path from "node:path";
import type { StaticPatternsFile, StaticStopsFile } from "./types";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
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

function resolveFetch(fetchOpt?: FetchLike): FetchLike {
  if (fetchOpt) {
    return fetchOpt;
  }
  if (typeof globalThis.fetch !== "function") {
    throw new StaticStoreLoadError(
      "FETCH_ERROR",
      "Fetch implementation is unavailable in this environment",
    );
  }
  return (input, init) => globalThis.fetch(input, init);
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
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(
        new StaticStoreLoadError("TIMEOUT", `TTC static store timed out after ${timeoutMs}ms`),
      );
    }, timeoutMs);
  });

  const requestPromise = Promise.all([
    fetchJsonWithSignal(fetchFn, `${baseUrl}/ttc/stops.json`, "stops.json", controller.signal),
    fetchJsonWithSignal(
      fetchFn,
      `${baseUrl}/ttc/patterns.json`,
      "patterns.json",
      controller.signal,
    ),
  ]);

  // Prevent unhandled rejection if timeout fires before fetchFn rejects on abort.
  requestPromise.catch(() => {});

  try {
    const [stopsRaw, patternsRaw] = await Promise.race([requestPromise, timeoutPromise]);
    return { stopsRaw, patternsRaw };
  } catch (err) {
    if (err instanceof StaticStoreLoadError) {
      throw err;
    }
    if (timedOut || (err instanceof Error && err.name === "AbortError")) {
      throw new StaticStoreLoadError("TIMEOUT", `TTC static store timed out after ${timeoutMs}ms`);
    }
    throw new StaticStoreLoadError(
      "FETCH_ERROR",
      err instanceof Error ? err.message : "Failed to fetch TTC static index",
    );
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Create a 1-hour TTL cached, in-flight-coalesced, fail-safe TTC static GTFS store.
 */
export function createTtcStaticStore(options: TtcStaticStoreOptions = {}): TtcStaticStore {
  const now = options.now ?? (() => Date.now());
  const ttlMs = options.ttlMs ?? DEFAULT_STATIC_STORE_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_STATIC_STORE_TIMEOUT_MS;
  const readFileFn: ReadFileLike = options.readFileFn ?? defaultReadFile;

  let cached: { expiresAtMs: number; data: TtcStaticData } | null = null;
  let inFlight: Promise<TtcStaticStoreResult> | null = null;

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
      cached = { expiresAtMs: now() + ttlMs, data };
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

  return {
    async getData(): Promise<TtcStaticStoreResult> {
      if (cached && now() < cached.expiresAtMs) {
        return { status: "OK", data: cached.data };
      }

      if (inFlight) {
        return inFlight;
      }

      const pending = loadUncached().finally(() => {
        if (inFlight === pending) {
          inFlight = null;
        }
      });
      inFlight = pending;
      return pending;
    },
    clearCache(): void {
      cached = null;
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
