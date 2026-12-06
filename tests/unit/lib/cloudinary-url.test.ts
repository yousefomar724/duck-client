import { describe, expect, it } from "vitest"
import {
  isCloudinaryUploadUrl,
  withCloudinaryTransforms,
} from "@/lib/cloudinary-url"
import imageLoader from "@/lib/image-loader"

const BASE =
  "https://res.cloudinary.com/dspe96mbn/image/upload"

describe("withCloudinaryTransforms", () => {
  it("inserts f_auto,q_auto,c_limit,w_<width> before a versioned public id", () => {
    const src = `${BASE}/v1730000000/duckegy/kayak.webp`
    expect(withCloudinaryTransforms(src, 800)).toBe(
      `${BASE}/f_auto,q_auto,c_limit,w_800/v1730000000/duckegy/kayak.webp`,
    )
  })

  it("inserts transforms before an unversioned public id", () => {
    const src = `${BASE}/duckegy/photo.jpg`
    expect(withCloudinaryTransforms(src, 640)).toBe(
      `${BASE}/f_auto,q_auto,c_limit,w_640/duckegy/photo.jpg`,
    )
  })

  it("refreshes managed transforms without double-inserting", () => {
    const src = `${BASE}/f_auto,q_auto,c_limit,w_400/v1/duckegy/a.webp`
    expect(withCloudinaryTransforms(src, 1200)).toBe(
      `${BASE}/f_auto,q_auto,c_limit,w_1200/v1/duckegy/a.webp`,
    )
  })

  it("keeps unrelated existing transforms while refreshing managed ones", () => {
    const src = `${BASE}/c_fill,g_auto,w_500/v2/duckegy/b.jpg`
    expect(withCloudinaryTransforms(src, 750)).toBe(
      `${BASE}/f_auto,q_auto,w_750,c_fill,g_auto/v2/duckegy/b.jpg`,
    )
  })

  it("honors an explicit numeric quality", () => {
    const src = `${BASE}/duckegy/c.webp`
    expect(withCloudinaryTransforms(src, 384, 75)).toBe(
      `${BASE}/f_auto,q_75,c_limit,w_384/duckegy/c.webp`,
    )
  })

  it("leaves non-Cloudinary URLs and local paths unchanged", () => {
    expect(
      withCloudinaryTransforms(
        "https://duckapi.alefmenu.com/uploads/trip.jpg",
        800,
      ),
    ).toBe("https://duckapi.alefmenu.com/uploads/trip.jpg")
    expect(withCloudinaryTransforms("/logo-transparent.png", 200)).toBe(
      "/logo-transparent.png",
    )
  })

  it("detects Cloudinary upload URLs", () => {
    expect(isCloudinaryUploadUrl(`${BASE}/v1/x.webp`)).toBe(true)
    expect(isCloudinaryUploadUrl("/logo-transparent.png")).toBe(false)
  })
})

describe("imageLoader", () => {
  it("rewrites Cloudinary srcs and passes through others", () => {
    expect(
      imageLoader({
        src: `${BASE}/v1/duckegy/x.webp`,
        width: 828,
        quality: 75,
      }),
    ).toBe(`${BASE}/f_auto,q_75,c_limit,w_828/v1/duckegy/x.webp`)

    expect(
      imageLoader({
        src: "/logo-transparent.png",
        width: 96,
      }),
    ).toBe("/logo-transparent.png")
  })
})
