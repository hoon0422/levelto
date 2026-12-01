import type {
  TransitItinerary,
  TransitProvider,
  TransitProviderRequest,
  TransitProviderResult,
} from "./hybrid-types";

export interface HttpTransitProviderOptions {
  endpoint?: string;
  fetchFn?: typeof fetch;
}

const DEFAULT_TRANSIT_ENDPOINT = "/api/routes/transit";

const FALLBACK_STATUS_CODES: Record<number, string> = {
  400: "INVALID_REQUEST",
  429: "DAILY_LIMIT",
  502: "UPSTREAM_ERROR",
  503: "SERVICE_UNAVAILABLE",
};

interface ErrorBody {
  error?: {
    code?: unknown;
    message?: unknown;
  };
}

function toUnavailableError(status: number, payload: unknown): TransitProviderResult {
  const err =
    payload !== null && typeof payload === "object" ? (payload as ErrorBody).error : undefined;
  const code =
    typeof err?.code === "string" && err.code.trim().length > 0
      ? err.code
      : (FALLBACK_STATUS_CODES[status] ?? `HTTP_${status}`);
  const message =
    typeof err?.message === "string" && err.message.trim().length > 0
      ? err.message
      : `Transit routing service returned ${status}.`;

  return { status: "UNAVAILABLE", code, message };
}

/**
 * Create a browser/client-safe `TransitProvider` that posts requests to the
 * LevelTO transit proxy endpoint (`/api/routes/transit` by default).
 */
export function createHttpTransitProvider(options?: HttpTransitProviderOptions): TransitProvider {
  const endpoint = options?.endpoint ?? DEFAULT_TRANSIT_ENDPOINT;

  return {
    async getTransitItineraries(req: TransitProviderRequest): Promise<TransitProviderResult> {
      const init: RequestInit = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
        cache: "no-store",
      };

      let res: Response;
      try {
        res = options?.fetchFn
          ? await options.fetchFn(endpoint, init)
          : await globalThis.fetch(endpoint, init);
      } catch {
        return {
          status: "UNAVAILABLE",
          code: "UPSTREAM_UNREACHABLE",
          message: "Could not reach transit routing service.",
        };
      }

      if (!res.ok) {
        const errorPayload = await res.json().catch(() => null);
        return toUnavailableError(res.status, errorPayload);
      }

      const data = (await res.json().catch(() => null)) as { itineraries?: unknown } | null;
      if (data === null || typeof data !== "object" || !Array.isArray(data.itineraries)) {
        return {
          status: "UNAVAILABLE",
          code: "INVALID_RESPONSE",
          message: "Transit routing service returned an invalid response.",
        };
      }

      return { status: "OK", itineraries: data.itineraries as TransitItinerary[] };
    },
  };
}
