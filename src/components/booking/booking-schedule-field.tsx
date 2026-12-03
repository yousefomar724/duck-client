"use client"

import { useEffect, useMemo, useState } from "react"
import { format } from "date-fns"
import { arSA, enUS } from "date-fns/locale"
import {
  arSA as arSADayPicker,
  enUS as enUSDayPicker,
} from "react-day-picker/locale"
import { CalendarIcon, TriangleAlert } from "lucide-react"
import { useTranslations } from "next-intl"

import {
  formatBookingDayPhrase,
  formatBookingTime,
} from "@/lib/booking/relative-booking-day"
import {
  buildTimeSlots,
  ensureBookableSlot,
  firstBookableSlot,
  mergeCalendarDay,
  mergeTimeFromHHMM,
  siteHHMM,
} from "@/lib/booking/schedule"
import { localYmd, siteWallClock, siteWallTimeToUtc, toSiteYmd } from "@/lib/time"
import type { OpsAvailability } from "@/lib/api/ops"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export {
  BOOKING_MIN_MINUTES,
  BOOKING_MAX_MINUTES,
  BOOKING_MIN_TIME,
  BOOKING_MAX_TIME,
  BOOKING_SLOT_MINUTES,
} from "@/lib/booking/schedule"

export type BookingScheduleFieldProps = {
  value: Date
  onChange: (d: Date) => void
  onBlur?: () => void
  name?: string
  locale: string
  resourceType?: string
  quantity?: number
  availability?: OpsAvailability | null
}

export function BookingScheduleField({
  value,
  onChange,
  onBlur,
  name,
  locale,
  resourceType,
  quantity = 1,
  availability = null,
}: BookingScheduleFieldProps) {
  const t = useTranslations("book")
  const [open, setOpen] = useState(false)

  const dir = locale === "ar" ? "rtl" : "ltr"
  const dateFnsLocale = locale === "ar" ? arSA : enUS

  const relativeLabels = {
    today: t("relativeDayToday"),
    tomorrow: t("relativeDayTomorrow"),
    dayAfterTomorrow: t("relativeDayAfterTomorrow"),
  }

  // The bookable window is Cairo opening hours, so the picker renders Cairo
  // wall-clock rather than the visitor's device time — otherwise a tourist
  // abroad is shown slots the server rejects.
  const wallClock = siteWallClock(value)
  const now = new Date()
  const nowWallClock = siteWallClock(now)
  // Past slots (and today, once its last slot is gone) are not offered.
  const earliest = firstBookableSlot(now)
  const earliestMs = earliest.getTime()
  const earliestYmd = toSiteYmd(earliest)
  const valueYmd = toSiteYmd(value)

  // A time that has already passed (page left open, or today picked late)
  // moves to the first slot still bookable instead of failing validation.
  useEffect(() => {
    if (value.getTime() < earliestMs) onChange(ensureBookableSlot(value))
  }, [value, earliestMs, onChange])

  const dayPhrase = formatBookingDayPhrase(
    wallClock,
    locale,
    relativeLabels,
    nowWallClock,
  )

  const dateTriggerId = `booking-date-${name ?? "booking"}`
  const timeInputId = `booking-time-${name ?? "booking"}`

  const timeSlots = buildTimeSlots(wallClock, locale)

  const selectedTime = siteHHMM(value)
  const remainingByTime = useMemo(() => {
    const map: Record<string, number> = {}
    for (const slot of availability?.slots ?? []) {
      map[slot.time] = resourceType
        ? (slot.remaining[resourceType] ?? slot.remaining_total)
        : slot.remaining_total
    }
    return map
  }, [availability, resourceType])
  const capacity =
    availability == null
      ? null
      : resourceType
        ? (availability.capacity[resourceType] ?? 0)
        : availability.capacity_total
  const resourceUnavailable = capacity != null && capacity <= 0

  return (
    <div className="space-y-2" dir={dir}>
      <div className="flex flex-row flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-1 basis-[min(100%,14rem)] flex-col gap-1.5">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                id={dateTriggerId}
                type="button"
                variant="outline"
                aria-label={`${t("bookingCalendarAria")}: ${dayPhrase}`}
                className={cn(
                  "w-full justify-between gap-2 rounded-lg border-black/20 font-normal text-start hover:bg-background",
                )}
                onBlur={onBlur}
              >
                <span className="truncate">{dayPhrase}</span>
                <CalendarIcon className="size-4 shrink-0 opacity-60" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              className="w-auto overflow-hidden p-0"
              align={locale === "ar" ? "end" : "start"}
              dir={dir}
            >
              <Calendar
                mode="single"
                captionLayout="dropdown"
                selected={wallClock}
                defaultMonth={wallClock}
                locale={locale === "ar" ? arSADayPicker : enUSDayPicker}
                dir={dir}
                disabled={(date) => localYmd(date) < earliestYmd}
                onSelect={(d) => {
                  if (!d) return
                  onChange(ensureBookableSlot(mergeCalendarDay(d, value)))
                  setOpen(false)
                }}
              />
            </PopoverContent>
          </Popover>
        </div>

        <div className="flex min-w-0 flex-1 basis-[min(100%,11rem)] flex-col gap-1.5 sm:flex-none">
          <Select
            dir={dir}
            value={selectedTime}
            onValueChange={(v) => {
              onChange(mergeTimeFromHHMM(value, v))
              onBlur?.()
            }}
          >
            <SelectTrigger
              id={timeInputId}
              aria-label={`${t("bookingTime")}: ${formatBookingTime(wallClock, locale)}`}
              className="w-full rounded-lg sm:w-44 border-black/20 focus-visible:border-duck-cyan focus-visible:ring-duck-cyan"
            >
              <SelectValue placeholder={t("bookingTime")} />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {timeSlots.map((slot) => {
                const remaining = remainingByTime[slot.value]
                const full =
                  capacity != null && capacity > 0 && remaining != null && remaining < quantity
                const [h, m] = slot.value.split(":").map(Number)
                const passed =
                  siteWallTimeToUtc(valueYmd, h, m).getTime() < earliestMs
                return (
                  <SelectItem key={slot.value} value={slot.value} disabled={full || passed}>
                    {slot.label}
                    {full ? ` — ${t("slotSoldOut")}` : ""}
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
        </div>
      </div>

      {resourceUnavailable ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t("resourceTypeUnavailable")}</span>
        </p>
      ) : null}

      <p className="text-muted-foreground px-1 text-sm">
        {t("bookingScheduleSummaryNatural", {
          day: dayPhrase,
          time: format(wallClock, "p", { locale: dateFnsLocale }),
        })}
      </p>
      <p className="text-muted-foreground px-1 text-xs">
        {t("bookingTimeWindowHint")}
      </p>
    </div>
  )
}
