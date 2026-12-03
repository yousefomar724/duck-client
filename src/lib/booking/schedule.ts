import { format, set, startOfDay } from 'date-fns';
import { arSA, enUS } from 'date-fns/locale';
import {
  addSiteDays,
  localYmd,
  siteMinutesOfDay,
  siteWallTimeToUtc,
  toSiteYmd,
} from '@/lib/time';

/** Bookable window: 6:00 AM – 6:30 PM (inclusive), in minutes from midnight. */
export const BOOKING_MIN_MINUTES = 6 * 60;
export const BOOKING_MAX_MINUTES = 18 * 60 + 30;
export const BOOKING_MIN_TIME = '06:00';
export const BOOKING_MAX_TIME = '18:30';
/** Step between selectable time slots, in minutes. */
export const BOOKING_SLOT_MINUTES = 30;

/** True when the instant falls inside 06:00–18:30 Cairo wall-clock. */
export function isBookingTimeValid(date: Date): boolean {
  const minutes = siteMinutesOfDay(date);
  return minutes >= BOOKING_MIN_MINUTES && minutes <= BOOKING_MAX_MINUTES;
}

/**
 * The earliest slot a visitor can still book, as an instant.
 *
 * It is the first slot boundary after the current Cairo minute, so a slot
 * that has already started is never offered. Once today's last slot is gone
 * it rolls over to tomorrow's opening time. Without this, picking "today"
 * late in the day kept a time that had already passed, and the form failed
 * with "choose a time in the future" while showing nothing to fix it.
 */
export function firstBookableSlot(now: Date = new Date()): Date {
  const ymd = toSiteYmd(now);
  const nextSlot =
    Math.ceil((siteMinutesOfDay(now) + 1) / BOOKING_SLOT_MINUTES) *
    BOOKING_SLOT_MINUTES;
  const minutes = Math.max(nextSlot, BOOKING_MIN_MINUTES);
  if (minutes > BOOKING_MAX_MINUTES) {
    return siteWallTimeToUtc(
      addSiteDays(ymd, 1),
      Math.floor(BOOKING_MIN_MINUTES / 60),
      BOOKING_MIN_MINUTES % 60,
    );
  }
  return siteWallTimeToUtc(ymd, Math.floor(minutes / 60), minutes % 60);
}

/** Move `date` forward to the first bookable slot when it has already passed. */
export function ensureBookableSlot(date: Date, now: Date = new Date()): Date {
  const earliest = firstBookableSlot(now);
  return date.getTime() < earliest.getTime() ? earliest : date;
}

export function clampMinutesToWindow(minutes: number): number {
  if (minutes < BOOKING_MIN_MINUTES) return BOOKING_MIN_MINUTES;
  if (minutes > BOOKING_MAX_MINUTES) return BOOKING_MAX_MINUTES;
  return minutes;
}

/**
 * Move the booking to another calendar day, keeping its Cairo time-of-day.
 *
 * `picked` comes from react-day-picker, which builds plain local dates, so its
 * calendar day is read locally. The result is the matching Cairo wall time —
 * the window is Cairo opening hours, so the picker must speak Cairo too or a
 * visitor abroad gets offered slots the server then rejects.
 */
export function mergeCalendarDay(picked: Date, previous: Date): Date {
  const minutes = siteMinutesOfDay(previous);
  return siteWallTimeToUtc(
    localYmd(picked),
    Math.floor(minutes / 60),
    minutes % 60,
  );
}

/** Set the Cairo wall-clock time on the booking's existing Cairo day. */
export function mergeTimeFromHHMM(base: Date, hhmm: string): Date {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number.parseInt(hStr ?? '', 10);
  const m = Number.parseInt(mStr ?? '', 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return base;
  const clamped = clampMinutesToWindow(h * 60 + m);
  return siteWallTimeToUtc(
    toSiteYmd(base),
    Math.floor(clamped / 60),
    clamped % 60,
  );
}

/** `"HH:mm"` Cairo wall clock — matches the `value` of `buildTimeSlots`. */
export function siteHHMM(date: Date): string {
  const minutes = siteMinutesOfDay(date);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

export function buildTimeSlots(
  base: Date,
  locale: string,
): { value: string; label: string }[] {
  const dateFnsLocale = locale === 'ar' ? arSA : enUS;
  const slots: { value: string; label: string }[] = [];

  for (
    let m = BOOKING_MIN_MINUTES;
    m <= BOOKING_MAX_MINUTES;
    m += BOOKING_SLOT_MINUTES
  ) {
    const h = Math.floor(m / 60);
    const min = m % 60;
    const hhmm = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    const label = format(set(startOfDay(base), { hours: h, minutes: min }), 'p', {
      locale: dateFnsLocale,
    });
    slots.push({ value: hhmm, label });
  }

  return slots;
}
