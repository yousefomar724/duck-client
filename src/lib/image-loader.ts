import type { ImageLoaderProps } from "next/image"
import { withCloudinaryTransforms } from "@/lib/cloudinary-url"

/**
 * Global Next.js `images.loaderFile`.
 *
 * Cloudinary: rewrite to f_auto,q_auto,c_limit,w_<width> delivery URLs.
 * Everything else (local /public, duckapi.alefmenu.com, …): return the src
 * unchanged so nothing hits `/_next/image` (Vercel Image Optimization).
 */
export default function imageLoader({
  src,
  width,
  quality,
}: ImageLoaderProps): string {
  return withCloudinaryTransforms(src, width, quality)
}
