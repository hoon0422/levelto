/**
 * Decode a Google Encoded Polyline (precision 1e5) into `[lat, lng][]` pairs
 * matching `WalkRouteSegment.points`.
 */
export function decodePolyline(encoded: string): [number, number][] {
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    const latDelta = decodeSignedValue(encoded, index);
    if (!latDelta) break;
    lat += latDelta.value;
    index = latDelta.nextIndex;

    const lngDelta = decodeSignedValue(encoded, index);
    if (!lngDelta) break;
    lng += lngDelta.value;
    index = lngDelta.nextIndex;

    points.push([lat / 1e5, lng / 1e5]);
  }

  return points;
}

function decodeSignedValue(
  encoded: string,
  startIndex: number,
): { value: number; nextIndex: number } | null {
  let index = startIndex;
  let result = 0;
  let shift = 0;
  let byte = 0;

  do {
    if (index >= encoded.length) return null;
    byte = encoded.charCodeAt(index++) - 63;
    result |= (byte & 0x1f) << shift;
    shift += 5;
  } while (byte >= 0x20);

  const value = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
  return { value, nextIndex: index };
}
