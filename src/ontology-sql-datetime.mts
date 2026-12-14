// Spark SQL calendar literals and English DATE_FORMAT output in the session's UTC timezone.

const datePrefix = /^([+-]?\d{4,6})(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?=$|[ T])/;
const clockWithZone = /^[ T](\d{1,2})(?::(\d{1,2})(?::(\d{1,2})(?:\.(\d{1,9}))?)?)?\s*(\S+)?$/;
const fixedOffset = /^([+-])(?:(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?|(\d{1,6}))$/;
const utcMillisPerDay = 86_400_000;

type CalendarInstant = { date: Date; micros: string };
type CalendarZone = 'instant' | 'local' | 'local-cast';
export type SqlTimestampType = 'TimestampMicrosecond' | 'TimestampMicrosecondNTZ';

export function isSqlTimestampType(type: unknown): type is SqlTimestampType {
  return type === 'TimestampMicrosecond' || type === 'TimestampMicrosecondNTZ';
}

function offsetSeconds(zone: string): number | undefined {
  if (zone === 'Z' || zone === 'UTC' || zone === 'UT' || zone === 'GMT') return 0;
  const match = fixedOffset.exec(zone.replace(/^(?:UTC|GMT|UT)(?=[+-])/, ''));
  if (!match) return undefined;
  const [, sign, hourPart, minutePart, secondPart, digits] = match;
  const hour = Number(hourPart ?? digits.slice(0, digits.length % 2 || 2));
  const minute = Number(minutePart ?? digits?.slice(digits.length % 2 || 2, (digits.length % 2 || 2) + 2) ?? 0);
  const second = Number(secondPart ?? digits?.slice((digits.length % 2 || 2) + 2) ?? 0);
  if (hour > 18 || minute > 59 || second > 59 || (hour === 18 && (minute !== 0 || second !== 0))) return undefined;
  return (sign === '-' ? -1 : 1) * (hour * 3600 + minute * 60 + second);
}

const zones = new Map<string, Intl.DateTimeFormat>();

function millisInZone(wallClock: number, zone: string): number | undefined {
  const fixed = offsetSeconds(zone);
  if (fixed !== undefined) return wallClock - fixed * 1000;
  try {
    let formatter = zones.get(zone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
      if (zones.size === 32) zones.delete(zones.keys().next().value!);
      zones.set(zone, formatter);
    }
    const offsetAt = (millis: number) => offsetSeconds(
      formatter.formatToParts(new Date(millis)).find(part => part.type === 'timeZoneName')!.value,
    )!;
    const offsets = new Set([offsetAt(wallClock - utcMillisPerDay), offsetAt(wallClock), offsetAt(wallClock + utcMillisPerDay)]);
    const candidates = [...offsets].map(offset => ({ offset, instant: wallClock - offset * 1000 }));
    const matched = candidates.filter(({ offset, instant }) => offsetAt(instant) === offset);
    // Prefer the earlier instant in an overlap. For a spring gap, advance the
    // wall time by the gap, matching Java's local-date-time conversion.
    return matched.length ? Math.min(...matched.map(entry => entry.instant)) : Math.max(...candidates.map(entry => entry.instant));
  } catch {
    return undefined;
  }
}

export function parseSqlCalendar(value: unknown, dateOnly = false, zoneMode: CalendarZone = 'instant'): CalendarInstant | undefined {
  if (value instanceof SqlTimestamp) value = value.toString();
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return { date: value, micros: String(value.getUTCMilliseconds()).padStart(3, '0') + '000' };
  }
  if (typeof value !== 'string') return undefined;
  const input = value.trim();
  const prefix = datePrefix.exec(input);
  if (!prefix) return undefined;
  const [, yearPart, monthPart = '1', dayPart = '1'] = prefix;
  const year = Number(yearPart), month = Number(monthPart), day = Number(dayPart);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  if (dateOnly || prefix[0].length === input.length) return { date, micros: '000000' };

  const time = clockWithZone.exec(input.slice(prefix[0].length));
  if (!time) return undefined;
  const [, hourPart, minutePart = '0', secondPart = '0', fraction = '', zone] = time;
  const hour = Number(hourPart), minute = Number(minutePart), second = Number(secondPart);
  if (hour > 23 || minute > 59 || second > 59) return undefined;
  if (zone && zoneMode === 'local') return undefined;
  const wall = date.setUTCHours(hour, minute, second);
  const zoned = zone ? millisInZone(wall, zone) : wall;
  // To cast a string to TIMESTAMP_NTZ, validate a zone suffix and preserve the wall clock.
  const instant = zoned === undefined ? undefined : zoneMode === 'instant' ? zoned : wall;
  if (instant === undefined || !Number.isFinite(instant)) return undefined;
  const utc = new Date(instant);
  if (!Number.isFinite(utc.getTime())) return undefined;
  return { date: utc, micros: fraction.padEnd(6, '0').slice(0, 6) };
}

export function sqlCalendarText(value: CalendarInstant, dateOnly: boolean): string {
  const iso = value.date.toISOString();
  if (dateOnly) return iso.split('T', 1)[0];
  const fraction = value.micros.endsWith('000') ? value.micros.slice(0, 3) : value.micros;
  return iso.slice(0, -5) + '.' + fraction + 'Z';
}

export class SqlTimestamp {
  readonly microsSinceEpoch: bigint;
  readonly #iso: string;
  readonly type: SqlTimestampType;

  constructor(instant: CalendarInstant, type: SqlTimestampType = 'TimestampMicrosecond') {
    this.type = type;
    const wholeSecondMs = instant.date.getTime() - instant.date.getUTCMilliseconds();
    this.microsSinceEpoch = BigInt(wholeSecondMs) * 1000n + BigInt(instant.micros);
    const iso = sqlCalendarText(instant, false);
    this.#iso = type === 'TimestampMicrosecondNTZ' ? iso.slice(0, -1) : iso;
  }

  toString(): string { return this.#iso; }
  toJSON(): string { return this.#iso; }
}

export function parseSqlTimestamp(value: unknown, type: SqlTimestampType = 'TimestampMicrosecond',
  allowZoneInLocalString = false): SqlTimestamp | undefined {
  if (value instanceof SqlTimestamp && value.type === type) return value;
  // The current SQL session uses UTC for casts between timestamp kinds.
  const zoneMode = type === 'TimestampMicrosecond' || value instanceof SqlTimestamp ? 'instant'
    : allowZoneInLocalString ? 'local-cast' : 'local';
  const instant = parseSqlCalendar(value, false, zoneMode);
  return instant && new SqlTimestamp(instant, type);
}

export function compareSqlTimestamps(left: unknown, right: unknown): number | undefined {
  const a = left instanceof SqlTimestamp ? left.microsSinceEpoch : parseSqlTimestamp(left)?.microsSinceEpoch;
  const b = right instanceof SqlTimestamp ? right.microsSinceEpoch : parseSqlTimestamp(right)?.microsSinceEpoch;
  return a === undefined || b === undefined ? undefined : a < b ? -1 : a > b ? 1 : 0;
}

const patternWidths = new Map(Object.entries({
  G: 4, y: 6, D: 3, M: 4, L: 4, d: 2, Q: 4, q: 4, E: 4, F: 1,
  a: 1, h: 2, K: 2, k: 2, H: 2, m: 2, s: 2, S: 9, V: 2, z: 4, O: 4, X: 5, x: 5, Z: 5,
}));
const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const quarterNames = ['1st quarter', '2nd quarter', '3rd quarter', '4th quarter'];

type PatternPart = { literal: string } | { field: string; width: number };

function readPattern(pattern: string): PatternPart[] | undefined {
  const parts: PatternPart[] = [];
  let inQuote = false;
  let optional = 0;
  let literal = '';
  for (let at = 0; at < pattern.length;) {
    const symbol = pattern[at++];
    if (symbol === "'") {
      if (pattern[at] === "'") { literal += "'"; at++; }
      else inQuote = !inQuote;
    } else if (!inQuote && symbol === '[') {
      optional++;
    } else if (!inQuote && symbol === ']') {
      if (--optional < 0) return undefined;
    } else if (!inQuote && /[A-Za-z]/.test(symbol)) {
      if (literal) parts.push({ literal });
      literal = '';
      const start = at - 1;
      while (pattern[at] === symbol) at++;
      const width = at - start;
      const limit = patternWidths.get(symbol);
      if (limit === undefined || width > limit || (symbol === 'V' && width !== 2)
        || (symbol === 'O' && width !== 1 && width !== 4)) return undefined;
      parts.push({ field: symbol, width });
    } else {
      if (!inQuote && '#{}'.includes(symbol)) return undefined;
      literal += symbol;
    }
  }
  if (inQuote) return undefined;
  if (literal) parts.push({ literal });
  return parts;
}

function formatField(value: CalendarInstant, field: string, width: number, usesEra: boolean): string {
  const { date, micros } = value;
  const pad = (number: number) => String(number).padStart(width, '0');
  const month = date.getUTCMonth();
  const hour = date.getUTCHours();
  const year = date.getUTCFullYear();
  const day = date.getUTCDate();
  switch (field) {
    case 'G': return year >= 1 ? (width === 4 ? 'Anno Domini' : 'AD') : (width === 4 ? 'Before Christ' : 'BC');
    case 'y': {
      const calendarYear = usesEra && year < 1 ? 1 - year : year;
      const magnitude = Math.abs(calendarYear);
      if (width === 2) return pad(magnitude % 100);
      const sign = calendarYear < 0 ? '-' : !usesEra && width >= 4 && String(magnitude).length > width ? '+' : '';
      return sign + pad(magnitude);
    }
    case 'M': case 'L':
      return width >= 3 ? (width === 3 ? monthNames[month].slice(0, 3) : monthNames[month]) : pad(month + 1);
    case 'd': return pad(day);
    case 'D': {
      const january = new Date(date.getTime());
      january.setUTCMonth(0, 1);
      return pad(Math.floor((date.getTime() - january.getTime()) / utcMillisPerDay) + 1);
    }
    case 'E': return width === 4 ? dayNames[date.getUTCDay()] : dayNames[date.getUTCDay()].slice(0, 3);
    case 'F': return pad((day - 1) % 7 + 1);
    case 'Q': case 'q': {
      const quarter = Math.floor(month / 3) + 1;
      return width === 4 ? quarterNames[quarter - 1] : width === 3 ? 'Q' + quarter : pad(quarter);
    }
    case 'a': return hour < 12 ? 'AM' : 'PM';
    case 'H': return pad(hour);
    case 'h': return pad(hour % 12 || 12);
    case 'K': return pad(hour % 12);
    case 'k': return pad(hour || 24);
    case 'm': return pad(date.getUTCMinutes());
    case 's': return pad(date.getUTCSeconds());
    case 'S': return micros.padEnd(width, '0').slice(0, width);
    case 'V': return 'UTC';
    case 'z': return width === 4 ? 'Coordinated Universal Time' : 'UTC';
    case 'O': return 'GMT';
    case 'X': return 'Z';
    case 'x': return width === 1 ? '+00' : width % 2 === 0 ? '+0000' : '+00:00';
    case 'Z': return width === 5 ? 'Z' : width === 4 ? 'GMT' : '+0000';
    default: throw new Error('Unrecognized SQL calendar pattern field');
  }
}

export function formatSqlCalendar(value: CalendarInstant, pattern: string): string | undefined {
  const parts = readPattern(pattern);
  if (!parts) return undefined;
  const usesEra = parts.some(part => 'field' in part && part.field === 'G');
  return parts.map(part => 'literal' in part ? part.literal : formatField(value, part.field, part.width, usesEra)).join('');
}
