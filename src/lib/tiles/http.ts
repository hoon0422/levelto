import type { FetchTileFn, GraphTile, TileIndex, TileSource } from "@/lib/routing/types";
import { createTileSource } from "./tile-source";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface HttpTileAdapterOptions {
  baseUrl?: string;
  fetch?: FetchLike;
}

function resolveBaseUrl(raw?: string): string {
  const candidate = (raw !== undefined ? raw : process.env.NEXT_PUBLIC_TILES_BASE_URL) ?? "";
  const trimmed = candidate.trim();
  if (!trimmed) {
    throw new Error(
      "Tile base URL is missing: pass options.baseUrl or set NEXT_PUBLIC_TILES_BASE_URL",
    );
  }
  return trimmed.replace(/\/+$/, "");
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

async function fetchJson<T>(fetchFn: FetchLike, url: string): Promise<T> {
  const response = await fetchFn(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch tile resource (${response.status}): ${url}`);
  }
  return (await response.json()) as T;
}

/**
 * Load the static Pedestrian Network TileIndex JSON from `{baseUrl}/index.json`.
 */
export async function loadTileIndex(options: HttpTileAdapterOptions = {}): Promise<TileIndex> {
  const baseUrl = resolveBaseUrl(options.baseUrl);
  const fetchFn = resolveFetch(options.fetch);
  return fetchJson<TileIndex>(fetchFn, `${baseUrl}/index.json`);
}

/**
 * Create a FetchTileFn that reads `{baseUrl}/{tileId}.json`.
 */
export function createHttpTileFetcher(options: HttpTileAdapterOptions = {}): FetchTileFn {
  const baseUrl = resolveBaseUrl(options.baseUrl);
  const fetchFn = resolveFetch(options.fetch);

  return (id: string): Promise<GraphTile> =>
    fetchJson<GraphTile>(fetchFn, `${baseUrl}/${encodeURIComponent(id)}.json`);
}

/**
 * Load TileIndex from `{baseUrl}/index.json` and return a cached TileSource over HTTP.
 */
export async function createHttpTileSource(
  options: HttpTileAdapterOptions = {},
): Promise<TileSource> {
  const index = await loadTileIndex(options);
  const fetchTile = createHttpTileFetcher(options);
  return createTileSource(index, fetchTile);
}
