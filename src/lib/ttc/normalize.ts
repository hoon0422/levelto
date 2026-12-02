/**
 * Normalize a TTC stop, platform, or station name for deterministic matching.
 */
export function normalizeStopName(raw: string): string {
  let s = raw.trim().toLowerCase();
  if (!s) return "";

  // Strip directional platform suffixes and "towards ..." destinations (e.g. Union Northbound Platform Towards Finch).
  s = s.replace(
    /\s*[-–—]?\s*(?:\bline\s+\d+\s+)?\b(?:northbound|southbound|eastbound|westbound)\s+platform\b.*$/i,
    "",
  );
  s = s.replace(/\s*\btowards\s+.*$/i, "");
  s = s.replace(/\s*[-–—]?\s*(?:\bline\s+\d+\s+)?\bplatform\s*(?:\d+|[a-z])?\s*$/i, "");

  // Strip "subway station" / "station" markers.
  s = s.replace(/\bsubway\s+station\b/g, " ");
  s = s.replace(/\bstation\b/g, " ");

  // Unify ampersands to "and".
  s = s.replace(/&/g, " and ");

  // Drop apostrophes cleanly so "Queen's Park" -> "queens park", then turn other punctuation into spaces.
  s = s.replace(/['’]/g, "");
  s = s.replace(/[^a-z0-9]+/g, " ");

  return s.trim().replace(/\s+/g, " ");
}

const STATION_ALIAS_MAP: Readonly<Record<string, readonly string[]>> = {
  dundas: ["tmu"],
  tmu: ["dundas"],
  "eglinton west": ["cedarvale"],
  cedarvale: ["eglinton west"],
  bloor: ["bloor yonge"],
  yonge: ["bloor yonge"],
  "bloor yonge": ["bloor", "yonge"],
  sheppard: ["sheppard yonge"],
  "sheppard yonge": ["sheppard"],
  "st george": ["saint george"],
  "saint george": ["st george"],
};

/**
 * Return the normalized station name along with all official TTC aliases.
 */
export function getStationNameAliases(nameOrNormalized: string): string[] {
  const norm = normalizeStopName(nameOrNormalized);
  if (!norm) return [];
  const aliases = STATION_ALIAS_MAP[norm];
  return aliases ? [norm, ...aliases] : [norm];
}

/**
 * Check whether two stop/station names match directly or through an official TTC alias.
 */
export function areStationNamesEquivalent(a: string, b: string): boolean {
  const normA = normalizeStopName(a);
  const normB = normalizeStopName(b);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const aliasesA = STATION_ALIAS_MAP[normA];
  return Boolean(aliasesA && aliasesA.includes(normB));
}

/**
 * Split a stop or station name into normalized word tokens.
 */
export function tokenizeStopName(name: string): string[] {
  const norm = normalizeStopName(name);
  return norm ? norm.split(" ") : [];
}

function pushRouteCandidates(raw: string | undefined, seen: Set<string>, out: string[]): void {
  const trimmed = raw?.trim().toUpperCase();
  if (!trimmed) return;

  const add = (value: string) => {
    if (value && !seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  };

  add(trimmed);

  const lineMatch = /^LINE\s+(\d+)\b/.exec(trimmed);
  if (lineMatch) {
    add(lineMatch[1]);
  }

  const branchMatch = /^(\d+)[A-Z]+$/.exec(trimmed);
  if (branchMatch) {
    add(branchMatch[1]);
  }
}

/**
 * Extract ordered candidate TTC route_short_name keys from Google TransitLine fields.
 */
export function extractRouteShortNameCandidates(line: {
  shortName?: string;
  name?: string;
}): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  pushRouteCandidates(line.shortName, seen, out);

  const name = line.name?.trim().toUpperCase();
  if (name) {
    const lineMatch = /\bLINE\s+(\d+)\b/.exec(name);
    if (lineMatch && !seen.has(lineMatch[1])) {
      seen.add(lineMatch[1]);
      out.push(lineMatch[1]);
    }
    const leadingMatch = /^(\d+[A-Z]?)\b/.exec(name);
    if (leadingMatch) {
      pushRouteCandidates(leadingMatch[1], seen, out);
    }
  }

  return out;
}
