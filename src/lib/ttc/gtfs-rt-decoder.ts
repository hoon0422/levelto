import type {
  GtfsRtAlert,
  GtfsRtEntitySelector,
  GtfsRtFeedMessage,
  GtfsRtTimeRange,
  GtfsRtTranslation,
} from "./types";

const textDecoder = new TextDecoder("utf-8", { fatal: false });

export class GtfsRtDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GtfsRtDecodeError";
  }
}

interface WireCursor {
  buf: Uint8Array;
  pos: number;
}

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH_DELIMITED = 2;
const WIRE_START_GROUP = 3;
const WIRE_END_GROUP = 4;
const WIRE_FIXED32 = 5;

interface VarintDecoded {
  value: number;
  int32: number;
  uint32: number;
  isSafe: boolean;
}

function readVarint(cursor: WireCursor, end: number): VarintDecoded {
  let value = 0;
  let factor = 1;
  let int32 = 0;
  let isSafe = true;

  for (let i = 0; i < 10; i++) {
    if (cursor.pos >= end) {
      throw new GtfsRtDecodeError("Truncated varint in GTFS-RT protobuf stream");
    }
    const byte = cursor.buf[cursor.pos++];
    if (i === 9 && byte > 1) {
      throw new GtfsRtDecodeError("Varint exceeds 64 bits in GTFS-RT protobuf stream");
    }

    const low7 = byte & 0x7f;
    if (i < 5) {
      int32 |= low7 << (i * 7);
    }
    if (i < 7 || (i === 7 && low7 <= 0x0f)) {
      value += low7 * factor;
      factor *= 128;
    } else {
      isSafe = false;
    }

    if ((byte & 0x80) === 0) {
      return {
        value,
        int32: int32 | 0,
        uint32: int32 >>> 0,
        isSafe,
      };
    }
  }

  throw new GtfsRtDecodeError("Malformed varint in GTFS-RT protobuf stream");
}

function readVarintNumber(cursor: WireCursor, end: number): number {
  const decoded = readVarint(cursor, end);
  if (!decoded.isSafe) {
    throw new GtfsRtDecodeError("Varint value exceeds Number.MAX_SAFE_INTEGER");
  }
  return decoded.value;
}

function readTag(cursor: WireCursor, end: number): { fieldNumber: number; wireType: number } {
  const { value: tag, isSafe } = readVarint(cursor, end);
  if (!isSafe) {
    throw new GtfsRtDecodeError("Protobuf tag exceeds safe integer range");
  }
  const wireType = tag & 0x07;
  const fieldNumber = Math.floor(tag / 8);
  if (fieldNumber <= 0 || !Number.isSafeInteger(fieldNumber)) {
    throw new GtfsRtDecodeError(`Invalid protobuf field number: ${fieldNumber}`);
  }
  return { fieldNumber, wireType };
}

function assertWireType(wireType: number, expected: number, fieldName: string): void {
  if (wireType !== expected) {
    throw new GtfsRtDecodeError(
      `Invalid wire type ${wireType} for ${fieldName} (expected ${expected})`,
    );
  }
}

function readLengthDelimitedBounds(cursor: WireCursor, end: number): [number, number] {
  const length = readVarintNumber(cursor, end);
  const start = cursor.pos;
  const subEnd = start + length;
  if (subEnd > end) {
    throw new GtfsRtDecodeError("Truncated length-delimited field in GTFS-RT protobuf stream");
  }
  cursor.pos = subEnd;
  return [start, subEnd];
}

function readString(cursor: WireCursor, end: number): string {
  const [start, subEnd] = readLengthDelimitedBounds(cursor, end);
  return textDecoder.decode(cursor.buf.subarray(start, subEnd));
}

function skipFixedBytes(cursor: WireCursor, end: number, count: number): void {
  if (cursor.pos + count > end) {
    throw new GtfsRtDecodeError(`Truncated ${count}-byte fixed field in GTFS-RT protobuf stream`);
  }
  cursor.pos += count;
}

function skipField(cursor: WireCursor, end: number, wireType: number, fieldNumber: number): void {
  switch (wireType) {
    case WIRE_VARINT:
      readVarint(cursor, end);
      return;
    case WIRE_FIXED64:
      skipFixedBytes(cursor, end, 8);
      return;
    case WIRE_LENGTH_DELIMITED:
      readLengthDelimitedBounds(cursor, end);
      return;
    case WIRE_START_GROUP: {
      while (cursor.pos < end) {
        const inner = readTag(cursor, end);
        if (inner.wireType === WIRE_END_GROUP) {
          if (inner.fieldNumber !== fieldNumber) {
            throw new GtfsRtDecodeError(
              `Mismatched end-group field ${inner.fieldNumber} (expected ${fieldNumber})`,
            );
          }
          return;
        }
        skipField(cursor, end, inner.wireType, inner.fieldNumber);
      }
      throw new GtfsRtDecodeError("Unterminated protobuf group in GTFS-RT stream");
    }
    case WIRE_FIXED32:
      skipFixedBytes(cursor, end, 4);
      return;
    default:
      throw new GtfsRtDecodeError(`Invalid protobuf wire type: ${wireType}`);
  }
}

function decodeFeedHeader(
  buf: Uint8Array,
  start: number,
  end: number,
): { timestamp: number; gtfsRealtimeVersion?: string } {
  const cursor: WireCursor = { buf, pos: start };
  let timestamp = 0;
  let gtfsRealtimeVersion: string | undefined;

  while (cursor.pos < end) {
    const { fieldNumber, wireType } = readTag(cursor, end);
    switch (fieldNumber) {
      case 1:
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "FeedHeader.gtfs_realtime_version");
        gtfsRealtimeVersion = readString(cursor, end);
        break;
      case 3:
        assertWireType(wireType, WIRE_VARINT, "FeedHeader.timestamp");
        timestamp = readVarintNumber(cursor, end);
        break;
      default:
        skipField(cursor, end, wireType, fieldNumber);
        break;
    }
  }

  return {
    timestamp,
    ...(gtfsRealtimeVersion !== undefined ? { gtfsRealtimeVersion } : {}),
  };
}

function decodeTimeRange(buf: Uint8Array, start: number, end: number): GtfsRtTimeRange {
  const cursor: WireCursor = { buf, pos: start };
  let rangeStart = 0;
  let rangeEnd = 0;

  while (cursor.pos < end) {
    const { fieldNumber, wireType } = readTag(cursor, end);
    switch (fieldNumber) {
      case 1:
        assertWireType(wireType, WIRE_VARINT, "TimeRange.start");
        rangeStart = readVarintNumber(cursor, end);
        break;
      case 2:
        assertWireType(wireType, WIRE_VARINT, "TimeRange.end");
        rangeEnd = readVarintNumber(cursor, end);
        break;
      default:
        skipField(cursor, end, wireType, fieldNumber);
        break;
    }
  }

  return { start: rangeStart, end: rangeEnd };
}

function decodeEntitySelector(buf: Uint8Array, start: number, end: number): GtfsRtEntitySelector {
  const cursor: WireCursor = { buf, pos: start };
  const selector: GtfsRtEntitySelector = {};

  while (cursor.pos < end) {
    const { fieldNumber, wireType } = readTag(cursor, end);
    switch (fieldNumber) {
      case 1:
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "EntitySelector.agency_id");
        selector.agencyId = readString(cursor, end);
        break;
      case 2:
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "EntitySelector.route_id");
        selector.routeId = readString(cursor, end);
        break;
      case 3:
        assertWireType(wireType, WIRE_VARINT, "EntitySelector.route_type");
        selector.routeType = readVarint(cursor, end).int32;
        break;
      case 5:
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "EntitySelector.stop_id");
        selector.stopId = readString(cursor, end);
        break;
      case 6:
        assertWireType(wireType, WIRE_VARINT, "EntitySelector.direction_id");
        selector.directionId = readVarint(cursor, end).uint32;
        break;
      default:
        skipField(cursor, end, wireType, fieldNumber);
        break;
    }
  }

  return selector;
}

function decodeTranslation(buf: Uint8Array, start: number, end: number): GtfsRtTranslation {
  const cursor: WireCursor = { buf, pos: start };
  let text = "";
  let language: string | undefined;

  while (cursor.pos < end) {
    const { fieldNumber, wireType } = readTag(cursor, end);
    switch (fieldNumber) {
      case 1:
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "Translation.text");
        text = readString(cursor, end);
        break;
      case 2:
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "Translation.language");
        language = readString(cursor, end);
        break;
      default:
        skipField(cursor, end, wireType, fieldNumber);
        break;
    }
  }

  return language !== undefined ? { text, language } : { text };
}

function decodeTranslatedString(buf: Uint8Array, start: number, end: number): GtfsRtTranslation[] {
  const cursor: WireCursor = { buf, pos: start };
  const translations: GtfsRtTranslation[] = [];

  while (cursor.pos < end) {
    const { fieldNumber, wireType } = readTag(cursor, end);
    if (fieldNumber === 1) {
      assertWireType(wireType, WIRE_LENGTH_DELIMITED, "TranslatedString.translation");
      const [subStart, subEnd] = readLengthDelimitedBounds(cursor, end);
      translations.push(decodeTranslation(buf, subStart, subEnd));
    } else {
      skipField(cursor, end, wireType, fieldNumber);
    }
  }

  return translations;
}

function pickPreferredHeaderText(translations: GtfsRtTranslation[]): string {
  const english = translations.find(
    (t) => t.text.trim() && (!t.language || t.language.toLowerCase().startsWith("en")),
  );
  if (english) return english.text.trim();
  const firstNonEmpty = translations.find((t) => t.text.trim());
  return firstNonEmpty ? firstNonEmpty.text.trim() : "";
}

function decodeAlert(id: string, buf: Uint8Array, start: number, end: number): GtfsRtAlert {
  const cursor: WireCursor = { buf, pos: start };
  const activePeriods: GtfsRtTimeRange[] = [];
  const informedEntities: GtfsRtEntitySelector[] = [];
  const headerTranslations: GtfsRtTranslation[] = [];
  let cause: number | undefined;
  let effect: number | undefined;

  while (cursor.pos < end) {
    const { fieldNumber, wireType } = readTag(cursor, end);
    switch (fieldNumber) {
      case 1: {
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "Alert.active_period");
        const [subStart, subEnd] = readLengthDelimitedBounds(cursor, end);
        activePeriods.push(decodeTimeRange(buf, subStart, subEnd));
        break;
      }
      case 5: {
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "Alert.informed_entity");
        const [subStart, subEnd] = readLengthDelimitedBounds(cursor, end);
        informedEntities.push(decodeEntitySelector(buf, subStart, subEnd));
        break;
      }
      case 6:
        assertWireType(wireType, WIRE_VARINT, "Alert.cause");
        cause = readVarint(cursor, end).int32;
        break;
      case 7:
        assertWireType(wireType, WIRE_VARINT, "Alert.effect");
        effect = readVarint(cursor, end).int32;
        break;
      case 10: {
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "Alert.header_text");
        const [subStart, subEnd] = readLengthDelimitedBounds(cursor, end);
        headerTranslations.push(...decodeTranslatedString(buf, subStart, subEnd));
        break;
      }
      default:
        skipField(cursor, end, wireType, fieldNumber);
        break;
    }
  }

  return {
    id,
    activePeriods,
    informedEntities,
    ...(cause !== undefined ? { cause } : {}),
    ...(effect !== undefined ? { effect } : {}),
    headerText: pickPreferredHeaderText(headerTranslations),
    headerTranslations,
  };
}

function decodeFeedEntity(buf: Uint8Array, start: number, end: number): GtfsRtAlert | null {
  const cursor: WireCursor = { buf, pos: start };
  let id = "";
  let isDeleted = false;
  let alertBounds: [number, number] | null = null;

  while (cursor.pos < end) {
    const { fieldNumber, wireType } = readTag(cursor, end);
    switch (fieldNumber) {
      case 1:
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "FeedEntity.id");
        id = readString(cursor, end);
        break;
      case 2:
        assertWireType(wireType, WIRE_VARINT, "FeedEntity.is_deleted");
        isDeleted = readVarint(cursor, end).value !== 0;
        break;
      case 5:
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "FeedEntity.alert");
        alertBounds = readLengthDelimitedBounds(cursor, end);
        break;
      default:
        skipField(cursor, end, wireType, fieldNumber);
        break;
    }
  }

  if (isDeleted || !alertBounds) {
    return null;
  }

  return decodeAlert(id, buf, alertBounds[0], alertBounds[1]);
}

/**
 * Decode a GTFS-RT v2 FeedMessage binary payload without external Protobuf dependencies.
 * Throws GtfsRtDecodeError on empty, truncated, or structurally invalid wire streams.
 */
export function decodeGtfsRtFeedMessage(bytes: Uint8Array): GtfsRtFeedMessage {
  if (bytes.byteLength === 0) {
    throw new GtfsRtDecodeError("Empty GTFS-RT FeedMessage payload");
  }

  const cursor: WireCursor = { buf: bytes, pos: 0 };
  const end = bytes.byteLength;
  let hasHeader = false;
  let headerTimestamp = 0;
  let gtfsRealtimeVersion: string | undefined;
  const alerts: GtfsRtAlert[] = [];

  while (cursor.pos < end) {
    const { fieldNumber, wireType } = readTag(cursor, end);
    switch (fieldNumber) {
      case 1: {
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "FeedMessage.header");
        const [subStart, subEnd] = readLengthDelimitedBounds(cursor, end);
        const header = decodeFeedHeader(bytes, subStart, subEnd);
        hasHeader = true;
        headerTimestamp = header.timestamp;
        gtfsRealtimeVersion = header.gtfsRealtimeVersion;
        break;
      }
      case 2: {
        assertWireType(wireType, WIRE_LENGTH_DELIMITED, "FeedMessage.entity");
        const [subStart, subEnd] = readLengthDelimitedBounds(cursor, end);
        const alert = decodeFeedEntity(bytes, subStart, subEnd);
        if (alert) {
          alerts.push(alert);
        }
        break;
      }
      default:
        skipField(cursor, end, wireType, fieldNumber);
        break;
    }
  }

  if (!hasHeader) {
    throw new GtfsRtDecodeError("Missing required FeedMessage.header");
  }

  return {
    headerTimestamp,
    ...(gtfsRealtimeVersion !== undefined ? { gtfsRealtimeVersion } : {}),
    alerts,
  };
}
