import { describe, expect, it } from 'vitest';
import {
  clampMinutesToWindow,
  ensureBookableSlot,
  firstBookableSlot,
  mergeCalendarDay,
  mergeTimeFromHHMM,
  buildTimeSlots,
  isBookingTimeValid,
  siteHHMM,
  BOOKING_MIN_MINUTES,
  BOOKING_MAX_MINUTES,
} from '@/lib/booking/schedule';
import { siteWallTimeToUtc, toSiteYmd } from '@/lib/time';

describe('schedule', () => {
  it('clamps minutes to bookable window', () => {
    expect(clampMinutesToWindow(0)).toBe(BOOKING_MIN_MINUTES);
    expect(clampMinutesToWindow(9999)).toBe(BOOKING_MAX_MINUTES);
    expect(clampMinutesToWindow(720)).toBe(720);
  });

  // Asserted in Cairo terms, not via getHours(): the process TZ is UTC on CI
  // and Africa/Cairo on the dev machines, and the window is Cairo-based.
  it('merges calendar day preserving the Cairo time of day', () => {
    const previous = siteWallTimeToUtc('2026-08-03', 10, 30);
    const picked = new Date(2026, 7, 10);
    const merged = mergeCalendarDay(picked, previous);
    expect(toSiteYmd(merged)).toBe('2026-08-10');
    expect(siteHHMM(merged)).toBe('10:30');
  });

  it('merges time from hh:mm in Cairo wall clock', () => {
    const base = siteWallTimeToUtc('2026-08-03', 10, 0);
    const merged = mergeTimeFromHHMM(base, '14:30');
    expect(siteHHMM(merged)).toBe('14:30');
    expect(toSiteYmd(merged)).toBe('2026-08-03');
  });

  it('keeps every offered slot inside the server-side window', () => {
    const base = siteWallTimeToUtc('2026-08-03', 10, 0);
    for (const slot of buildTimeSlots(base, 'en')) {
      expect(isBookingTimeValid(mergeTimeFromHHMM(base, slot.value))).toBe(true);
    }
  });

  it('builds time slots within window', () => {
    const slots = buildTimeSlots(new Date('2026-08-03T10:00:00'), 'en');
    expect(slots[0].value).toBe('06:00');
    expect(slots.at(-1)?.value).toBe('18:30');
    expect(slots.length).toBeGreaterThan(10);
  });
});

describe('firstBookableSlot', () => {
  const at = (ymd: string, h: number, m: number) => siteWallTimeToUtc(ymd, h, m);

  it('is opening time when it is before opening in Cairo', () => {
    expect(firstBookableSlot(at('2026-12-03', 4, 10))).toEqual(at('2026-12-03', 6, 0));
  });

  it('is the next slot boundary during the day, never one already started', () => {
    expect(firstBookableSlot(at('2026-12-03', 10, 0))).toEqual(at('2026-12-03', 10, 30));
    expect(firstBookableSlot(at('2026-12-03', 10, 1))).toEqual(at('2026-12-03', 10, 30));
    expect(firstBookableSlot(at('2026-12-03', 10, 29))).toEqual(at('2026-12-03', 10, 30));
  });

  it('rolls over to tomorrow opening once the last slot has gone', () => {
    expect(firstBookableSlot(at('2026-12-03', 18, 0))).toEqual(at('2026-12-03', 18, 30));
    expect(firstBookableSlot(at('2026-12-03', 18, 30))).toEqual(at('2026-12-04', 6, 0));
    expect(firstBookableSlot(at('2026-12-03', 22, 10))).toEqual(at('2026-12-04', 6, 0));
    expect(firstBookableSlot(at('2026-12-31', 23, 59))).toEqual(at('2027-01-01', 6, 0));
  });

  it('ensureBookableSlot only moves times that have passed', () => {
    const now = at('2026-12-03', 13, 40);
    expect(ensureBookableSlot(at('2026-12-03', 10, 0), now)).toEqual(at('2026-12-03', 14, 0));
    expect(ensureBookableSlot(at('2026-12-04', 10, 0), now)).toEqual(at('2026-12-04', 10, 0));
    expect(isBookingTimeValid(ensureBookableSlot(at('2026-12-03', 10, 0), at('2026-12-03', 21, 0)))).toBe(true);
  });
});
