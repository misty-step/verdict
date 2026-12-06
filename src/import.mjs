// List import: Markdown (bullets, tables, plain lines) and JSON (array, JSONL, {items}, supercortex.elo/v1 deck)
// into Verdict items. Pure functions; nothing here touches storage. PRODUCT.md *Lists and items*.
import { readLineage } from "./lineage.mjs";

export const BODY_MAX = 600;
export const TITLE_MAX = 200;
export const ITEMS_MAX = 2000;

export class ImportError extends Error {}

/** A lowercase slug: diacritics dropped, runs of anything else become one hyphen ([LIST-2]). */
export function slugify(text) {
  const slug = String(text ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  return slug || "item";
}

const clip = (text, max) => {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** Markdown inline → plain text: links keep their text, emphasis and code marks go. */
export function plainText(md) {
  return String(md ?? "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/<(https?:\/\/[^>]+)>/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^*\w])[*_]([^*_]+)[*_](?=[^*\w]|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const LINK = /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/;
const BARE_URL = /^<?(https?:\/\/[^\s>]+)>?$/;
const SEPARATOR = /^\s*(?:—|–|:|-\s)\s*/;

function domainTitle(url) {
  try {
    const u = new URL(url);
    return (u.hostname.replace(/^www\./, "") + (u.pathname === "/" ? "" : u.pathname)).replace(/\/$/, "");
  } catch { return url; }
}

/**
 * One Markdown bullet → an item. `**[Stripe](https://stripe.com)** — craft` gives title Stripe, the URL, and the
 * body after the dash. A bullet that names a group, `**Frontier Labs ([A](…), [B](…))** — …`, stays one item
 * titled "Frontier Labs (A, B)" with the first link as its URL. `**Label:** text` splits at the colon.
 */
export function parseBullet(text) {
  const raw = text.trim();
  let head = null;
  let rest = "";
  const bold = /^(\*\*|__)(.+?)\1(.*)$/.exec(raw);
  const link = new RegExp(`^${LINK.source}(.*)$`).exec(raw);
  if (bold) [head, rest] = [bold[2], bold[3]];
  else if (link) [head, rest] = [`[${link[1]}](${link[2]})`, link[3]];
  else if (BARE_URL.test(raw)) {
    const url = BARE_URL.exec(raw)[1];
    return { title: domainTitle(url), url, body: "" };
  } else {
    const split = /^(.+?)\s+(?:—|–)\s+(.+)$/.exec(raw) ?? /^([^:]{1,80}?):\s+(.+)$/.exec(raw);
    if (split && !/^https?$/i.test(split[1])) [head, rest] = [split[1], ` — ${split[2]}`];
    else [head, rest] = [raw, ""];
  }
  const url = LINK.exec(head)?.[2] ?? LINK.exec(rest)?.[2] ?? null;
  let title = plainText(head);
  if (title.endsWith(":")) title = title.slice(0, -1).trim();
  const body = plainText(rest.replace(SEPARATOR, ""));
  return { title, url, body };
}

function splitRow(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());
}

/**
 * Parse a Markdown source. Returns { title, sections, items }. Items carry the heading path they sit under, so the
 * caller can narrow to one section. Fenced code is skipped. Nested bullets fold into their parent's body.
 */
export function parseMarkdown(text) {
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  const items = [];
  const sections = [];
  const path = [];
  let docTitle = null;
  let fenced = false;
  let table = null;
  let sawStructure = false;
  const plainLines = [];

  const flushTable = () => {
    if (table && table.rows.length) {
      for (const cells of table.rows) {
        const title = plainText(cells[0]);
        if (!title) continue;
        const meta = {};
        table.header.slice(1).forEach((h, i) => {
          const key = slugify(plainText(h)).replace(/-/g, "_");
          const value = plainText(cells[i + 1] ?? "");
          if (key && value) meta[key] = value;
        });
        const url = LINK.exec(cells[0])?.[2] ?? null;
        items.push({ title, url, body: "", meta, section: [...path] });
      }
    }
    table = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      flushTable();
      const level = heading[1].length;
      const name = plainText(heading[2]);
      if (level === 1 && docTitle === null) { docTitle = name; continue; }
      path.length = Math.max(0, level - 2);
      path[level - 2] = name;
      sections.push({ level, title: name });
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      sawStructure = true;
      const cells = splitRow(line);
      if (!table) { table = { header: cells, rows: [] }; continue; }
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      table.rows.push(cells);
      continue;
    }
    flushTable();
    const bullet = /^(\s*)(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
    if (bullet) {
      sawStructure = true;
      const indent = bullet[1].replace(/\t/g, "  ").length;
      if (indent >= 2 && items.length && items.at(-1).indent < indent) {
        const parent = items.at(-1);
        parent.body = [parent.body, plainText(bullet[2])].filter(Boolean).join(" · ");
        continue;
      }
      items.push({ ...parseBullet(bullet[2]), meta: {}, section: [...path], indent });
      continue;
    }
    if (line.trim() && !/^\s*>/.test(line)) plainLines.push(line.trim());
  }
  flushTable();

  // Pasted text with no bullets or tables: one item per line.
  if (!sawStructure) {
    for (const l of plainLines) {
      const url = BARE_URL.exec(l)?.[1];
      items.push(url ? { title: domainTitle(url), url, body: "", meta: {}, section: [] } : { ...parseBullet(l), meta: {}, section: [] });
    }
  }
  return { title: docTitle, sections, items: items.map(({ indent, ...item }) => item) };
}

/** Parse JSON: an array, JSONL, `{title?, items: [...]}`, or a `supercortex.elo/v1` deck. */
export function parseJson(text) {
  const src = String(text).trim();
  let doc;
  try { doc = JSON.parse(src); } catch {
    try { doc = src.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)); } catch {
      throw new ImportError("That isn't valid JSON or JSONL.");
    }
  }
  let title = null;
  let rows = doc;
  if (!Array.isArray(doc)) {
    if (doc && typeof doc === "object" && Array.isArray(doc.items)) { rows = doc.items; title = typeof doc.title === "string" ? doc.title : null; }
    else rows = [doc];
  }
  const items = rows.map((row, i) => {
    if (typeof row === "string") return { title: row, url: null, body: "", meta: {} };
    if (!row || typeof row !== "object") throw new ImportError(`Item ${i + 1} must be an object or a string.`);
    const t = row.title ?? row.name ?? row.label;
    if (typeof t !== "string" || !t.trim()) throw new ImportError(`Item ${i + 1} needs a title.`);
    const meta = row.meta && typeof row.meta === "object" && !Array.isArray(row.meta) ? { ...row.meta } : {};
    if (Array.isArray(row.tags) && !meta.tags) meta.tags = row.tags.filter((x) => typeof x === "string");
    const lineage = readLineage(row);
    return {
      id: typeof row.id === "string" && row.id.trim() ? row.id.trim() : undefined,
      title: t,
      url: typeof (row.url ?? row.href) === "string" ? (row.url ?? row.href) : null,
      body: String(row.body ?? row.description ?? row.summary ?? row.note ?? ""),
      meta,
      ...(lineage ? { lineage } : {}),
    };
  });
  return { title, sections: [], items };
}

export function detectFormat(text) {
  return /^\s*[[{]/.test(String(text)) ? "json" : "markdown";
}

const META_VALUE = (v) => ["string", "number", "boolean"].includes(typeof v) || (Array.isArray(v) && v.every((x) => ["string", "number", "boolean"].includes(typeof x)));

function cleanUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch { return null; }
}

/**
 * Parse any supported source into normalized items with stable IDs. An explicit id is kept; otherwise the ID is the
 * title's slug, and a collision within one import gets -2, -3, … ([LIST-2]). `taken` holds IDs already in the list
 * so new items never collide with them (re-import matching happens before IDs are minted; see store.mjs).
 */
export function parseSource(text, { format = "auto", section = null } = {}) {
  if (typeof text !== "string" || !text.trim()) throw new ImportError("Paste a list or choose a file first.");
  const fmt = format === "auto" ? detectFormat(text) : format;
  if (fmt !== "json" && fmt !== "markdown") throw new ImportError(`Unknown format ${JSON.stringify(format)}.`);
  const parsed = fmt === "json" ? parseJson(text) : parseMarkdown(text);
  let items = parsed.items;
  if (section) items = items.filter((it) => (it.section ?? []).includes(section));
  if (items.length > ITEMS_MAX) throw new ImportError(`A list holds at most ${ITEMS_MAX} items; this source has ${items.length}.`);
  const normalized = items
    .map((it) => {
      const url = cleanUrl(it.url);
      const meta = Object.fromEntries(Object.entries(it.meta ?? {}).filter(([k, v]) => k && META_VALUE(v)));
      // A complete brand kit is the one structured meta value an import may carry (visual proof for aesthetic lists).
      if (it.meta?.brand_kit && !brandKitProblems(it.meta.brand_kit).length) meta.brand_kit = it.meta.brand_kit;
      if (it.section?.length && !meta.section) meta.section = it.section.at(-1);
      return { id: it.id, title: clip(it.title, TITLE_MAX), kind: url ? "url" : "text", url, body: clip(it.body, BODY_MAX), meta,
        ...(it.lineage ? { lineage: it.lineage } : {}) };
    })
    .filter((it) => it.title);
  return { format: fmt, title: parsed.title, sections: parsed.sections, items: normalized };
}

/** Assign IDs: explicit ids are kept (and must be unique); others slug their title, deduplicated with -2, -3, … */
export function assignIds(items, taken = new Set()) {
  const used = new Set(taken);
  const explicit = new Set();
  for (const it of items) {
    if (!it.id) continue;
    if (!/^[^\s\u0000-\u001f]{1,128}$/.test(it.id)) throw new ImportError(`Item id ${JSON.stringify(it.id)} must be 1–128 characters with no spaces.`);
    if (explicit.has(it.id)) throw new ImportError(`Item id ${JSON.stringify(it.id)} appears twice.`);
    explicit.add(it.id);
  }
  for (const id of explicit) used.add(id);
  return items.map((it) => {
    if (it.id) return it;
    const base = slugify(it.title);
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return { ...it, id };
  });
}

/** Does an item's meta satisfy a lens filter? Every key must match; an array value matches by membership. */
export function matchesFilter(meta, filter) {
  if (!filter) return true;
  return Object.entries(filter).every(([k, want]) => {
    const v = meta?.[k];
    if (Array.isArray(v)) return v.map(String).includes(String(want));
    return v !== undefined && v !== null && String(v) === String(want);
  });
}

// ---- Visual-proof gate (anti-bare-text) ----
// An aesthetic judgment is only honest when the judge can see the thing. So every item in an aesthetic list must carry
// visual proof: a complete `meta.brand_kit` (desktop + mobile screenshots, a motion clip, colours and typography), or
// a same-origin image (`meta.preview` / `meta.image`). A bare-text item in an aesthetic list fails validation.

export class VisualProofError extends ImportError {
  constructor(message, offenders = []) { super(message); this.offenders = offenders; }
}

/** Same-origin media only: the CSP allows `img-src 'self' data:` and `media-src 'self'`, nothing else. */
const LOCAL_MEDIA = /^\/(?:media|brand-kits)\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const IMAGE_EXT = /\.(?:webp|png|jpe?g|gif|avif|svg)$/i;
const VIDEO_EXT = /\.(?:mp4|webm)$/i;
const HEX = /^#[0-9a-f]{6}$/i;

export const isLocalImage = (v) => typeof v === "string" && LOCAL_MEDIA.test(v) && !v.includes("..") && IMAGE_EXT.test(v);
export const isLocalVideo = (v) => typeof v === "string" && LOCAL_MEDIA.test(v) && !v.includes("..") && VIDEO_EXT.test(v);
const isHttpUrl = (v) => {
  try { const u = new URL(v); return u.protocol === "https:" || u.protocol === "http:"; } catch { return false; }
};

/** Brand-kit fields that must be present; `mid_desktop` is optional (its tab is simply not offered). */
export const BRAND_KIT_MEDIA = { hero_desktop: "image", hero_mobile: "image", motion: "video" };

/** Everything wrong with a brand kit, as readable strings. An empty array means the kit is complete. */
export function brandKitProblems(kit) {
  if (!kit || typeof kit !== "object" || Array.isArray(kit)) return ["brand_kit must be an object"];
  const out = [];
  for (const [key, kind] of Object.entries(BRAND_KIT_MEDIA)) {
    const ok = kind === "video" ? isLocalVideo(kit[key]) : isLocalImage(kit[key]);
    if (!ok) out.push(`brand_kit.${key} must be a same-origin ${kind === "video" ? "video (.mp4/.webm)" : "image"} path under /brand-kits/ or /media/`);
  }
  if (kit.mid_desktop !== undefined && kit.mid_desktop !== null && !isLocalImage(kit.mid_desktop)) out.push("brand_kit.mid_desktop must be a same-origin image path");
  if (!isHttpUrl(kit.source_url)) out.push("brand_kit.source_url must be the live site's http(s) URL");
  const colors = Array.isArray(kit.colors) ? kit.colors : null;
  if (!colors || colors.length < 2) out.push("brand_kit.colors needs at least two swatches");
  else colors.forEach((c, i) => {
    if (!c || typeof c.role !== "string" || !c.role.trim()) out.push(`brand_kit.colors[${i}].role is missing`);
    if (!c || !HEX.test(String(c.hex))) out.push(`brand_kit.colors[${i}].hex must be #rrggbb`);
  });
  const type = kit.typography;
  if (!type || typeof type !== "object") out.push("brand_kit.typography is missing");
  else {
    const spec = (t) => t && typeof t.family === "string" && t.family.trim() && Number.isFinite(t.weight) && Number.isFinite(t.size_px) && t.size_px > 0;
    if (!spec(type.h1) && !spec(type.h2)) out.push("brand_kit.typography needs a display face (h1 or h2: family, weight, size_px)");
    if (!spec(type.body)) out.push("brand_kit.typography needs a body face (family, weight, size_px)");
    if (type.code !== undefined && type.code !== null && !spec(type.code)) out.push("brand_kit.typography.code must be null or a complete face");
  }
  return out;
}

/** The visual proof an item's meta carries: { kind: "brand_kit" | "image" | null, problems }. */
export function visualProof(meta) {
  const m = meta && typeof meta === "object" ? meta : {};
  if (m.brand_kit !== undefined && m.brand_kit !== null) {
    const problems = brandKitProblems(m.brand_kit);
    return { kind: problems.length ? null : "brand_kit", problems };
  }
  for (const key of ["preview", "image"]) if (isLocalImage(m[key])) return { kind: "image", problems: [] };
  if (typeof m.preview === "string" || typeof m.image === "string") return { kind: null, problems: ["meta.preview / meta.image must be a same-origin image path under /media/ or /brand-kits/"] };
  return { kind: null, problems: ["bare text: no brand_kit and no image"] };
}

/**
 * Is this an aesthetic list? True when the list says so (`visual: true`) or when the list or any of its lenses is
 * named for aesthetics (`aesthetic` lens on Companies, the "Aesthetic references" list, an imported "Aesthetic" lens).
 */
export function isAestheticList(list, lenses = list?.lenses ?? []) {
  if (!list) return false;
  if (list.visual === true || (list.kind ?? list.meta?.kind) === "visual") return true;
  const names = [list.id, list.title, ...lenses.flatMap((l) => [l?.id, l?.title])];
  return names.some((s) => typeof s === "string" && /aesthetic/i.test(s));
}

/** Items in an aesthetic list that lack visual proof: [{ id, title, problems }]. */
export function visualProofOffenders(items) {
  return items
    .filter((it) => !it.retired)
    .map((it) => ({ id: it.id ?? null, title: it.title, problems: visualProof(it.meta).problems }))
    .filter((x) => x.problems.length);
}

/** Throw a VisualProofError naming every offender when `list` is aesthetic and any active item is bare text. */
export function assertVisualProof(list, items, lenses) {
  if (!isAestheticList(list, lenses)) return;
  const offenders = visualProofOffenders(items);
  if (!offenders.length) return;
  const names = offenders.slice(0, 5).map((o) => o.title || o.id).join(", ");
  const more = offenders.length > 5 ? ` and ${offenders.length - 5} more` : "";
  throw new VisualProofError(
    `${list.title ?? list.id} is an aesthetic list, so every item needs visual proof (a brand_kit with screenshots, motion, colours and type, or a same-origin image). Bare text: ${names}${more}.`,
    offenders,
  );
}

/** A brand kit trimmed to the fields the judging screen renders, or null when it is incomplete. */
export function publicBrandKit(kit) {
  if (brandKitProblems(kit).length) return null;
  const face = (t) => t && {
    family: String(t.family).slice(0, 120),
    stack: typeof t.stack === "string" ? t.stack.slice(0, 300) : null,
    weight: t.weight,
    size_px: t.size_px,
    line_height_px: Number.isFinite(t.line_height_px) ? t.line_height_px : null,
    letter_spacing: typeof t.letter_spacing === "string" ? t.letter_spacing.slice(0, 24) : null,
    text_transform: typeof t.text_transform === "string" ? t.text_transform.slice(0, 24) : null,
    sample: typeof t.sample === "string" ? t.sample.slice(0, 160) : "",
  };
  const display = kit.typography.h1 && Number.isFinite(kit.typography.h1.size_px) ? kit.typography.h1 : kit.typography.h2;
  return {
    site: kit.source_url,
    theme: kit.theme === "dark" ? "dark" : "light",
    midTheme: kit.mid_theme === "dark" ? "dark" : null,
    capturedAt: typeof kit.captured_at === "string" ? kit.captured_at : null,
    note: typeof kit.capture_note === "string" ? kit.capture_note.slice(0, 300) : null,
    media: {
      hero: kit.hero_desktop,
      motion: kit.motion,
      mid: isLocalImage(kit.mid_desktop) ? kit.mid_desktop : null,
      mobile: kit.hero_mobile,
    },
    colors: kit.colors.slice(0, 10).map((c) => ({ role: String(c.role).slice(0, 40), hex: String(c.hex).toLowerCase(), usage: typeof c.usage === "string" ? c.usage.slice(0, 120) : "" })),
    type: {
      display: face(display),
      heading: kit.typography.h2 && kit.typography.h2 !== display ? face(kit.typography.h2) : null,
      body: face(kit.typography.body),
      mono: face(kit.typography.code),
    },
  };
}
