import { isLocalImage, isLocalVideo } from "./import.mjs";
import { scanProvenance } from "./science/blind.mjs";

const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const string = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const onlyKeys = (value, keys) => object(value) && Object.keys(value).every((key) => keys.includes(key));

export const ARTIFACT_LINK = /!?\[([^\]\n]+)\]\((https?:\/\/[^\s<>()]+|\/(?:media|brand-kits)\/[^\s<>()]+)\)|(https?:\/\/[^\s<>()]+|\/(?:media|brand-kits)\/[^\s<>()]+)/gi;

const IMAGE_PATH = /\.(webp|png|jpe?g|gif|avif|svg)$/i;
const VIDEO_PATH = /\.(mp4|webm|mov)$/i;
const PREVIEW_PATH = /(?:^|[\/_-])(?:preview|screenshot)(?:[\/_-]|$)/i;
const MEDIA_FIELDS = { desktop: "image", desktop_dark: "image", mobile: "image", video: "video", images: "image", preview_url: "preview" };

export function artifact(href, declared, label, expected) {
  if (!string(href, 2048) || !/^(?:https?:\/\/|\/(?!\/))/i.test(href)) return null;
  const relative = href.startsWith("/");
  let url;
  try { url = new URL(href, "https://verdict.invalid"); } catch { return null; }
  if (url.username || url.password || (relative && url.origin !== "https://verdict.invalid")
    || !["http:", "https:"].includes(url.protocol) || /[\\\u0000-\u0020]/.test(href)
    || (declared && scanProvenance(href, declared, { artifactLink: true }).length)
    || (label && scanProvenance(label, declared).length)) return null;
  const path = url.pathname;
  let kind = "link";
  if (relative) {
    if (isLocalImage(path)) kind = "image";
    else if (isLocalVideo(path)) kind = "video";
    else return null;
  } else if (url.protocol === "https:") {
    if (IMAGE_PATH.test(path)) kind = "image";
    else if (VIDEO_PATH.test(path)) kind = "video";
    else if (expected || (!/\.[a-z0-9]+$/i.test(path) && PREVIEW_PATH.test(path))) {
      kind = expected === "video" ? "video" : "image";
    }
  }
  if (expected && (kind === "link" || (expected !== "preview" && kind !== expected))) return null;
  const fallback = kind === "image" || IMAGE_PATH.test(path) ? "Open image"
    : kind === "video" || VIDEO_PATH.test(path) ? "Open video" : "Open artifact";
  return { href, label: label || fallback, kind };
}

export function blindMedia(value, declared) {
  if (value === undefined) return { media: undefined, invalid: false };
  if (!onlyKeys(value, Object.keys(MEDIA_FIELDS))) return { invalid: true };
  const media = {};
  let invalid = false;
  for (const [field, href] of Object.entries(value)) {
    if (field === "images") {
      if (!Array.isArray(href) || href.length > 12) { invalid = true; continue; }
      media.images = href.filter((image) => artifact(image, declared, undefined, "image"));
      if (media.images.length !== href.length) invalid = true;
    } else if (artifact(href, declared, undefined, MEDIA_FIELDS[field])) {
      media[field] = href;
    } else {
      invalid = true;
    }
  }
  return { media, invalid };
}

// Remove complete JSON values embedded in prose, including nested objects and arrays.
export function stripJson(text) {
  try { JSON.parse(text); return ""; } catch {}
  const stack = [];
  let from = 0;
  let prose = "";
  for (const { 0: token, index } of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]]/g)) {
    if (token === "{" || token === "[") stack.push({ token, index });
    if (token !== "}" && token !== "]") continue;
    const opening = stack.pop();
    if (opening?.token !== (token === "}" ? "{" : "[")) { stack.length = 0; continue; }
    if (stack.length) continue;
    try { JSON.parse(text.slice(opening.index, index + 1)); } catch { continue; }
    prose += text.slice(from, opening.index) + " ";
    from = index + 1;
  }
  return prose + text.slice(from);
}

export function runnerBody(body) {
  if (/"(?:exitCode|stderrOffset|stdoutOffset)"\s*:|"type"\s*:\s*"exit"/i.test(body)) return true;
  try {
    const value = JSON.parse(body);
    return object(value) && ["exitCode", "status", "type"].some((key) => Object.hasOwn(value, key));
  } catch {
    return false;
  }
}


const WEB_DOCUMENT = /\.x?html?$/i;

/**
 * Whether an address is a web page a judge can open and use. Only an http(s) address whose last path segment has no
 * file extension, or an explicit web-document one (.html, .htm, .xhtml), is a page. Every other extension is a file.
 */
export function isLivePageUrl(raw) {
  if (typeof raw !== "string") return false;
  let url;
  try { url = new URL(raw); } catch { return false; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  // An encoded dot ("hero%2Ewebp", "hero%252Ewebp") is still a file extension: decode before reading the last segment.
  let pathname = url.pathname;
  for (let depth = 0; /%[\da-f]{2}/i.test(pathname); depth++) {
    if (depth === 8) return false;
    try { pathname = decodeURIComponent(pathname); } catch { return false; }
  }
  const segment = pathname.slice(pathname.lastIndexOf("/") + 1);
  return !segment.includes(".") || WEB_DOCUMENT.test(segment);
}

export const previewAddress = (item) => item?.liveUrl ?? item?.artifactUrl;

export function comparisonDetails(item, declared) {
  const terms = [...declared, "high", "xhigh"];
  const clean = (value) => typeof value === "string" && value.trim()
    && !scanProvenance(value, terms).length ? value.trim().slice(0, 360) : null;
  const axis = clean(item?.axis);
  const parent = clean(item?.parent);
  const tradeoffs = (Array.isArray(item?.tradeoffs) ? item.tradeoffs : [item?.tradeoffs])
    .map(clean).filter(Boolean).slice(0, 6);
  return { ...(axis ? { axis } : {}), ...(parent ? { parent } : {}), ...(tradeoffs.length ? { tradeoffs } : {}) };
}
