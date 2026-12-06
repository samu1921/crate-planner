import { describe, expect, it } from 'vitest';
import { isValidTimeZone, localToUtc, utcToLocal } from '../src/lib/time.js';

const berlin = 'Europe/Berlin';

describe('localToUtc / utcToLocal', () => {
  it('converts winter time (CET, UTC+1)', () => {
    expect(localToUtc('2026-12-11T16:00', berlin).toISOString()).toBe('2026-12-11T15:00:00.000Z');
  });

  it('converts summer time (CEST, UTC+2)', () => {
    expect(localToUtc('2026-07-01T16:00', berlin).toISOString()).toBe('2026-07-01T14:00:00.000Z');
  });

  it('handles the day before and after the spring change (2026-03-29)', () => {
    expect(localToUtc('2026-03-28T12:00', berlin).toISOString()).toBe('2026-03-28T11:00:00.000Z');
    expect(localToUtc('2026-03-29T12:00', berlin).toISOString()).toBe('2026-03-29T10:00:00.000Z');
    // 01:59 is still CET, 03:00 is already CEST: the same instant, one minute apart
    expect(localToUtc('2026-03-29T01:59', berlin).toISOString()).toBe('2026-03-29T00:59:00.000Z');
    expect(localToUtc('2026-03-29T03:00', berlin).toISOString()).toBe('2026-03-29T01:00:00.000Z');
  });

  it('moves a time inside the spring gap forward by the gap', () => {
    const gap = localToUtc('2026-03-29T02:30', berlin);
    expect(gap.toISOString()).toBe('2026-03-29T01:30:00.000Z');
    expect(utcToLocal(gap, berlin)).toBe('2026-03-29T03:30');
  });

  it('handles the autumn change (2026-10-25) and resolves the repeated hour to its first occurrence', () => {
    expect(localToUtc('2026-10-24T12:00', berlin).toISOString()).toBe('2026-10-24T10:00:00.000Z');
    expect(localToUtc('2026-10-25T12:00', berlin).toISOString()).toBe('2026-10-25T11:00:00.000Z');
    expect(localToUtc('2026-10-25T02:30', berlin).toISOString()).toBe('2026-10-25T00:30:00.000Z');
    expect(localToUtc('2026-10-25T03:00', berlin).toISOString()).toBe('2026-10-25T02:00:00.000Z');
  });

  it('round-trips every quarter hour of both change days', () => {
    for (const day of ['2026-03-29', '2026-10-25']) {
      for (let minutes = 0; minutes < 24 * 60; minutes += 15) {
        const local = `${day}T${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        const back = utcToLocal(localToUtc(local, berlin), berlin);
        // Only the nonexistent spring hour (02:00-02:59) may come back different
        if (!(day === '2026-03-29' && local >= `${day}T02:00` && local < `${day}T03:00`)) expect(back).toBe(local);
      }
    }
  });

  it('works for zones east and west of Berlin, and for UTC', () => {
    expect(localToUtc('2026-12-11T16:00', 'UTC').toISOString()).toBe('2026-12-11T16:00:00.000Z');
    expect(localToUtc('2026-12-11T16:00', 'America/New_York').toISOString()).toBe('2026-12-11T21:00:00.000Z');
    expect(utcToLocal(new Date('2026-12-11T15:00:00Z'), 'Asia/Kolkata')).toBe('2026-12-11T20:30');
  });

  it('rejects malformed input and unknown zones', () => {
    expect(() => localToUtc('2026-12-11 16:00', berlin)).toThrow(RangeError);
    expect(() => localToUtc('2026-02-30T10:00', berlin)).toThrow(RangeError);
    expect(() => localToUtc('2026-12-11T25:00', berlin)).toThrow(RangeError);
    expect(() => localToUtc('2026-12-11T16:00', 'Mars/Base')).toThrow();
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('Mars/Base')).toBe(false);
  });
});
