/**
 * Cloudinary delivery URL helpers.
 *
 * Vercel Image Optimization is intentionally bypassed for these assets
 * (quota exhaustion → HTTP 402). Cloudinary applies f_auto / q_auto / width
 * transforms instead.
 */

const CLOUDINARY_UPLOAD =
  /^(https?:\/\/res\.cloudinary\.com\/[^/]+\/(?:image|video|raw)\/upload)\/(.*)$/i

/** Transforms we inject (or refresh) on every Cloudinary delivery URL. */
const MANAGED_TRANSFORM = /^(f_auto|q_auto|q_\d+|c_limit|w_\d+)$/

function isVersionSegment(segment: string): boolean {
  return /^v\d+$/i.test(segment)
}

/**
 * True when a path segment looks like Cloudinary named/unnamed transforms
 * (e.g. `c_fill,w_400` or `f_auto`) rather than a public_id / version.
 */
function looksLikeTransformSegment(segment: string): boolean {
  if (!segment || isVersionSegment(segment)) return false
  // Transforms use underscores / commas; plain public_id folders rarely do.
  return /[,_]/.test(segment)
}

/**
 * Rewrite a Cloudinary upload URL to include responsive delivery transforms.
 * Non-Cloudinary URLs are returned unchanged. Existing managed transforms are
 * replaced (not stacked) so we never double-insert `f_auto` / `w_*`.
 */
export function withCloudinaryTransforms(
  src: string,
  width: number,
  quality?: number | `${number}` | "auto",
): string {
  if (!src || !Number.isFinite(width) || width <= 0) return src

  const match = src.match(CLOUDINARY_UPLOAD)
  if (!match) return src

  const [, prefix, rest] = match
  const q =
    quality === undefined || quality === "auto"
      ? "q_auto"
      : `q_${quality}`
  const managed = ["f_auto", q, "c_limit", `w_${Math.round(width)}`]

  const slash = rest.indexOf("/")
  const first = slash === -1 ? rest : rest.slice(0, slash)
  const afterFirst = slash === -1 ? "" : rest.slice(slash + 1)

  if (looksLikeTransformSegment(first)) {
    const kept = first
      .split(",")
      .filter((part) => part.length > 0 && !MANAGED_TRANSFORM.test(part))
    // Avoid stacking c_limit on top of an existing crop mode (c_fill, …).
    const hasCrop = kept.some((part) => part.startsWith("c_"))
    const nextManaged = hasCrop
      ? ["f_auto", q, `w_${Math.round(width)}`]
      : managed
    const transforms = [...nextManaged, ...kept].join(",")
    return afterFirst
      ? `${prefix}/${transforms}/${afterFirst}`
      : `${prefix}/${transforms}`
  }

  return `${prefix}/${managed.join(",")}/${rest}`
}

export function isCloudinaryUploadUrl(src: string): boolean {
  return CLOUDINARY_UPLOAD.test(src)
}
