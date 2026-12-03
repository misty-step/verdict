// List import: Markdown (bullets, tables, plain lines) and JSON (array, JSONL, {items}, supercortex.elo/v1 deck)
// into Verdict items. Pure functions; nothing here touches storage. PRODUCT.md *Lists and items*.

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
    return {
      id: typeof row.id === "string" && row.id.trim() ? row.id.trim() : undefined,
      title: t,
      url: typeof (row.url ?? row.href) === "string" ? (row.url ?? row.href) : null,
      body: String(row.body ?? row.description ?? row.summary ?? row.note ?? ""),
      meta,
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
      if (it.section?.length && !meta.section) meta.section = it.section.at(-1);
      return { id: it.id, title: clip(it.title, TITLE_MAX), kind: url ? "url" : "text", url, body: clip(it.body, BODY_MAX), meta };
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
