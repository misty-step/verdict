export const ARTIFACT_ORIGIN = "https://artifacts.mistystep.io";
export const EVOKE_ORIGIN = "https://evoke.mistystep.io";

export function mediaUpstream(src) {
  if (typeof src !== "string") return null;
  try {
    const url = new URL(src);
    const path = src.match(/^https:\/\/[^/?#\\\s]+(\/[^?#]*)?/i)?.[1];
    if (!path || /\.\.|\\/.test(decodeURIComponent(path)) || /[\s\\]/.test(src) || url.username || url.password) return null;
    if ((url.origin === ARTIFACT_ORIGIN && url.pathname.startsWith("/a/"))
      || (url.origin === EVOKE_ORIGIN && url.pathname.startsWith("/v1/blobs/"))) return url;
  } catch {}
  return null;
}

export function proxiedMedia(src) {
  if (typeof src === "string" && /^\/(?:media|brand-kits)\//.test(src) && !/[\\\s]/.test(src)
    && !/(?:\.\.|%2e|%2f|%5c)/i.test(src)) return src;
  return mediaUpstream(src) ? `/api/media?url=${encodeURIComponent(src)}` : null;
}

export function visualPreview(value) {
  const src = proxiedMedia(value);
  if (!src) return null;
  const path = value.split(/[?#]/, 1)[0];
  if (/\.(?:mp4|webm)$/i.test(path)) return { src, kind: "video" };
  if (/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(path) || mediaUpstream(value)?.origin === EVOKE_ORIGIN) {
    return { src, kind: "image" };
  }
  return null;
}
