// Seed lists: one source (seed/lists.json) rendered two ways. As bound statements for the runtime seed endpoint, and
// as literal SQL for seed/seed.sql and migrations/0002_seed.sql (plus migrations/0003_company_brand_kits.sql for the
// captured brand kits). Every statement is INSERT OR IGNORE, so seeding is
// idempotent and never overwrites a list, lens or item that already exists.
import SEED from "../seed/lists.json" with { type: "json" };
import { isAestheticList, visualProofOffenders } from "./import.mjs";

export const SEED_LISTS = SEED;

/** Bound statements, in dependency order: lists, then lenses, then items. */
export function seedStatements(seed = SEED) {
  const at = seed.createdAt;
  const out = [];
  seed.lists.forEach((list, li) => {
    out.push({
      sql: "INSERT OR IGNORE INTO lists (id, title, description, source, position, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      params: [list.id, list.title, list.description, list.source, li + 1, at],
    });
    list.lenses.forEach((lens, i) => {
      out.push({
        sql: "INSERT OR IGNORE INTO lenses (list_id, id, title, question, k, filter, position, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)",
        params: [list.id, lens.id, lens.title, lens.question, lens.k ?? 32, lens.filter ? JSON.stringify(lens.filter) : null, i + 1, at],
      });
    });
    list.items.forEach((item, i) => {
      out.push({
        sql: "INSERT OR IGNORE INTO items (list_id, id, title, kind, body, url, meta, position, retired, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)",
        params: [list.id, item.id, item.title, item.kind, item.body ?? "", item.url ?? null, JSON.stringify(item.meta ?? {}), i + 1, lateItem(list.id, item.id)?.addedAt ?? at],
      });
    });
  });
  return out;
}

const literal = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
};

/**
 * Visual proof captured after migrations/0002_seed.sql shipped. 0002 never changes after deploy, so these previews are
 * stripped from its rendering and attached by migrations/0004_reference_previews.sql instead.
 */
export const LATE_PREVIEWS = [{ list: "references", item: "xai-grok" }];
const isLatePreview = (listId, itemId) => LATE_PREVIEWS.some((p) => p.list === listId && p.item === itemId);

/**
 * Whole items added after migrations/0002_seed.sql and 0003_company_brand_kits.sql shipped. Both stay byte-identical,
 * so these items are stripped from their rendering and upserted, full meta included (brand kit, preview, tags), by
 * their own idempotent migration (renderLateItemsSql). `kit` names the public/brand-kits/<slug>/ capture that
 * `node scripts/seed.mjs kits` attaches as meta.brand_kit; for a non-company list it also derives the 960×600
 * meta.preview from that capture's hero.
 */
export const LATE_ITEMS = [
  { list: "companies", item: "superlogical", kit: "superlogical", addedAt: "2026-12-04T00:00:00.000Z", migration: "0007_add_superlogical.sql" },
  { list: "references", item: "superlogical", kit: "superlogical", addedAt: "2026-12-04T00:00:00.000Z", migration: "0007_add_superlogical.sql" },
  { list: "companies", item: "slopcannon", kit: "slopcannon", addedAt: "2026-12-05T00:00:00.000Z", migration: "0010_add_slopcannon.sql" },
  { list: "references", item: "slopcannon", kit: "slopcannon", addedAt: "2026-12-05T00:00:00.000Z", migration: "0010_add_slopcannon.sql" },
];
const lateItem = (listId, itemId) => LATE_ITEMS.find((l) => l.list === listId && l.item === itemId);

/**
 * Brand kits recaptured after migrations/0003_company_brand_kits.sql shipped. 0003 stays byte-identical to
 * origin/master so applied production migration history remains immutable, while
 * migrations/0006_anthropic_hero_capture.sql updates existing databases idempotently.
 */
export const RECAPTURED_BRAND_KITS = [
  { list: "companies", item: "anthropic", legacyCapturedAt: "2026-12-03T17:46:00.336Z" },
];

/**
 * Lens questions as originally shipped in migrations/0002_seed.sql. Kept here solely so 0002 stays byte-identical
 * while migrations/0005_lens_questions.sql upgrades existing databases idempotently and store.mjs falls back cleanly
 * even before 0005 is applied.
 */
export const LEGACY_0002_QUESTIONS = {
  "companies/aesthetic": "Whose visual & interaction craft would you rather study?",
  "companies/product": "Whose product model & workflow design inspires you more?",
  "companies/work": "Which team's problems & way of working would you rather collaborate with?",
  "names/product-name": "Which name feels stronger for a flagship software product?",
  "names/systems-tool": "Which name fits a sharp developer/agent infrastructure tool?",
  "names/memorable": "Which name sticks in your head longer when spoken aloud?",
  "references/editorial": "Which reference nails editorial restraint & visual clarity better?",
  "references/density": "Which reference handles rich information density more gracefully?",
  "references/warmth": "Which reference feels warmer, calmer, and more timeless?",
};

/** Sharpened explicit ranking questions for every seeded lens (keyed by `${listId}/${lensId}`). */
export const SHARPENED_LENS_QUESTIONS = Object.fromEntries(
  SEED.lists.flatMap((list) => list.lenses.map((lens) => [`${list.id}/${lens.id}`, lens.question])),
);

/**
 * Resolve the explicit ranking question for a lens: uses the sharpened fallback whenever a seeded lens is blank or
 * still carries its legacy 0002 wording, while preserving any custom question on user-created/edited lenses.
 */
export function resolveLensQuestion(listId, lensId, question) {
  const key = `${listId}/${lensId}`;
  const trimmed = typeof question === "string" ? question.trim() : "";
  const sharpened = SHARPENED_LENS_QUESTIONS[key];
  if (!trimmed) return sharpened ?? "Which is better?";
  if (sharpened && LEGACY_0002_QUESTIONS[key] === trimmed) return sharpened;
  return trimmed;
}

/**
 * The seed as it was when migrations/0002_seed.sql was applied: items without `meta.brand_kit` (attached by
 * 0003_company_brand_kits.sql), without the late previews (attached by 0004_reference_previews.sql), without the late
 * items (upserted by their own migration, see LATE_ITEMS), and with the original 0002 lens questions (sharpened by
 * 0005_lens_questions.sql), so 0002 stays byte-identical after deploy.
 */
export function withoutBrandKits(seed = SEED) {
  return {
    ...seed,
    lists: seed.lists.map((list) => ({
      ...list,
      lenses: list.lenses.map((lens) => {
        const legacy = LEGACY_0002_QUESTIONS[`${list.id}/${lens.id}`];
        return legacy ? { ...lens, question: legacy } : lens;
      }),
      items: list.items.filter((item) => !lateItem(list.id, item.id)).map((item) => {
        const late = isLatePreview(list.id, item.id) && item.meta && "preview" in item.meta;
        if (!item.meta || (!("brand_kit" in item.meta) && !late)) return item;
        const { brand_kit, ...meta } = item.meta;
        if (late) delete meta.preview;
        return { ...item, meta };
      }),
    })),
  };
}

/** Literal SQL for D1 migrations: one statement per line, no bound parameters. */
export function renderSeedSql(seed = SEED) {
  seed = withoutBrandKits(seed);
  const lines = [
    "-- Verdict seed lists, generated from seed/lists.json by `node scripts/seed.mjs build`. Do not edit by hand.",
    "-- Sources: supercortex taste/companies.md, taste/names.md and taste/references/index.json (2026-12-03).",
    "-- Idempotent: INSERT OR IGNORE never overwrites existing rows, so re-running is safe.",
    "",
  ];
  for (const { sql, params } of seedStatements(seed)) {
    let i = 0;
    lines.push(`${sql.replace(/\?/g, () => literal(params[i++]))};`);
  }
  return lines.join("\n") + "\n";
}

/**
 * migrations/0003_company_brand_kits.sql: attach each company's captured brand kit (public/brand-kits/<slug>/) to its
 * item's `meta.brand_kit`. Idempotent: json_set only writes that one key, so other meta keys survive and re-running
 * converges to the same rows. Touches `items` only; the append-only `votes` log and its triggers are untouched.
 */
export function renderBrandKitSql(seed = SEED) {
  const lines = [
    "-- Company brand kits, generated from seed/lists.json by `node scripts/seed.mjs build`. Do not edit by hand.",
    "-- Captured by `node scripts/capture-brand-kits.mjs` into public/brand-kits/<slug>/ (screenshots, motion clip, kit.json).",
    "-- Idempotent: json_set replaces only meta.brand_kit on existing company items; votes and their triggers are untouched.",
    "",
  ];
  for (const list of seed.lists) {
    for (const item of list.items) {
      const kit = item.meta?.brand_kit;
      if (!kit || lateItem(list.id, item.id)) continue; // late items carry their kit in their own migration
      const recaptured = RECAPTURED_BRAND_KITS.find((r) => r.list === list.id && r.item === item.id);
      const renderedKit = recaptured ? { ...kit, captured_at: recaptured.legacyCapturedAt } : kit;
      lines.push(
        `UPDATE items SET meta = json_set(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.brand_kit', json(${literal(JSON.stringify(renderedKit))})) ` +
          `WHERE list_id = ${literal(list.id)} AND id = ${literal(item.id)};`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

/**
 * migrations/0004_reference_previews.sql: attach previews captured after 0002 shipped (LATE_PREVIEWS) to `meta.preview`,
 * so every item in an aesthetic list carries visual proof. Idempotent json_set on `items` only; votes are untouched.
 */
export function renderLatePreviewSql(seed = SEED) {
  const lines = [
    "-- Late reference previews, generated from seed/lists.json by `node scripts/seed.mjs build`. Do not edit by hand.",
    "-- Visual proof for aesthetic items captured after 0002_seed.sql shipped (public/media/references/<id>.webp).",
    "-- Idempotent: json_set replaces only meta.preview on the listed items; votes and their triggers are untouched.",
    "",
  ];
  for (const { list: listId, item: itemId } of LATE_PREVIEWS) {
    const item = seed.lists.find((l) => l.id === listId)?.items.find((it) => it.id === itemId);
    const preview = item?.meta?.preview;
    if (typeof preview !== "string") continue;
    lines.push(
      `UPDATE items SET meta = json_set(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.preview', ${literal(preview)}) ` +
        `WHERE list_id = ${literal(listId)} AND id = ${literal(itemId)};`,
    );
  }
  return lines.join("\n") + "\n";
}

/**
 * migrations/0005_lens_questions.sql: sharpen explicit ranking questions across all seeded lists and lenses.
 * Idempotent: UPDATE on `lenses` only; items, votes and append-only triggers are untouched.
 */
export function renderLensQuestionsSql(seed = SEED) {
  const lines = [
    "-- Sharpened explicit lens questions, generated from seed/lists.json by `node scripts/seed.mjs build`. Do not edit by hand.",
    "-- Makes every judging dimension unmistakable across Admired companies, Naming atlas, and Aesthetic references.",
    "-- Idempotent: updates only lenses.question for seeded lenses; items and append-only votes are untouched.",
    "",
  ];
  for (const list of seed.lists) {
    for (const lens of list.lenses) {
      lines.push(
        `UPDATE lenses SET question = ${literal(lens.question)} WHERE list_id = ${literal(list.id)} AND id = ${literal(lens.id)};`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

/**
 * migrations/0006_anthropic_hero_capture.sql: update Anthropic's `meta.brand_kit` with the recaptured hero metadata
 * (public/brand-kits/anthropic/kit.json) on existing databases that already applied 0003_company_brand_kits.sql.
 * Idempotent: json_set replaces only meta.brand_kit on companies/anthropic; other meta keys and votes are untouched.
 */
export function renderAnthropicHeroCaptureSql(seed = SEED) {
  const lines = [
    "-- Anthropic hero recapture brand-kit metadata, generated from seed/lists.json by `node scripts/seed.mjs build`. Do not edit by hand.",
    "-- Updates meta.brand_kit on existing databases where 0003_company_brand_kits.sql was already applied.",
    "-- Idempotent: json_set replaces only meta.brand_kit on companies/anthropic; other meta keys and votes are untouched.",
    "",
  ];
  for (const { list: listId, item: itemId } of RECAPTURED_BRAND_KITS) {
    const item = seed.lists.find((l) => l.id === listId)?.items.find((it) => it.id === itemId);
    const kit = item?.meta?.brand_kit;
    if (!kit) continue;
    lines.push(
      `UPDATE items SET meta = json_set(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.brand_kit', json(${literal(JSON.stringify(kit))})) ` +
        `WHERE list_id = ${literal(listId)} AND id = ${literal(itemId)};`,
    );
  }
  return lines.join("\n") + "\n";
}

/**
 * A LATE_ITEMS migration (e.g. migrations/0007_add_superlogical.sql): upsert each late item with its full row and meta
 * (brand_kit, preview, tags). Idempotent: ON CONFLICT (list_id, id) DO UPDATE rewrites the seeded columns in place, so
 * applying it twice leaves exactly one row per list and keeps the first position, `retired` flag and created_at.
 * A fresh insert goes to the end of its list. Touches `items` only; the append-only `votes` log is untouched.
 */
export function renderLateItemsSql(migration, seed = SEED) {
  const entries = LATE_ITEMS.filter((l) => l.migration === migration);
  if (!entries.length) throw new Error(`no LATE_ITEMS for ${migration}`);
  const names = [...new Set(entries.map((l) => l.item))].join(", ");
  const lists = [...new Set(entries.map((l) => l.list))].join(" and ");
  const lines = [
    `-- Late items (${names} → ${lists}), generated from seed/lists.json by \`node scripts/seed.mjs build\`. Do not edit by hand.`,
    "-- Each item arrives with its full meta: the captured brand kit (public/brand-kits/<slug>/), preview, tags and notes.",
    "-- Idempotent: INSERT … ON CONFLICT (list_id, id) DO UPDATE, so re-running converges on one row per list; votes are untouched.",
    "",
  ];
  for (const { list: listId, item: itemId, addedAt } of entries) {
    const item = seed.lists.find((l) => l.id === listId)?.items.find((it) => it.id === itemId);
    if (!item) throw new Error(`LATE_ITEMS: ${listId}/${itemId} is not in seed/lists.json`);
    const values = [listId, item.id, item.title, item.kind, item.body ?? "", item.url ?? null, JSON.stringify(item.meta ?? {})].map(literal);
    lines.push(
      `INSERT INTO items (list_id, id, title, kind, body, url, meta, position, retired, created_at) VALUES (${values.join(", ")}, ` +
        `(SELECT COALESCE(MAX(position), 0) + 1 FROM items WHERE list_id = ${literal(listId)}), 0, ${literal(addedAt)}) ` +
        "ON CONFLICT (list_id, id) DO UPDATE SET title = excluded.title, kind = excluded.kind, body = excluded.body, url = excluded.url, meta = excluded.meta;",
    );
  }
  return lines.join("\n") + "\n";
}

/**
 * The structural visual-proof gate over the seed: every item in an aesthetic list (see isAestheticList) must carry
 * a complete brand kit or a same-origin image. Returns [{ list, id, title, problems }]; empty means the gate passes.
 */
export function seedVisualProofProblems(seed = SEED) {
  const out = [];
  for (const list of seed.lists) {
    if (!isAestheticList(list)) continue;
    for (const o of visualProofOffenders(list.items)) out.push({ list: list.id, ...o });
  }
  return out;
}
