// Seed lists: one source (seed/lists.json) rendered two ways. As bound statements for the runtime seed endpoint, and
// as literal SQL for seed/seed.sql and migrations/0002_seed.sql. Every statement is INSERT OR IGNORE, so seeding is
// idempotent and never overwrites a list, lens or item that already exists.
import SEED from "../seed/lists.json" with { type: "json" };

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
        params: [list.id, item.id, item.title, item.kind, item.body ?? "", item.url ?? null, JSON.stringify(item.meta ?? {}), i + 1, at],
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

/** Literal SQL for D1 migrations: one statement per line, no bound parameters. */
export function renderSeedSql(seed = SEED) {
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
