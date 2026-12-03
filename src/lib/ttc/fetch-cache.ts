export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class FetchTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FetchTimeoutError";
  }
}

export function resolveFetch(fetchOpt?: FetchLike): FetchLike {
  if (fetchOpt) {
    return fetchOpt;
  }
  if (typeof globalThis.fetch !== "function") {
    throw new Error("Fetch implementation is unavailable in this environment");
  }
  return (input, init) => globalThis.fetch(input, init);
}

/**
 * Race an AbortSignal-aware async operation against a timeout without leaking unhandled rejections
 * or allowing late resolutions after timeout to leak into callers/caches.
 */
export async function fetchWithTimeout<T>(
  timeoutMs: number,
  timeoutMessage: string,
  task: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new FetchTimeoutError(timeoutMessage));
    }, timeoutMs);
  });

  const taskPromise = task(controller.signal);
  // Prevent unhandled rejection if timeout fires before fetchFn rejects on abort.
  taskPromise.catch(() => {});

  try {
    return await Promise.race([taskPromise, timeoutPromise]);
  } catch (err) {
    if (timedOut || (err instanceof Error && err.name === "AbortError")) {
      throw new FetchTimeoutError(timeoutMessage);
    }
    throw err;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export interface TtlCachedLoader<TResult> {
  get(): Promise<TResult>;
  clear(): void;
}

/**
 * Create a TTL-cached, in-flight-coalesced loader that only caches results with status === "OK".
 */
export function createTtlCachedLoader<TResult extends { status: string }>(options: {
  ttlMs: number;
  now?: () => number;
  load: () => Promise<TResult>;
}): TtlCachedLoader<TResult> {
  const now = options.now ?? (() => Date.now());
  let cached: { expiresAtMs: number; value: TResult } | null = null;
  let inFlight: Promise<TResult> | null = null;

  return {
    async get(): Promise<TResult> {
      if (cached && now() < cached.expiresAtMs) {
        return cached.value;
      }

      if (inFlight) {
        return inFlight;
      }

      const pending = options
        .load()
        .then((result) => {
          if (result.status === "OK") {
            cached = { expiresAtMs: now() + options.ttlMs, value: result };
          }
          return result;
        })
        .finally(() => {
          if (inFlight === pending) {
            inFlight = null;
          }
        });
      inFlight = pending;
      return pending;
    },
    clear(): void {
      cached = null;
    },
  };
}
