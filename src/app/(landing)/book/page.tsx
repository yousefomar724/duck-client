/* eslint-disable @typescript-eslint/no-explicit-any */
"use client"

import {
  Suspense,
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
} from "react"
import { usePathname, useSearchParams } from "next/navigation"
import dynamic from "next/dynamic"
import Image from "next/image"
import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import {
  Check,
  ChevronLeft,
  Clock,
  Copy,
  ExternalLink,
  MessageCircle,
  User,
} from "lucide-react"
import {
  buildWhatsAppHref,
  INSTAPAY_LINK,
  SUPPORT_WHATSAPP_DISPLAY,
} from "@/lib/support-contact"
import { formatISO } from "date-fns"
import { localYmd, siteWallClock, siteWallTimeToUtc, toSiteYmd } from "@/lib/time"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { RouteLoading } from "@/components/shared/route-loading"
import {
  formatBookingDayPhrase,
  formatBookingTime,
} from "@/lib/booking/relative-booking-day"
import {
  parseStoredPhoneToLocal,
  phoneToE164,
} from "@/lib/booking/phone"
import {
  calculateBookingBreakdown,
  calculateBookingTotal,
  minimumDeposit,
} from "@/lib/booking/pricing"
import { createBookingFormSchema, type BookingFormValues } from "@/lib/booking/form-schema"
import { getTrips } from "@/lib/api/trips"
import { getOpsAvailability, type OpsAvailability } from "@/lib/api/ops"
import * as bookingsApi from "@/lib/api/bookings"
import { settlePendingInstapay } from "@/lib/pending-instapay-status"
import {
  type SuccessCache,
  SUCCESS_CACHE_KEY,
  readPendingInstapay,
  writePendingInstapay,
  clearPendingInstapay,
  markPendingInstapayReceiptSent,
} from "@/lib/booking-success-cache"
import type { Booking, ResourceType, Trip } from "@/lib/types"
import { getTripImage, resolveImageUrl } from "@/lib/image-utils"
import { formatCurrency } from "@/lib/constants"
import { tripDurationText } from "@/lib/trips/duration"
import { useAuth } from "@/lib/stores/auth-store"
import { useToast } from "@/lib/stores/toast-store"
import Footer from "@/components/landing/Footer"
import { useTranslations, useLocale } from "next-intl"
import { TripListingPrices } from "@/components/shared/trip-listing-prices"
import {
  DiscountCodeField,
  isDiscountErrorCode,
  type AppliedDiscount,
} from "@/components/booking/discount-code-field"
import { ImageWithLogoFallback } from "@/components/shared/image-with-logo-fallback"

const PAYMENT_METHOD = process.env.NEXT_PUBLIC_PAYMENT_METHOD ?? "instapay"
const BookingScheduleField = dynamic(() => import("@/components/booking/booking-schedule-field").then((m) => m.BookingScheduleField))
const FeedbackPromptCard = dynamic(() => import("@/components/feedback/feedback-prompt-card").then((m) => m.FeedbackPromptCard))

const RESOURCE_TYPES = [
  "kayak",
  "water_cycle",
  "sup",
] as const satisfies readonly ResourceType[]

type GuestMix = "local" | "foreigner" | "mixed"
type HearAboutUs =
  | "instagram"
  | "facebook"
  | "tiktok"
  | "google"
  | "friend"
  | "other"

const HEAR_ABOUT_OPTIONS: readonly HearAboutUs[] = [
  "instagram",
  "facebook",
  "tiktok",
  "google",
  "friend",
  "other",
] as const

function getLocalizedText(value: any, locale: string, fallback = ""): string {
  return typeof value === "string"
    ? value
    : value?.[locale] || value?.ar || value?.en || fallback
}

function tripDurationLabel(
  trip: Trip,
  locale: string,
  hour: string,
  hours: string,
): string {
  const text = tripDurationText(trip, locale)
  if (text) return text
  const d = trip.duration ?? 1
  return `${d} ${d === 1 ? hour : hours}`
}

function BookPageContent() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const tripParam = searchParams.get("trip")
  // Set by the map's "Book now" button: only offer trips at that destination.
  const locationParam = searchParams.get("location")
  const { user } = useAuth()
  const { addToast } = useToast()
  const t = useTranslations("book")
  const tv = useTranslations("validation")
  const locale = useLocale()

  const requestedStep = useMemo(() => {
    const raw = searchParams.get("step")
    if (raw) {
      const n = Number(raw)
      if (Number.isInteger(n) && n >= 1 && n <= 3) return n
    }
    return 1
  }, [searchParams])
  const [trips, setTrips] = useState<Trip[]>([])
  const [tripsLoading, setTripsLoading] = useState(true)
  const [tripsError, setTripsError] = useState(false)
  const [tripsRetry, setTripsRetry] = useState(0)
  const [selectedTrip, setSelectedTrip] = useState<Trip | null>(null)
  // Shared, expired or incomplete URLs must still start with a valid trip.
  const step = selectedTrip ? requestedStep : 1
  const [availability, setAvailability] = useState<OpsAvailability | null>(null)
  const [submitLoading, setSubmitLoading] = useState(false)
  const [guestsMode, setGuestsMode] = useState<"preset" | "custom">("preset")
  const [paymentAmount, setPaymentAmount] = useState<number>(0)
  const [appliedDiscount, setAppliedDiscount] = useState<AppliedDiscount | null>(null)
  const [manualBookingResult, setManualBookingResult] = useState<{
    booking: Booking
    chosenAmount: number
  } | null>(null)
  const restoredPendingRef = useRef(false)

  useEffect(() => {
    if (restoredPendingRef.current) return
    restoredPendingRef.current = true
    const pending = readPendingInstapay()
    if (!pending) return
    const urlTrip = searchParams.get("trip")
    const pendingTripId =
      typeof pending.booking.trip_id === "string"
        ? pending.booking.trip_id
        : undefined
    if (urlTrip && pendingTripId && urlTrip !== pendingTripId) {
      clearPendingInstapay()
      return
    }
    setManualBookingResult(pending)
    // Once the supplier confirms (or cancels) it, there is nothing left to pay.
    void settlePendingInstapay(pending).then((settled) => {
      if (!settled) return
      setManualBookingResult((current) =>
        current?.booking.ID === pending.booking.ID ? null : current,
      )
    })
  }, [searchParams])

  const navigateToStep = useCallback(
    (nextStep: number, mode: "push" | "replace", tripId?: string) => {
      const p = new URLSearchParams(searchParams.toString())
      p.set("step", String(nextStep))
      const tid = tripId ?? selectedTrip?.id ?? tripParam ?? undefined
      if (tid) p.set("trip", tid)
      const qs = p.toString()
      const url = qs ? `${pathname}?${qs}` : pathname
      // Next integrates the History API with useSearchParams. Changing a form
      // step should not refetch the server layout or wait for the network.
      if (mode === "replace") window.history.replaceState(null, "", url)
      else window.history.pushState(null, "", url)
      window.scrollTo({ top: 0, behavior: "smooth" })
    },
    [pathname, searchParams, selectedTrip?.id, tripParam],
  )

  const copyBookingRef = useCallback(
    async (ref: string) => {
      try {
        await navigator.clipboard.writeText(ref)
        addToast(t("instapayRefCopied"), "success")
      } catch {
        window.prompt(t("bookingRef"), ref)
      }
    },
    [addToast, t],
  )

  const startNewBooking = useCallback(() => {
    clearPendingInstapay()
    setManualBookingResult(null)
    navigateToStep(1, "push")
  }, [navigateToStep])

  // --- NEW: useRef to store previous trip id ---
  const prevTripIdRef = useRef<string | null>(null)
  /** Skip step 1 once when loading /book?trip=... so user lands on the form; reset on new mount. */
  const didAutoAdvanceRef = useRef(false)

  const resourceLabels: Record<ResourceType, string> = {
    kayak: t("resourceKayak"),
    water_cycle: t("resourceWaterCycle"),
    sup: t("resourceSup"),
  }
  const durationLabels: Record<number, string> = {
    1: t("duration1h"),
    2: t("duration2h"),
    3: t("duration3h"),
    4: t("duration4h"),
    5: t("duration5h"),
    6: t("duration6h"),
  }

  const formSchema = useMemo(
    () =>
      createBookingFormSchema(
        {
          nameMin: tv("nameMin"),
          phoneRequired: tv("phoneRequired"),
          phoneMobileEgypt: tv("phoneMobileEgypt"),
          dateRequired: tv("dateRequired"),
          dateInvalid: tv("dateInvalid"),
          dateTimePast: tv("dateTimePast"),
          bookingTimeRange: tv("bookingTimeRange"),
          numberInvalid: tv("numberInvalid"),
          minOneGuest: tv("minOneGuest"),
          minOne: tv("minOne"),
          kidsMinOne: t("kidsMinOne"),
          adultsMinOne: tv("adultsMinOne"),
          maxGuestsError: (max) => t("maxGuestsError", { max }),
          minGuestsError: (min) => t("minGuestsError", { min }),
          guestMixSumError: (total) => t("guestMixSumError", { total }),
        },
        selectedTrip?.max_guests,
        selectedTrip?.is_tour ? 1 : (selectedTrip?.min_guests ?? 1),
      ),
    [selectedTrip, t, tv],
  )

  // Fetch trips
  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 15_000)
    async function fetchTrips() {
      setTripsLoading(true)
      setTripsError(false)
      try {
        const { data, error } = await getTrips(locale, undefined, locationParam ?? undefined, {
          publicStatus: "available",
          signal: controller.signal,
        })
        if (cancelled) return
        if (error || !data) {
          setTripsError(true)
          return
        }
        setTrips(data)
      } catch {
        if (!cancelled) setTripsError(true)
      } finally {
        window.clearTimeout(timeout)
        if (!cancelled) setTripsLoading(false)
      }
    }
    void fetchTrips()
    return () => {
      cancelled = true
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [locale, tripsRetry, locationParam])

  // Selection changes reuse the loaded list instead of downloading it again.
  useEffect(() => {
    if (tripsLoading || tripsError) return
    const trip = trips.find((item) => item.id === tripParam) ?? null
    setSelectedTrip(trip)
    const p = new URLSearchParams(window.location.search)
    if (trip && !p.has("step") && !didAutoAdvanceRef.current && !readPendingInstapay()) {
      didAutoAdvanceRef.current = true
      p.set("step", "2")
      window.history.replaceState(null, "", `${pathname}?${p.toString()}`)
    } else if (!trip && p.get("step") !== "1" && p.has("step")) {
      p.set("step", "1")
      window.history.replaceState(null, "", `${pathname}?${p.toString()}`)
    }
  }, [trips, tripParam, tripsLoading, tripsError, pathname])

  // 10:00 Cairo tomorrow — the bookable window is Cairo opening hours, so
  // seeding from the device clock would start a visitor abroad outside it.
  const defaultTomorrow = useMemo(() => {
    const cairoNow = siteWallClock(new Date())
    cairoNow.setDate(cairoNow.getDate() + 1)
    return siteWallTimeToUtc(localYmd(cairoNow), 10, 0)
  }, [])

  const form = useForm<BookingFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      full_name: "",
      phone: "",
      booking_date: defaultTomorrow,
      resource_type: "kayak",
      guests: 1,
      has_kids_1_6: false,
      kids_1_6: 0,
      has_kids_7_12: false,
      kids_7_12: 0,
      guest_mix: "local",
      local_guests: 1,
      foreigner_guests: 0,
      duration: 1,
      wants_guide: false,
      hear_about_us: "",
      referral_text: "",
    },
  })

  // --- FIX: Avoid calling setState synchronously in effect ---
  // Move logic for guestsMode ("preset"/"custom") determination and guest form value capping
  // out of effect and derive it from selectedTrip via state and useMemo, updating state only when necessary

  // Determine what guestsMode should be for new selectedTrip
  useEffect(() => {
    if (!selectedTrip) return

    const maxG = selectedTrip.max_guests
    const minG = selectedTrip.is_tour ? 1 : (selectedTrip.min_guests ?? 1)
    const currentGuests = Number(form.getValues("guests")) || 1
    const nextGuests = Math.min(maxG, Math.max(minG, currentGuests))
    form.setValue("guests", nextGuests, { shouldValidate: true })
    setGuestsMode(minG > 5 || nextGuests > 5 ? "custom" : "preset")

    prevTripIdRef.current = selectedTrip.id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTrip?.id, form])

  const watchedBookingDate = useWatch({
    control: form.control,
    name: "booking_date",
  })
  const watchedResourceType = useWatch({
    control: form.control,
    name: "resource_type",
  })
  const availabilityYmd = toSiteYmd(watchedBookingDate)
  const availableResourceTypes = useMemo(
    () =>
      availability == null
        ? [...RESOURCE_TYPES]
        : RESOURCE_TYPES.filter((resourceType) => (availability.capacity[resourceType] ?? 0) > 0),
    [availability],
  )

  useEffect(() => {
    if (!selectedTrip) {
      setAvailability(null)
      return
    }
    let cancelled = false
    setAvailability(null)
    void getOpsAvailability(selectedTrip.id, availabilityYmd).then(({ data }) => {
      if (cancelled || !data) return
      setAvailability(data)
      const offered = RESOURCE_TYPES.filter(
        (resourceType) => (data.capacity[resourceType] ?? 0) > 0,
      )
      const current = form.getValues("resource_type")
      if (offered.length > 0 && !offered.includes(current)) {
        form.setValue("resource_type", offered[0], { shouldValidate: true })
      }
    })
    return () => {
      cancelled = true
    }
  }, [availabilityYmd, form, selectedTrip])
  const watchedGuests = useWatch({ control: form.control, name: "guests" })
  const watchedHasKids16 = useWatch({
    control: form.control,
    name: "has_kids_1_6",
  })
  const watchedKids16 = useWatch({ control: form.control, name: "kids_1_6" })
  const watchedHasKids712 = useWatch({
    control: form.control,
    name: "has_kids_7_12",
  })
  const watchedKids712 = useWatch({ control: form.control, name: "kids_7_12" })
  const watchedGuestMix = useWatch({
    control: form.control,
    name: "guest_mix",
  })
  const watchedLocalGuests = useWatch({
    control: form.control,
    name: "local_guests",
  })
  const watchedForeignerGuests = useWatch({
    control: form.control,
    name: "foreigner_guests",
  })
  const watchedDuration = useWatch({ control: form.control, name: "duration" })
  const watchedFullName = useWatch({ control: form.control, name: "full_name" })
  const watchedPhone = useWatch({ control: form.control, name: "phone" })
  const watchedHearAboutUs = useWatch({
    control: form.control,
    name: "hear_about_us",
  })
  const watchedReferralText = useWatch({
    control: form.control,
    name: "referral_text",
  })

  const kids1to6 = watchedHasKids16 ? Number(watchedKids16) || 0 : 0
  const kids7to12 = watchedHasKids712 ? Number(watchedKids712) || 0 : 0
  const totalGuests = Number(watchedGuests) || 0
  const adultsCount = totalGuests - kids1to6 - kids7to12

  useEffect(() => {
    if (!selectedTrip) return
    const maxG = selectedTrip.max_guests
    const minG = selectedTrip.is_tour ? 1 : (selectedTrip.min_guests ?? 1)
    const guests = Number(form.getValues("guests")) || 0
    const clamped = Math.min(maxG, Math.max(minG, guests))
    if (clamped === guests) return
    form.setValue("guests", clamped, { shouldValidate: true })
  }, [selectedTrip, totalGuests, form])

  // When guest_mix changes, keep local/foreigner in sync with total.
  useEffect(() => {
    if (watchedGuestMix === "local") {
      form.setValue("local_guests", totalGuests)
      form.setValue("foreigner_guests", 0)
    } else if (watchedGuestMix === "foreigner") {
      form.setValue("foreigner_guests", totalGuests)
      form.setValue("local_guests", 0)
    }
  }, [watchedGuestMix, totalGuests, form])

  /** Keep a leading "+" for international input; digits only, max 15 per E.164. */
  const sanitizePhoneInput = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, 15)
    return raw.trimStart().startsWith("+") ? `+${digits}` : digits
  }

  const handleUseMyData = () => {
    if (!user) return
    const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ")
    form.setValue("full_name", fullName)
    if (user.phone_number) {
      // Egyptian numbers prefill in the familiar local form; anything else
      // keeps the stored international number as-is.
      const local = parseStoredPhoneToLocal(user.phone_number)
      form.setValue("phone", local ?? sanitizePhoneInput(user.phone_number))
    }
  }

  const totalAmount = useMemo(
    () =>
      calculateBookingTotal({
        trip: selectedTrip,
        guestMix: watchedGuestMix,
        guests: Number(watchedGuests) || 0,
        localGuests: Number(watchedLocalGuests) || 0,
        foreignerGuests: Number(watchedForeignerGuests) || 0,
        duration: Number(watchedDuration) || 1,
      }),
    [
      selectedTrip,
      watchedGuestMix,
      watchedGuests,
      watchedLocalGuests,
      watchedForeignerGuests,
      watchedDuration,
    ],
  )
  const payableTotal = appliedDiscount?.total ?? totalAmount

  // Scroll to the first message the form shows. Looking the field up by
  // `name` found nothing for the date/time picker, so the page stayed at the
  // Next button and the visitor never saw what was wrong.
  const scrollToFirstFormError = useCallback(() => {
    // Wait a moment so the messages (and step 2, when coming back from the
    // confirm step) have rendered.
    window.setTimeout(() => {
      const message = document.querySelector('[data-slot="form-message"]')
      const target = message?.closest('[data-slot="form-item"]') ?? message
      target?.scrollIntoView({ behavior: "smooth", block: "center" })
    }, 150)
  }, [])

  const handleSubmit = form.handleSubmit(async (values) => {
    if (!selectedTrip) return
    const phoneNumber = phoneToE164(values.phone) ?? values.phone
    setSubmitLoading(true)
    const booking_date = formatISO(values.booking_date)

    let localGuests = 0
    let foreignerGuests = 0
    if (values.guest_mix === "local") {
      localGuests = totalGuests
    } else if (values.guest_mix === "foreigner") {
      foreignerGuests = totalGuests
    } else {
      localGuests = values.local_guests
      foreignerGuests = values.foreigner_guests
    }

    const needsReferral =
      values.hear_about_us === "friend" || values.hear_about_us === "other"

    const chargeTotal = appliedDiscount?.total ?? totalAmount
    const minPayment = minimumDeposit(chargeTotal)
    const chosenAmount =
      chargeTotal === 0
        ? 0
        : paymentAmount >= minPayment
          ? paymentAmount
          : chargeTotal

    const bookingPayload = {
      trip_id: selectedTrip.id,
      ...(appliedDiscount ? { discount_code: appliedDiscount.code } : {}),
      full_name: values.full_name.trim(),
      phone_number: phoneNumber,
      booking_date,
      resource_type: values.resource_type,
      quantity: values.guests,
      local_guests: localGuests,
      foreigner_guests: foreignerGuests,
      adults: values.guests - kids1to6 - kids7to12,
      kids_1_6: kids1to6,
      kids_7_12: kids7to12,
      duration: values.duration,
      wants_guide: false,
      played_before: values.played_before,
      hear_about_us: values.hear_about_us || "",
      referral_text: needsReferral ? values.referral_text.trim() : "",
      ...(PAYMENT_METHOD === "instapay"
        ? { declared_amount: chosenAmount }
        : {}),
    }

    if (PAYMENT_METHOD === "instapay") {
      const result = await bookingsApi.createManualBooking(bookingPayload)
      setSubmitLoading(false)
      if (result.error) {
        if (result.code === "TRIP_UNAVAILABLE") {
          addToast(t("tripUnavailable"), "error")
          return
        }
        if (isDiscountErrorCode(result.code)) {
          addToast(t(`discountError_${result.code}` as "discountError_NOT_FOUND"), "error")
          return
        }
        if (result.code === "MINIMUM_GUESTS") {
          addToast(
            t("minGuestsError", { min: selectedTrip.min_guests ?? 1 }),
            "error",
          )
          return
        }
        const isConflict =
          result.code === "NO_AVAILABILITY" ||
          result.error.toLowerCase().includes("availability") ||
          result.error.toLowerCase().includes("no availability") ||
          result.error.includes("409")
        addToast(isConflict ? t("noAvailability") : result.error, "error")
        return
      }
      if (result.data?.booking) {
        const bookingResult = { booking: result.data.booking, chosenAmount }
        setManualBookingResult(bookingResult)
        if ((result.data.booking.amount ?? chargeTotal) > 0) {
          writePendingInstapay(bookingResult)
        } else {
          clearPendingInstapay()
        }
        window.scrollTo({ top: 0, behavior: "smooth" })
      }
      return
    }

    const result = await bookingsApi.createBooking(bookingPayload)
    setSubmitLoading(false)
    if (result.error) {
      if (result.code === "TRIP_UNAVAILABLE") {
        addToast(t("tripUnavailable"), "error")
        return
      }
      if (result.code === "MINIMUM_GUESTS") {
        addToast(
          t("minGuestsError", { min: selectedTrip.min_guests ?? 1 }),
          "error",
        )
        return
      }
      const isConflict =
        result.code === "NO_AVAILABILITY" ||
        result.error.toLowerCase().includes("availability") ||
        result.error.toLowerCase().includes("no availability") ||
        result.error.includes("409")
      addToast(isConflict ? t("noAvailability") : result.error, "error")
      return
    }
    if (result.data?.payment_url) {
      const b = result.data.booking
      const orderRef = b?.order_ref
      if (orderRef && b) {
        const policy = selectedTrip.cancelation_policy
        const cache: SuccessCache = {
          order_ref: orderRef,
          trip: {
            id: selectedTrip.id,
            name: selectedTrip.name,
            currency: selectedTrip.currency,
            refundable: selectedTrip.refundable,
            cancelation_policy:
              typeof policy === "object" && policy !== null
                ? (policy as { ar: string; en: string })
                : undefined,
            destinations: (selectedTrip.destinations ?? []).map((d) => ({
              id: d.id,
              name: d.name,
              lat: d.lat,
              lng: d.lng,
              image: d.image,
              operating_hours: d.operating_hours,
            })),
          },
          summary: {
            full_name: values.full_name.trim(),
            booking_date,
            quantity: b.quantity ?? totalGuests,
            local_guests: localGuests,
            foreigner_guests: foreignerGuests,
            adults: adultsCount,
            kids_1_6: kids1to6,
            kids_7_12: kids7to12,
            amount: b.amount ?? 0,
          },
        }
        try {
          sessionStorage.setItem(SUCCESS_CACHE_KEY, JSON.stringify(cache))
        } catch {
          /* storage full or disabled */
        }
      }
      // Navigate to payment gateway (full page redirect)
      window.location.assign(result.data.payment_url)
    }
  }, () => {
    // The confirm step shows no fields, so a value that went stale while the
    // visitor was reviewing (most often a time that has now passed) made the
    // submit button silently do nothing. Send them back to fix it.
    addToast(t("validationFailed"), "error")
    navigateToStep(2, "push")
    scrollToFirstFormError()
  })

  return (
    <>
      {/* Content */}
      <section className="bg-duck-cyan/80 pt-24 md:pt-32 pb-20 px-4 md:px-10">
        <div className="max-w-3xl mx-auto">
          <div
            className="bg-white rounded-3xl shadow-lg p-8 md:p-10"
            dir={locale === "ar" ? "rtl" : "ltr"}
          >
            {/* Step indicator */}
            <div
              className="flex justify-center gap-1 sm:gap-2 mb-8 pb-8 border-b border-border/60"
              dir="ltr"
            >
              {([
                [1, t("stepLabelTrip")],
                [2, t("stepLabelDetails")],
                [3, t("stepLabelConfirm")],
                [4, t("stepLabelPay")],
              ] as const).map(([s, label], index, steps) => {
                const isDone = manualBookingResult ? s < 4 : step > s
                const isActive = manualBookingResult ? s === 4 : step === s
                return (
                  <div
                    key={s}
                    className={`flex items-center gap-1 ${
                      isActive
                        ? "text-duck-cyan font-semibold"
                        : isDone
                          ? "text-duck-cyan/90"
                          : "text-text-muted"
                    }`}
                  >
                    <span className="flex flex-col items-center gap-1">
                      <span
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-sm ${
                          isActive
                            ? "bg-duck-cyan text-duck-navy"
                            : isDone
                              ? "bg-duck-cyan/15 text-duck-cyan"
                              : "bg-muted text-text-muted"
                        }`}
                      >
                        {isDone ? <Check className="w-4 h-4" /> : s}
                      </span>
                      <span className="text-[10px] sm:text-xs font-medium leading-none">
                        {label}
                      </span>
                    </span>
                    {index < steps.length - 1 && (
                      <span className="w-3 sm:w-5 h-0.5 bg-duck-cyan/20 mb-4" />
                    )}
                  </div>
                )
              })}
            </div>

            {/* Step 1: Trip selection */}
            {!manualBookingResult && step === 1 && (
              <div className="space-y-8">
                <h2 className="text-text-dark text-2xl font-bold">
                  {t("step1Title")}
                </h2>
                <p className="rounded-xl border border-amber-200/80 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                  {t("priceEgyptiansOnlyNote")}
                </p>
                {!tripsLoading && !tripsError && tripParam && !selectedTrip && (
                  <p role="status" className="rounded-xl bg-amber-50 p-4 text-amber-950">{t("tripUnavailable")}</p>
                )}
                {tripsError ? (
                  <div role="alert" className="space-y-3 rounded-xl bg-red-50 p-4 text-red-900">
                    <p>{t("tripsLoadError")}</p>
                    <Button type="button" variant="outline" onClick={() => setTripsRetry((value) => value + 1)}>{t("retryLoading")}</Button>
                  </div>
                ) : tripsLoading ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    {[1, 2, 3, 4].map((i) => (
                      <div
                        key={i}
                        className="h-64 rounded-2xl bg-gray-100 animate-pulse"
                      />
                    ))}
                  </div>
                ) : trips.length === 0 ? (
                  <p className="text-text-body text-center py-12">
                    {t("noTrips")}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 p-2">
                    {trips.map((trip) => {
                      const name = getLocalizedText(
                        trip.name,
                        locale,
                        t("defaultTripName"),
                      )
                      const description = getLocalizedText(
                        trip.description,
                        locale,
                        "",
                      )
                      const rawImage = getTripImage(trip.images)
                      const imageSrc = resolveImageUrl(rawImage)
                      const isSelected = selectedTrip?.id === trip.id
                      return (
                        <button
                          key={trip.id}
                          type="button"
                          data-testid="trip-card"
                          onClick={() => {
                            setSelectedTrip(trip)
                            navigateToStep(2, "push", trip.id)
                          }}
                          className={`cursor-pointer text-start rounded-2xl overflow-hidden shadow-[0_4px_30px_rgba(0,0,0,0.06)] h-fit bg-white flex flex-col transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-duck-cyan focus-visible:ring-offset-2 ${
                            isSelected
                              ? "ring-2 ring-duck-cyan ring-offset-2"
                              : "hover:shadow-lg"
                          }`}
                        >
                          <div className="relative h-40 w-full overflow-hidden">
                            <ImageWithLogoFallback
                              src={imageSrc}
                              alt={name}
                              fill
                              sizes="(max-width: 640px) 100vw, 400px"
                              className="object-cover"
                              fallbackClassName="object-contain bg-gray-100 p-6"
                            />
                            {isSelected && (
                              <div className="absolute top-3 end-3 w-8 h-8 rounded-full bg-duck-cyan flex items-center justify-center">
                                <Check className="w-4 h-4 text-duck-navy" />
                              </div>
                            )}
                            <span
                              className={`absolute top-3 start-3 text-xs font-medium px-2 py-0.5 rounded-full ${
                                trip.is_tour
                                  ? "bg-purple-100 text-purple-700"
                                  : "bg-blue-100 text-blue-700"
                              }`}
                            >
                              {trip.is_tour ? t("tour") : t("trip")}
                            </span>
                          </div>
                          <div className="p-4">
                            <h3 className="text-text-dark font-bold text-lg mb-1">
                              {name}
                            </h3>
                            {description ? (
                              <p className="text-text-body text-sm leading-relaxed line-clamp-3 mb-2">
                                {description}
                              </p>
                            ) : null}
                            <div className="text-duck-cyan">
                              <TripListingPrices
                                trip={trip}
                                egyptiansOfferLabel={t(
                                  "egyptiansSpecialOffer",
                                  {
                                    price: formatCurrency(
                                      trip.price,
                                      trip.currency,
                                      locale,
                                    ),
                                  },
                                )}
                                perHourSuffix={
                                  trip.is_tour ? t("perHour") : undefined
                                }
                                locale={locale}
                              />
                            </div>
                            <p className="text-text-muted text-sm mt-1">
                              {tripDurationLabel(
                                trip,
                                locale,
                                t("hour"),
                                t("hours"),
                              )}
                            </p>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Step 2: Contact info */}
            {!manualBookingResult && step === 2 && (
              <Form {...form}>
                <form className="space-y-8">
                  <h2 className="text-text-dark text-2xl font-bold">
                    {t("step2Title")}
                  </h2>
                  {user && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleUseMyData}
                      className="rounded-full gap-2 border-duck-cyan text-duck-cyan hover:bg-duck-cyan/10"
                    >
                      <User className="w-4 h-4" />
                      {t("useMyData")}
                    </Button>
                  )}
                  <FormField
                    control={form.control}
                    name="full_name"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-text-dark font-medium">
                          {t("fullName")}{" "}
                          <span className="text-red-500">*</span>
                        </FormLabel>
                        <FormControl>
                          <Input
                            placeholder={t("fullNamePlaceholder")}
                            className="rounded-lg border-black/20 focus-visible:ring-duck-cyan focus-visible:border-duck-cyan"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="phone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-text-dark font-medium">
                          {t("phone")} <span className="text-red-500">*</span>
                        </FormLabel>
                        <FormControl>
                          <Input
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel"
                            placeholder={t("phonePlaceholder")}
                            dir="ltr"
                            maxLength={16}
                            className="rounded-lg border-black/20 focus-visible:ring-duck-cyan focus-visible:border-duck-cyan"
                            {...field}
                            onChange={(e) => {
                              field.onChange(sanitizePhoneInput(e.target.value))
                            }}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="booking_date"
                    render={({ field }) => (
                      <FormItem className="flex flex-col">
                        <FormLabel className="text-text-dark font-medium">
                          {t("bookingDate")}{" "}
                          <span className="text-red-500">*</span>
                        </FormLabel>
                        <FormControl>
                          <BookingScheduleField
                            key={locale}
                            name={field.name}
                            value={field.value}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            locale={locale}
                            resourceType={watchedResourceType}
                            quantity={watchedGuests}
                            availability={availability}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="resource_type"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-text-dark font-medium">
                          {t("resourceType")}{" "}
                          <span className="text-red-500">*</span>
                        </FormLabel>
                        <Select
                          dir={locale === "ar" ? "rtl" : "ltr"}
                          onValueChange={field.onChange}
                          value={field.value}
                        >
                          <FormControl>
                            <SelectTrigger className="rounded-lg border-black/20 max-w-full!">
                              <SelectValue placeholder={t("selectType")} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {availableResourceTypes.map((rt) => (
                              <SelectItem key={rt} value={rt}>
                                {resourceLabels[rt]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="guests"
                    render={({ field }) => {
                      const maxG = selectedTrip?.max_guests ?? 5
                      const minG = selectedTrip?.is_tour
                        ? 1
                        : (selectedTrip?.min_guests ?? 1)
                      const presetMax = Math.min(5, maxG)
                      const guestOptions = Array.from(
                        { length: Math.max(0, presetMax - minG + 1) },
                        (_, i) => i + minG,
                      )
                      const showMoreOption = maxG > 5

                      return (
                        <FormItem>
                          <FormLabel className="text-text-dark font-medium">
                            {t("totalGuests")}{" "}
                            <span className="text-red-500">*</span>
                          </FormLabel>
                          {guestsMode === "preset" ? (
                            <Select
                              dir={locale === "ar" ? "rtl" : "ltr"}
                              value={String(field.value)}
                              onValueChange={(val) => {
                                if (val === "more") {
                                  setGuestsMode("custom")
                                  field.onChange(Math.max(6, minG))
                                } else {
                                  field.onChange(Number(val))
                                }
                              }}
                            >
                              <FormControl>
                                <SelectTrigger className="rounded-lg border-black/20 max-w-full!">
                                  <SelectValue />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {guestOptions.map((n) => (
                                  <SelectItem
                                    key={n}
                                    value={String(n)}
                                    className="py-3"
                                  >
                                    {n}
                                  </SelectItem>
                                ))}
                                {showMoreOption && (
                                  <SelectItem
                                    value="more"
                                    className="py-3 text-duck-cyan font-medium"
                                  >
                                    {t("guestsMore")}
                                  </SelectItem>
                                )}
                              </SelectContent>
                            </Select>
                          ) : (
                            <div className="flex items-center gap-3">
                              <FormControl>
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  min={Math.max(6, minG)}
                                  max={maxG}
                                  placeholder={t("guestsCustomPlaceholder")}
                                  className="rounded-lg border-black/20 flex-1"
                                  value={field.value}
                                  onChange={(e) => {
                                    const v = e.target.value
                                    field.onChange(v === "" ? "" : Number(v))
                                  }}
                                />
                              </FormControl>
                              <button
                                type="button"
                                onClick={() => {
                                  setGuestsMode("preset")
                                  field.onChange(
                                    Math.max(minG, Math.min(field.value, presetMax)),
                                  )
                                }}
                                className="text-sm text-duck-cyan whitespace-nowrap hover:underline"
                              >
                                {t("guestsBackToSelect")}
                              </button>
                            </div>
                          )}
                          <FormMessage />
                          {selectedTrip ? (
                            <p className="text-xs text-text-muted">
                              {t("totalGuestsHint")}{" "}
                              {minG > 1
                                ? `${t("minGuests", { min: minG })}. `
                                : ""}
                              {t("maxGuests", { max: selectedTrip.max_guests })}
                            </p>
                          ) : null}
                        </FormItem>
                      )
                    }}
                  />

                  <div className="space-y-3 rounded-xl border border-black/10 p-4">
                    <p className="text-text-dark font-medium">
                      {t("guestsBreakdownTitle")}
                    </p>
                    <div className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2">
                      <span className="text-sm text-text-dark">
                        {t("adultsAutoLabel")}
                      </span>
                      <span className="text-sm font-semibold tabular-nums text-text-dark">
                        {Math.max(0, adultsCount)}
                      </span>
                    </div>
                    <FormField
                      control={form.control}
                      name="has_kids_1_6"
                      render={({ field }) => (
                        <FormItem>
                          <div className="flex items-center gap-3">
                            <FormControl>
                              <Checkbox
                                checked={field.value}
                                onCheckedChange={(checked) => {
                                  const on = Boolean(checked)
                                  field.onChange(on)
                                  if (!on) form.setValue("kids_1_6", 0)
                                  else if (!form.getValues("kids_1_6")) {
                                    form.setValue("kids_1_6", 1)
                                  }
                                }}
                              />
                            </FormControl>
                            <FormLabel className="font-normal">
                              {t("kids1to6Label")}
                            </FormLabel>
                          </div>
                          {field.value ? (
                            <FormField
                              control={form.control}
                              name="kids_1_6"
                              render={({ field: countField }) => (
                                <FormItem>
                                  <FormLabel className="text-xs text-text-muted">
                                    {t("kidsCountLabel")}
                                  </FormLabel>
                                  <FormControl>
                                    <Input
                                      type="number"
                                      inputMode="numeric"
                                      min={1}
                                      className="rounded-lg border-black/20 max-w-32"
                                      value={countField.value}
                                      onChange={(e) => {
                                        const v = e.target.value
                                        countField.onChange(
                                          v === "" ? 0 : Number(v),
                                        )
                                      }}
                                    />
                                  </FormControl>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />
                          ) : null}
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="has_kids_7_12"
                      render={({ field }) => (
                        <FormItem>
                          <div className="flex items-center gap-3">
                            <FormControl>
                              <Checkbox
                                checked={field.value}
                                onCheckedChange={(checked) => {
                                  const on = Boolean(checked)
                                  field.onChange(on)
                                  if (!on) form.setValue("kids_7_12", 0)
                                  else if (!form.getValues("kids_7_12")) {
                                    form.setValue("kids_7_12", 1)
                                  }
                                }}
                              />
                            </FormControl>
                            <FormLabel className="font-normal">
                              {t("kids7to12Label")}
                            </FormLabel>
                          </div>
                          {field.value ? (
                            <FormField
                              control={form.control}
                              name="kids_7_12"
                              render={({ field: countField }) => (
                                <FormItem>
                                  <FormLabel className="text-xs text-text-muted">
                                    {t("kidsCountLabel")}
                                  </FormLabel>
                                  <FormControl>
                                    <Input
                                      type="number"
                                      inputMode="numeric"
                                      min={1}
                                      className="rounded-lg border-black/20 max-w-32"
                                      value={countField.value}
                                      onChange={(e) => {
                                        const v = e.target.value
                                        countField.onChange(
                                          v === "" ? 0 : Number(v),
                                        )
                                      }}
                                    />
                                  </FormControl>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />
                          ) : null}
                        </FormItem>
                      )}
                    />
                    <p className="text-xs text-text-muted">{t("kidsPriceHint")}</p>
                    <div className="flex items-center justify-between rounded-lg border-2 border-duck-cyan/40 bg-duck-cyan/10 px-3 py-2.5">
                      <span className="text-sm font-bold tracking-wide text-duck-navy">
                        {t("totalGuests")}
                      </span>
                      <span className="text-lg font-bold tabular-nums text-duck-navy">
                        {totalGuests}
                      </span>
                    </div>
                    <p className="sr-only">
                      {t("totalGuestsLabel", { count: totalGuests })}
                    </p>
                  </div>

                  {/* Guest mix: locals / foreigners split */}
                  <FormField
                    control={form.control}
                    name="guest_mix"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-text-dark font-medium">
                          {t("guestsMixLabel")}{" "}
                          <span className="text-red-500">*</span>
                        </FormLabel>
                        <Select
                          dir={locale === "ar" ? "rtl" : "ltr"}
                          value={field.value}
                          onValueChange={(val) =>
                            field.onChange(val as GuestMix)
                          }
                        >
                          <FormControl>
                            <SelectTrigger className="rounded-lg border-black/20 max-w-full!">
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="local">
                              {t("guestsMixLocal")}
                            </SelectItem>
                            <SelectItem value="foreigner">
                              {t("guestsMixForeigner")}
                            </SelectItem>
                            <SelectItem value="mixed">
                              {t("guestsMixMixed")}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {watchedGuestMix === "mixed" && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <FormField
                        control={form.control}
                        name="local_guests"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-text-dark font-medium">
                              {t("localGuestsLabel")}
                            </FormLabel>
                            <FormControl>
                              <Input
                                type="number"
                                inputMode="numeric"
                                min={0}
                                className="rounded-lg border-black/20"
                                value={field.value}
                                onChange={(e) => {
                                  const v = e.target.value
                                  field.onChange(v === "" ? 0 : Number(v))
                                }}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="foreigner_guests"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-text-dark font-medium">
                              {t("foreignerGuestsLabel")}
                            </FormLabel>
                            <FormControl>
                              <Input
                                type="number"
                                inputMode="numeric"
                                min={0}
                                className="rounded-lg border-black/20"
                                value={field.value}
                                onChange={(e) => {
                                  const v = e.target.value
                                  field.onChange(v === "" ? 0 : Number(v))
                                }}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <p className="text-xs text-text-muted sm:col-span-2">
                        {t("guestMixSumHint", {
                          total: totalGuests,
                          sum:
                            (Number(watchedLocalGuests) || 0) +
                            (Number(watchedForeignerGuests) || 0),
                        })}
                      </p>
                    </div>
                  )}

                  {selectedTrip?.is_tour && (
                    <FormField
                      control={form.control}
                      name="duration"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-text-dark font-medium">
                            {t("duration")}{" "}
                            <span className="text-red-500">*</span>
                          </FormLabel>
                          <Select
                            dir={locale === "ar" ? "rtl" : "ltr"}
                            value={String(field.value)}
                            onValueChange={(val) => field.onChange(Number(val))}
                          >
                            <FormControl>
                              <SelectTrigger className="rounded-lg border-black/20 max-w-full!">
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {[1, 2, 3, 4, 5, 6].map((h) => (
                                <SelectItem
                                  key={h}
                                  value={String(h)}
                                  className="py-3"
                                >
                                  {durationLabels[h]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}

                  {selectedTrip?.guide_mandatory ? (
                    <div className="rounded-xl border border-duck-cyan/20 bg-duck-cyan/5 p-4 text-sm text-text-dark">
                      <p className="font-medium">{t("captainIncluded")}</p>
                    </div>
                  ) : null}

                  {/* Played Before */}
                  <FormField
                    control={form.control}
                    name="played_before"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-text-dark font-medium">
                          {t("playedBeforeLabel")}{" "}
                          <span className="text-text-muted font-normal">
                            ({t("optional")})
                          </span>
                        </FormLabel>
                        <Select
                          dir={locale === "ar" ? "rtl" : "ltr"}
                          value={field.value === true ? "yes" : field.value === false ? "no" : ""}
                          onValueChange={(val) =>
                            field.onChange(val === "yes" ? true : val === "no" ? false : undefined)
                          }
                        >
                          <FormControl>
                            <SelectTrigger className="rounded-lg border-black/20 max-w-full!">
                              <SelectValue placeholder={t("selectYesNo")} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="yes">{t("yes")}</SelectItem>
                            <SelectItem value="no">{t("no")}</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {/* How did you hear about us */}
                  <FormField
                    control={form.control}
                    name="hear_about_us"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-text-dark font-medium">
                          {t("hearAboutUs")}{" "}
                          <span className="text-text-muted font-normal">
                            {t("hearAboutUsOptional")}
                          </span>
                        </FormLabel>
                        <Select
                          dir={locale === "ar" ? "rtl" : "ltr"}
                          value={field.value || undefined}
                          onValueChange={(val) =>
                            field.onChange(val as HearAboutUs)
                          }
                        >
                          <FormControl>
                            <SelectTrigger className="rounded-lg border-black/20 max-w-full!">
                              <SelectValue
                                placeholder={t("hearAboutUsPlaceholder")}
                              />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {HEAR_ABOUT_OPTIONS.map((opt) => (
                              <SelectItem key={opt} value={opt}>
                                {t(`hearAbout_${opt}`)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {(watchedHearAboutUs === "friend" ||
                    watchedHearAboutUs === "other") && (
                    <FormField
                      control={form.control}
                      name="referral_text"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-text-dark font-medium">
                            {t("referralText")}{" "}
                            <span className="text-text-muted font-normal">
                              {t("hearAboutUsOptional")}
                            </span>
                          </FormLabel>
                          <FormControl>
                            <Input
                              placeholder={t("referralTextPlaceholder")}
                              className="rounded-lg border-black/20 focus-visible:ring-duck-cyan focus-visible:border-duck-cyan"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}

                  <div className="flex gap-4">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => navigateToStep(1, "push")}
                      className="rounded-full border-text-dark"
                    >
                      <ChevronLeft className="w-4 h-4 ms-1 rtl:rotate-180" />
                      {t("previous")}
                    </Button>
                    <Button
                      type="button"
                      onClick={() => {
                        form.trigger().then((ok) => {
                          if (ok) {
                            navigateToStep(3, "push")
                          } else {
                            addToast(t("validationFailed"), "error")
                            scrollToFirstFormError()
                          }
                        })
                      }}
                      className="bg-duck-yellow text-duck-navy rounded-full px-10 py-3 font-medium hover:bg-duck-yellow-hover"
                    >
                      {t("next")}
                    </Button>
                  </div>
                </form>
              </Form>
            )}

            {/* Step 3: Review & pay */}
            {!manualBookingResult && step === 3 && selectedTrip && (
              <div className="space-y-8">
                <h2 className="text-text-dark text-2xl font-bold">
                  {t("step3Title")}
                </h2>
                <div className="bg-off-white rounded-2xl p-6 space-y-4">
                  <div className="flex justify-between items-start">
                    <span className="text-text-muted">{t("reviewTrip")}</span>
                    <span className="font-medium text-text-dark text-end">
                      {getLocalizedText(
                        selectedTrip.name,
                        locale,
                        t("defaultTripName"),
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">
                      {t("reviewDuration")}
                    </span>
                    <span>
                      {selectedTrip.is_tour
                        ? `${Number(watchedDuration) || 1} ${(Number(watchedDuration) || 1) === 1 ? t("hour") : t("hours")}`
                        : tripDurationLabel(
                            selectedTrip,
                            locale,
                            t("hour"),
                            t("hours"),
                          )}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">{t("reviewDate")}</span>
                    <span className="font-medium text-text-dark text-end">
                      {watchedBookingDate
                        ? formatBookingDayPhrase(
                            siteWallClock(watchedBookingDate),
                            locale,
                            {
                              today: t("relativeDayToday"),
                              tomorrow: t("relativeDayTomorrow"),
                              dayAfterTomorrow: t("relativeDayAfterTomorrow"),
                            },
                            siteWallClock(new Date()),
                          )
                        : "—"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">{t("reviewTime")}</span>
                    <span className="font-medium text-text-dark text-end">
                      {watchedBookingDate
                        ? formatBookingTime(siteWallClock(watchedBookingDate), locale)
                        : "—"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">
                      {t("reviewResourceType")}
                    </span>
                    <span>
                      {
                        resourceLabels[
                          (watchedResourceType || "kayak") as ResourceType
                        ]
                      }
                    </span>
                  </div>
                  {(() => {
                    const breakdown = calculateBookingBreakdown({
                      trip: selectedTrip,
                      guestMix: watchedGuestMix,
                      guests: totalGuests,
                      localGuests: Number(watchedLocalGuests) || 0,
                      foreignerGuests: Number(watchedForeignerGuests) || 0,
                      duration: Number(watchedDuration) || 1,
                    })
                    return (
                      <>
                        <div className="flex justify-between">
                          <span className="text-text-muted">
                            {t("reviewAdults")}
                          </span>
                          <span>{Math.max(0, adultsCount)}</span>
                        </div>
                        {kids1to6 > 0 ? (
                          <div className="flex justify-between">
                            <span className="text-text-muted">
                              {t("reviewKids1to6")}
                            </span>
                            <span>{kids1to6}</span>
                          </div>
                        ) : null}
                        {kids7to12 > 0 ? (
                          <div className="flex justify-between">
                            <span className="text-text-muted">
                              {t("reviewKids7to12")}
                            </span>
                            <span>{kids7to12}</span>
                          </div>
                        ) : null}
                        {breakdown.localCount > 0 ? (
                          <div className="flex justify-between">
                            <span className="text-text-muted">
                              {t("reviewLocalGuests", {
                                count: breakdown.localCount,
                              })}
                            </span>
                            <span>
                              {formatCurrency(
                                breakdown.localTotal,
                                selectedTrip.currency,
                                locale,
                              )}
                            </span>
                          </div>
                        ) : null}
                        {breakdown.foreignerCount > 0 ? (
                          <div className="flex justify-between">
                            <span className="text-text-muted">
                              {t("reviewForeignerGuests", {
                                count: breakdown.foreignerCount,
                              })}
                            </span>
                            <span>
                              {formatCurrency(
                                breakdown.foreignerTotal,
                                selectedTrip.currency,
                                locale,
                              )}
                            </span>
                          </div>
                        ) : null}
                        {appliedDiscount ? (
                          <>
                            <div className="flex justify-between border-t pt-3">
                              <span className="text-text-muted">
                                {t("reviewSubtotal")}
                              </span>
                              <span>
                                {formatCurrency(
                                  appliedDiscount.subtotal,
                                  selectedTrip.currency,
                                  locale,
                                )}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-text-muted">
                                {t("reviewDiscount", { code: appliedDiscount.code })}
                              </span>
                              <span>
                                {formatCurrency(
                                  appliedDiscount.discount,
                                  selectedTrip.currency,
                                  locale,
                                )}
                              </span>
                            </div>
                          </>
                        ) : null}
                        <div className="flex justify-between border-t pt-3">
                          <span className="text-text-muted">
                            {t("reviewTotal")}
                          </span>
                          <span className="font-bold text-duck-cyan">
                            {formatCurrency(
                              appliedDiscount?.total ?? breakdown.total,
                              selectedTrip.currency,
                              locale,
                            )}
                          </span>
                        </div>
                      </>
                    )
                  })()}
                  <div className="flex justify-between">
                    <span className="text-text-muted">{t("reviewName")}</span>
                    <span>{watchedFullName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">{t("reviewPhone")}</span>
                    <span dir="ltr">
                      {watchedPhone
                        ? (phoneToE164(watchedPhone) ?? watchedPhone)
                        : "—"}
                    </span>
                  </div>
                  {selectedTrip.guide_mandatory ? (
                    <div className="flex justify-between">
                      <span className="text-text-muted">
                        {t("reviewCaptain")}
                      </span>
                      <span>{t("reviewCaptainIncludedValue")}</span>
                    </div>
                  ) : null}
                  {watchedHearAboutUs ? (
                    <div className="flex justify-between">
                      <span className="text-text-muted">
                        {t("reviewHearAboutUs")}
                      </span>
                      <span>{t(`hearAbout_${watchedHearAboutUs}`)}</span>
                    </div>
                  ) : null}
                  {(watchedHearAboutUs === "friend" ||
                    watchedHearAboutUs === "other") &&
                  watchedReferralText ? (
                    <div className="flex justify-between">
                      <span className="text-text-muted">
                        {t("reviewReferral")}
                      </span>
                      <span className="text-end">{watchedReferralText}</span>
                    </div>
                  ) : null}
                </div>
                <DiscountCodeField
                  tripId={selectedTrip.id}
                  phone={(phoneToE164(watchedPhone || "") ?? watchedPhone) || ""}
                  quantity={totalGuests}
                  localGuests={
                    watchedGuestMix === "local"
                      ? totalGuests
                      : watchedGuestMix === "mixed"
                        ? Number(watchedLocalGuests) || 0
                        : 0
                  }
                  foreignerGuests={
                    watchedGuestMix === "foreigner"
                      ? totalGuests
                      : watchedGuestMix === "mixed"
                        ? Number(watchedForeignerGuests) || 0
                        : 0
                  }
                  duration={Number(watchedDuration) || 1}
                  currency={selectedTrip.currency}
                  locale={locale}
                  onChange={(next) => {
                    setAppliedDiscount(next)
                    setPaymentAmount(0)
                  }}
                />
                {PAYMENT_METHOD === "instapay" && payableTotal > 0 && (
                  <div className="rounded-2xl border border-duck-cyan/30 bg-duck-cyan/5 p-5 space-y-4">
                    <p className="font-semibold text-text-dark">
                      {t("paymentAmountTitle")}
                    </p>
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={() => setPaymentAmount(payableTotal)}
                        className={`flex-1 min-w-[140px] rounded-xl border-2 p-3 text-sm font-medium transition-colors ${
                          paymentAmount === payableTotal || paymentAmount === 0
                            ? "border-duck-cyan bg-duck-cyan/10 text-duck-navy"
                            : "border-border hover:border-duck-cyan/50"
                        }`}
                      >
                        <span className="block text-base font-bold">
                          {formatCurrency(payableTotal, selectedTrip.currency, locale)}
                        </span>
                        {/* flex-wrap so the badge drops to its own line on
                            narrow cards instead of colliding with the label. */}
                        <span className="flex flex-wrap items-center justify-center gap-1 mt-0.5">
                          {t("paymentAmountFull")}
                          <span className="text-xs bg-duck-cyan text-duck-navy px-1.5 py-0.5 rounded-full font-semibold">
                            {t("paymentAmountRecommended")}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPaymentAmount(minimumDeposit(payableTotal))
                        }
                        className={`flex-1 min-w-[140px] rounded-xl border-2 p-3 text-sm font-medium transition-colors ${
                          paymentAmount === minimumDeposit(payableTotal) &&
                          paymentAmount !== payableTotal
                            ? "border-duck-cyan bg-duck-cyan/10 text-duck-navy"
                            : "border-border hover:border-duck-cyan/50"
                        }`}
                      >
                        <span className="block text-base font-bold">
                          {formatCurrency(
                            minimumDeposit(payableTotal),
                            selectedTrip.currency,
                            locale,
                          )}
                        </span>
                        <span className="block mt-0.5">
                          {t("paymentAmountHalf")}
                        </span>
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-sm text-text-muted">
                        {t("paymentAmountCustomLabel")}
                      </p>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={minimumDeposit(payableTotal)}
                          max={payableTotal}
                          value={paymentAmount || payableTotal}
                          onChange={(e) => {
                            const v = Number(e.target.value)
                            setPaymentAmount(v)
                          }}
                          className="w-full rounded-lg border border-black/20 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-duck-cyan focus:border-duck-cyan"
                        />
                        <span className="text-sm text-text-muted whitespace-nowrap">
                          {selectedTrip.currency}
                        </span>
                      </div>
                      <p className="text-xs text-text-muted">
                        {t("paymentAmountMin", {
                          min: formatCurrency(
                            minimumDeposit(payableTotal),
                            selectedTrip.currency,
                            locale,
                          ),
                        })}
                      </p>
                    </div>
                    {paymentAmount > 0 && paymentAmount < payableTotal && (
                      <p className="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
                        {t("partialPaymentRemaining", {
                          remaining: formatCurrency(
                            payableTotal - paymentAmount,
                            selectedTrip.currency,
                            locale,
                          ),
                        })}
                      </p>
                    )}
                  </div>
                )}
                <Form {...form}>
                  <form onSubmit={handleSubmit} className="space-y-6">
                    {PAYMENT_METHOD === "instapay" ? (
                      <div className="rounded-xl border border-duck-cyan/30 bg-duck-cyan/5 p-4 space-y-1">
                        <p className="font-semibold text-duck-navy">
                          {payableTotal === 0 ? t("freeBookingTitle") : t("nextStepHeading")}
                        </p>
                        <p className="text-sm text-text-dark">
                          {payableTotal === 0 ? t("freeBookingNote") : t("nextStepInstapayNote")}
                        </p>
                      </div>
                    ) : null}
                    {/* Stacks on mobile: the submit label ("Confirm booking &
                        pay via InstaPay") is long, and Button's base styles are
                        whitespace-nowrap + shrink-0, so side-by-side it
                        overflowed the viewport on small screens. */}
                    <div className="flex flex-col sm:flex-row gap-3 sm:gap-4">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => navigateToStep(2, "push")}
                        disabled={submitLoading}
                        className="rounded-full border-text-dark w-full sm:w-auto"
                      >
                        <ChevronLeft className="w-4 h-4 ms-1 rtl:rotate-180" />
                        {t("previous")}
                      </Button>
                      <Button
                        type="submit"
                        disabled={submitLoading}
                        className="bg-duck-yellow text-duck-navy rounded-full px-6 sm:px-10 py-3 font-medium hover:bg-duck-yellow-hover w-full sm:w-auto h-auto whitespace-normal text-center"
                      >
                        {submitLoading
                          ? t("submitLoading")
                          : payableTotal === 0
                            ? t("submitFreeBooking")
                            : PAYMENT_METHOD === "instapay"
                              ? t("submitInstapay")
                              : t("proceedToPayment")}
                      </Button>
                    </div>
                  </form>
                </Form>
              </div>
            )}
            {/* Step 4: InstaPay confirmation */}
            {manualBookingResult && (
              <div className="space-y-6">
                {/* Deliberately NOT a green success state: at this point the
                    booking is only reserved. A checkmark here read as "done"
                    and users skipped paying. */}
                <div className="text-center space-y-2">
                  <div className="w-16 h-16 rounded-full bg-amber-100 flex items-center justify-center mx-auto">
                    <Clock className="w-8 h-8 text-amber-600" />
                  </div>
                  <h2 className="text-text-dark text-2xl font-bold">
                    {manualBookingResult.booking.amount === 0
                      ? t("freeBookingTitle")
                      : t("bookingCreated")}
                  </h2>
                  <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-sm">
                    {manualBookingResult.booking.amount === 0
                      ? t("freeBookingNote")
                      : t("bookingNotConfirmedYet")}
                  </p>
                  <p className="text-text-muted text-sm">
                    {t("bookingRef")}:{" "}
                    <span className="font-mono font-semibold text-duck-navy">
                      #{manualBookingResult.booking.ID}
                    </span>
                  </p>
                </div>

                <div className="bg-off-white rounded-2xl p-5 space-y-4">
                  <div className="flex justify-between items-center">
                    <span className="text-text-muted text-sm">
                      {t("amountToSend")}
                    </span>
                    <span className="font-bold text-xl text-duck-cyan">
                      {formatCurrency(
                        manualBookingResult.chosenAmount,
                        manualBookingResult.booking.currency || "EGP",
                        locale,
                      )}
                    </span>
                  </div>
                  {manualBookingResult.chosenAmount <
                    (manualBookingResult.booking.amount ?? 0) && (
                    <p className="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
                      {t("partialPaymentRemaining", {
                        remaining: formatCurrency(
                          (manualBookingResult.booking.amount ?? 0) -
                            manualBookingResult.chosenAmount,
                          manualBookingResult.booking.currency || "EGP",
                          locale,
                        ),
                      })}
                    </p>
                  )}
                </div>

                {manualBookingResult.booking.discount ? (
                  <p className="text-sm text-text-muted text-center">
                    {t("reviewDiscount", { code: manualBookingResult.booking.discount.code })}
                    {" · "}
                    {formatCurrency(
                      manualBookingResult.booking.discount.amount,
                      manualBookingResult.booking.currency || "EGP",
                      locale,
                    )}
                  </p>
                ) : null}
                {manualBookingResult.booking.amount > 0 ? (
                <>
                <div className="space-y-5 rounded-2xl border-2 border-[#67358f]/25 bg-gradient-to-br from-[#67358f]/[0.06] via-white to-[#f36b21]/[0.07] p-5" data-testid="instapay-step">
                  <div className="flex gap-3">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#67358f] text-sm font-bold text-white"
                      aria-hidden="true"
                    >
                      1
                    </span>
                    <div className="min-w-0 flex-1 space-y-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <p className="font-semibold text-text-dark">
                          {t("instapayStep1", {
                            amount: formatCurrency(
                              manualBookingResult.chosenAmount,
                              manualBookingResult.booking.currency || "EGP",
                              locale,
                            ),
                          })}
                        </p>
                        <div className="flex h-16 w-full items-center justify-center rounded-xl border border-[#67358f]/15 bg-white px-4 shadow-sm sm:w-48">
                          <Image
                            src="/instapay-logo.png"
                            alt="InstaPay"
                            width={520}
                            height={345}
                            unoptimized
                            sizes="192px"
                            className="h-12 w-auto max-w-full object-contain"
                          />
                        </div>
                      </div>
                      <a
                        href={INSTAPAY_LINK}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#54227d] via-[#75459a] to-[#f36b21] px-6 py-3 font-semibold text-white shadow-sm transition-[filter,box-shadow] duration-200 hover:brightness-95 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67358f] focus-visible:ring-offset-2"
                      >
                        {t("payViaInstapayAmount", {
                          amount: formatCurrency(
                            manualBookingResult.chosenAmount,
                            manualBookingResult.booking.currency || "EGP",
                            locale,
                          ),
                        })}
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      </a>
                    </div>
                  </div>

                  <div className="flex gap-3 border-t border-[#67358f]/15 pt-5">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#25D366] text-sm font-bold text-white"
                      aria-hidden="true"
                    >
                      2
                    </span>
                    <div className="min-w-0 flex-1 space-y-3">
                      <p className="font-semibold text-text-dark">
                        {t("instapayStep2")}
                      </p>
                      <a
                        href={buildWhatsAppHref(
                          t("instapayWhatsappPrefill", {
                            ref: manualBookingResult.booking.ID,
                          }),
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={markPendingInstapayReceiptSent}
                        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-[#25D366] p-3 font-semibold text-white transition-colors duration-200 hover:bg-[#20bd5a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1daa50] focus-visible:ring-offset-2"
                      >
                        <MessageCircle className="h-5 w-5" aria-hidden="true" />
                        {t("instapaySendReceiptBtn")}
                      </a>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col items-center gap-2 rounded-lg border border-duck-navy/10 bg-off-white px-3 py-3 text-center text-sm text-text-dark sm:flex-row sm:text-start">
                  <p className="flex-1">
                    {t.rich("instapayLostPageNote", {
                      number: SUPPORT_WHATSAPP_DISPLAY,
                      ref: manualBookingResult.booking.ID,
                      num: (chunks) => (
                        <span dir="ltr" className="whitespace-nowrap font-semibold">
                          {chunks}
                        </span>
                      ),
                    })}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void copyBookingRef(String(manualBookingResult.booking.ID))
                    }
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-duck-cyan/40 bg-white px-3 py-1.5 text-xs font-semibold text-duck-navy transition-colors hover:border-duck-cyan"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("instapayCopyRef")}
                  </button>
                </div>
                </>
                ) : null}

                <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-center">
                  {t("bookingPendingNote")}
                </p>

                <div className="text-center flex flex-col sm:flex-row items-center justify-center gap-3">
                  <a
                    href="/my-bookings"
                    className="text-duck-cyan underline underline-offset-2 text-sm font-medium"
                  >
                    {t("viewMyBookings")}
                  </a>
                  <button
                    type="button"
                    onClick={startNewBooking}
                    className="text-sm font-medium text-text-muted hover:text-duck-cyan hover:underline"
                  >
                    {t("bookAnotherTrip")}
                  </button>
                </div>

                <FeedbackPromptCard
                  bookingRef={String(manualBookingResult.booking.ID)}
                />
              </div>
            )}
          </div>
        </div>
      </section>

      <Footer />
    </>
  )
}

export default function BookPage() {
  return (
    <Suspense fallback={<RouteLoading />}>
      <BookPageContent />
    </Suspense>
  )
}
