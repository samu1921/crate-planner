/**
 * Conversion between a club's local date-time (`YYYY-MM-DDTHH:mm`, as typed in forms and seed files) and UTC
 * instants, using only Intl. Edge cases around daylight saving time:
 * - a time that does not exist (spring forward gap) is moved forward by the gap: 02:30 → 03:30;
 * - a time that occurs twice (autumn fold) resolves to its first occurrence (the summer-time one).
 */

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The wall-clock time of an instant in `timeZone`, as the same fields read in UTC (ms). */
function wallClockMs(instantMs: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(instantMs))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
}

/** Offset of the zone from UTC at an instant, in ms (positive east of Greenwich). */
function offsetMs(instantMs: number, timeZone: string): number {
  return wallClockMs(instantMs, timeZone) - Math.floor(instantMs / 1000) * 1000;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** `2026-12-11T16:00` in `Europe/Berlin` → the UTC instant. Throws on malformed input or an unknown zone. */
export function localToUtc(local: string, timeZone: string): Date {
  const match = LOCAL.exec(local);
  if (!match) throw new RangeError(`Not a local date-time (YYYY-MM-DDTHH:mm): ${local}`);
  const [, year, month, day, hour, minute] = match.map(Number) as [number, number, number, number, number, number];
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  if (new Date(asUtc).getUTCMonth() !== month - 1 || hour > 23 || minute > 59) throw new RangeError(`Not a valid date-time: ${local}`);

  // The zone's offset on either side of the wanted moment (a day is longer than any transition's reach).
  const before = offsetMs(asUtc - 86_400_000, timeZone);
  const after = offsetMs(asUtc + 86_400_000, timeZone);
  const matching = [...new Set([before, after])]
    .map((offset) => asUtc - offset)
    .filter((utc) => wallClockMs(utc, timeZone) === asUtc)
    .sort((a, b) => a - b);
  // No candidate round-trips: the wanted time falls into a gap, so the offset from before the gap applies.
  return new Date(matching[0] ?? asUtc - before);
}

/** The UTC instant → `YYYY-MM-DDTHH:mm` in `timeZone`. */
export function utcToLocal(date: Date, timeZone: string): string {
  return new Date(wallClockMs(date.getTime(), timeZone)).toISOString().slice(0, 16);
}
