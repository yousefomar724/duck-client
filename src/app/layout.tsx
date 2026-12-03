import type { Metadata, Viewport } from "next"
import localFont from "next/font/local"
import "./globals.css"
import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages } from "next-intl/server"
import { ToastContainer } from "@/components/shared/toast-container"
import { ServiceWorkerRegister } from "@/components/shared/service-worker-register"
import { DeferredGoogleAnalytics } from "@/components/shared/deferred-google-analytics"
import { AuthHydrator } from "@/lib/auth/auth-hydrator"
import { GA_MEASUREMENT_ID } from "@/lib/analytics"
import { SITE_NAME, SITE_URL } from "@/lib/site"
import { TRANSLATE_DOM_GUARD_SCRIPT } from "@/lib/translate-dom-guard"

/**
 * Origin serving destination/trip images — preconnecting saves ~300ms on LCP.
 *
 * Uploads go to Cloudinary (see src/server/lib/cloudinary.ts), so this is the
 * host worth warming. It used to derive from NEXT_PUBLIC_API_URL, falling back
 * to the old Go API host — but the API is same-origin now (that var is unset),
 * which made the hint a wasted DNS + TCP + TLS handshake to a host the page
 * never contacts.
 */
const IMAGE_ORIGIN = "https://res.cloudinary.com"

const fedraSerif = localFont({
  src: [
    {
      path: "../../public/fonts/FedraSerifArabicAR-Book.woff2",
      weight: "400",
      style: "normal",
    },
    // Adding other weights mapping to the same file as fallback since we only have Book
    {
      path: "../../public/fonts/FedraSerifArabicAR-Book.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "../../public/fonts/FedraSerifArabicAR-Book.woff2",
      weight: "700",
      style: "normal",
    },
  ],
  variable: "--font-fedra",
  display: "swap",
})

const SITE_DESCRIPTION =
  "Kayaking and water sports on the Nile in Aswan. Book with Duck Entertainment."

/**
 * Social/preview card. 1200x630 is the size Facebook, WhatsApp and X expect.
 *
 * Scrapers cache by URL, so renaming the file is what forces already-shared
 * links to re-fetch — bumping the image in place leaves stale previews behind.
 */
const OG_IMAGE = {
  url: "/og-nile-sunset.jpg",
  width: 1200,
  height: 630,
  alt: "Kayaking on the Nile at sunset in Aswan",
}

/**
 * Google has ignored <meta name="keywords"> since 2009, so this moves no
 * rankings there — it is kept only because Bing/Yandex still read it weakly
 * and it costs a few bytes. The terms that actually rank live in the title,
 * description, on-page headings and the JSON-LD in (landing)/layout.tsx.
 */
const KEYWORDS = [
  "kayaking in Aswan",
  "Aswan kayak tour",
  "Nile kayaking",
  "kayak Egypt",
  "water sports Aswan",
  "stand up paddleboarding Aswan",
  "things to do in Aswan",
  "Nile river activities",
  "Aswan tours",
  "kayaking Nile Aswan",
  "water bike Aswan",
  "كاياك أسوان",
  "تأجير كاياك أسوان",
  "رحلات نيلية أسوان",
  "رياضات مائية أسوان",
  "أنشطة أسوان",
  "الكاياك على النيل",
]

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME} — Kayaking & Water Sports in Aswan`,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  keywords: KEYWORDS,
  applicationName: SITE_NAME,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: `${SITE_NAME} — Kayaking & Water Sports in Aswan`,
    description: SITE_DESCRIPTION,
    url: "/",
    locale: "en_US",
    alternateLocale: ["ar_EG"],
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_NAME} — Kayaking & Water Sports in Aswan`,
    description: SITE_DESCRIPTION,
    images: [OG_IMAGE.url],
  },
  robots: {
    index: true,
    follow: true,
    // Top-level (not just googleBot) so Bing and AI answer engines also see
    // max-snippet: -1 — the directive that permits long verbatim excerpting,
    // which is exactly what AI Overviews and answer engines rely on.
    "max-image-preview": "large",
    "max-snippet": -1,
    "max-video-preview": -1,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  // Next omits the meta tag entirely when GOOGLE_SITE_VERIFICATION is unset.
  verification: { google: process.env.GOOGLE_SITE_VERIFICATION },
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    title: "Duck",
    statusBarStyle: "default",
  },
}

export const viewport: Viewport = {
  themeColor: "#121528",
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const locale = await getLocale()
  const messages = await getMessages()

  return (
    <html
      lang={locale}
      dir={locale === "ar" ? "rtl" : "ltr"}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <head>
        {/* Must run before hydration: see translate-dom-guard.ts. */}
        <script dangerouslySetInnerHTML={{ __html: TRANSLATE_DOM_GUARD_SCRIPT }} />
        <link rel="preconnect" href={IMAGE_ORIGIN} crossOrigin="anonymous" />
        <link rel="dns-prefetch" href={IMAGE_ORIGIN} />
      </head>
      <body
        className={`${fedraSerif.variable} font-serif antialiased`}
        suppressHydrationWarning
      >
        {/* GoogleOAuthProviderWrapper deliberately lives in (auth)/layout.tsx,
            not here — mounting it injects accounts.google.com/gsi/client, which
            is ~98 KB of script on every route that has no sign-in button. */}
        <AuthHydrator />
        <NextIntlClientProvider messages={messages}>{children}</NextIntlClientProvider>
        <ToastContainer />
        <ServiceWorkerRegister />
        {GA_MEASUREMENT_ID && (
          <DeferredGoogleAnalytics gaId={GA_MEASUREMENT_ID} />
        )}
      </body>
    </html>
  )
}
