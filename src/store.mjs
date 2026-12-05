// Storage over the Cloudflare D1 API (prepare / bind / all / first / run / batch). The same code runs against D1 in
// production and against src/d1-sqlite.mjs (node:sqlite) in local dev and tests.
import { latestLiveVote } from "./elo.mjs";
import { assertVisualProof, assignIds, matchesFilter, slugify } from "./import.mjs";
import { resolveLensQuestion, seedStatements } from "./seed.mjs";

export class StoreError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const BATCH = 50;

async function runBatches(db, statements) {
  for (let i = 0; i < statements.length; i += BATCH) await db.batch(statements.slice(i, i + BATCH));
}

const parseJson = (text, fallback) => {
  try { return text ? JSON.parse(text) : fallback; } catch { return fallback; }
};

function itemFromRow(r) {
  return {
    id: r.id,
    title: r.title,
    kind: r.kind,
    body: r.body,
    url: r.url,
    meta: parseJson(r.meta, {}),
    position: r.position,
    retired: Boolean(r.retired),
    createdAt: r.created_at,
  };
}

function lensFromRow(r, listId = r.list_id) {
  return {
    id: r.id,
    title: r.title,
    question: resolveLensQuestion(listId, r.id, r.question),
    k: r.k,
    filter: parseJson(r.filter, null),
    position: r.position,
    archived: Boolean(r.archived),
  };
}

/** A log row as an engine record (src/elo.mjs). `seq` is the table's order of record. */
export function tasteFromRow(row) {
  return {
    ...(row.taste_note == null ? {} : { taste_note: row.taste_note }),
    ...(row.taste_tags == null ? {} : { taste_tags: JSON.parse(row.taste_tags) }),
  };
}

export function recordFromRow(r) {
  return {
    seq: r.id,
    kind: r.kind,
    lens: r.lens_id,
    judge: r.judge,
    left: r.left_id,
    right: r.right_id,
    outcome: r.outcome,
    ...(r.conviction == null ? {} : { conviction: r.conviction }),
    note: r.note,
    ...tasteFromRow(r),
    ms: r.ms,
    retracts: r.retracts,
    at: r.created_at,
  };
}

export async function listLists(db) {
  const [lists, lenses, items, votes] = await db.batch([
    db.prepare("SELECT id, title, description, source, position, created_at FROM lists ORDER BY position, created_at, id"),
    db.prepare("SELECT list_id, id, title, question, k, filter, position, archived FROM lenses ORDER BY list_id, position, id"),
    db.prepare("SELECT list_id, COUNT(*) AS n FROM items WHERE retired = 0 GROUP BY list_id"),
    db.prepare("SELECT list_id, kind, COUNT(*) AS n FROM votes GROUP BY list_id, kind"),
  ]);
  const itemCount = new Map(items.results.map((r) => [r.list_id, r.n]));
  const voteCount = new Map();
  for (const r of votes.results) voteCount.set(r.list_id, (voteCount.get(r.list_id) ?? 0) + (r.kind === "vote" ? r.n : -r.n));
  return lists.results.map((l) => ({
    id: l.id,
    title: l.title,
    description: l.description,
    source: l.source,
    itemCount: itemCount.get(l.id) ?? 0,
    judgments: voteCount.get(l.id) ?? 0,
    lenses: lenses.results.filter((x) => x.list_id === l.id && !x.archived).map((x) => lensFromRow(x, l.id)),
  }));
}

/** The list, its lenses and all its items (retired included, flagged). Throws 404 for an unknown list. */
export async function getList(db, listId) {
  const [list, lenses, items] = await db.batch([
    db.prepare("SELECT id, title, description, source, created_at FROM lists WHERE id = ?").bind(listId),
    db.prepare("SELECT id, title, question, k, filter, position, archived FROM lenses WHERE list_id = ? ORDER BY position, id").bind(listId),
    db.prepare("SELECT id, title, kind, body, url, meta, position, retired, created_at FROM items WHERE list_id = ? ORDER BY position, id").bind(listId),
  ]);
  const row = list.results[0];
  if (!row) throw new StoreError(`No list called ${JSON.stringify(listId)}.`, 404);
  return {
    list: { id: row.id, title: row.title, description: row.description, source: row.source, createdAt: row.created_at },
    lenses: lenses.results.map((x) => lensFromRow(x, row.id)),
    items: items.results.map(itemFromRow),
  };
}

export function findLens(ctx, lensId) {
  const lens = ctx.lenses.find((l) => l.id === lensId);
  if (!lens) throw new StoreError(`No lens called ${JSON.stringify(lensId)} in ${ctx.list.title}.`, 404);
  return lens;
}

/** Items a lens pairs and ranks: active (not retired) and matching its filter ([LIST-4], [LENS-6], [PAIR-5]). */
export const lensItems = (ctx, lens) => ctx.items.filter((it) => !it.retired && matchesFilter(it.meta, lens.filter));

export async function getRecords(db, listId, lensId = null) {
  const stmt = lensId
    ? db.prepare("SELECT * FROM votes WHERE list_id = ? AND lens_id = ? ORDER BY id").bind(listId, lensId)
    : db.prepare("SELECT * FROM votes WHERE list_id = ? ORDER BY id").bind(listId);
  return (await stmt.all()).results.map(recordFromRow);
}

export async function appendVote(db, { listId, lensId, judge, left, right, outcome, conviction = null, note = null, taste_note = null, taste_tags = null, ms = null, now = new Date() }) {
  const row = await db
    .prepare(
      "INSERT INTO votes (list_id, lens_id, kind, left_id, right_id, outcome, conviction, note, judge, ms, created_at, taste_note, taste_tags) VALUES (?, ?, 'vote', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
    )
    .bind(listId, lensId, left, right, outcome, conviction, note, judge, ms, now.toISOString(), taste_note, taste_tags && JSON.stringify(taste_tags))
    .first();
  return recordFromRow(row);
}

/**
 * Undo: append a retraction of the judge's latest live vote in this lens ([JUDGE-5]). Returns the retracted vote and
 * the retraction, or null when there is nothing left to undo. A concurrent undo that loses the race on the unique
 * retraction index retries against the fresh log.
 */
export async function appendRetraction(db, { listId, lensId, judge, now = new Date() }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const records = await getRecords(db, listId, lensId);
    const target = latestLiveVote(records, { judge, lens: lensId });
    if (!target) return null;
    try {
      const row = await db
        .prepare("INSERT INTO votes (list_id, lens_id, kind, judge, retracts, created_at) VALUES (?, ?, 'retract', ?, ?, ?) RETURNING *")
        .bind(listId, lensId, judge, target.seq, now.toISOString())
        .first();
      return { retracted: target, retraction: recordFromRow(row) };
    } catch (err) {
      if (!/UNIQUE/i.test(String(err?.message))) throw err;
    }
  }
  throw new StoreError("Couldn't undo that judgment. Try again.", 409);
}

const DEFAULT_LENS = { id: "overall", title: "Overall", question: "Which is better?" };

function cleanLens(lens) {
  if (!lens || (!lens.title && !lens.question)) return DEFAULT_LENS;
  const title = String(lens.title ?? "").trim().slice(0, 80) || "Overall";
  const question = String(lens.question ?? "").trim().slice(0, 200) || DEFAULT_LENS.question;
  return { id: slugify(lens.id || title).slice(0, 64), title, question };
}

const sameMeta = (a, b) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

/**
 * Import items into a new list, or sync them into an existing one ([LIST-3]): each incoming item matches an existing
 * one by explicit id, else URL, else title slug. Unchanged items do nothing, changed ones are updated, new ones are
 * added, and items missing from the source are reported and kept, never retired.
 */
export async function importItems(db, { listId = null, title, description = "", source = "", items, lens, now = new Date() }) {
  if (!items.length) throw new StoreError("Choose at least one item to add.");
  const at = now.toISOString();
  let ctx = null;
  if (listId) {
    try { ctx = await getList(db, listId); } catch (err) { if (err.status !== 404) throw err; }
  }
  const statements = [];
  let id = listId;
  if (!ctx) {
    const listTitle = String(title ?? "").trim().slice(0, 200);
    if (!listTitle) throw new StoreError("Give the new list a title.");
    const existing = new Set((await db.prepare("SELECT id FROM lists").all()).results.map((r) => r.id));
    const base = slugify(listId || listTitle);
    id = base;
    for (let n = 2; existing.has(id); n++) id = `${base}-${n}`;
    const position = ((await db.prepare("SELECT COALESCE(MAX(position), 0) AS p FROM lists").first())?.p ?? 0) + 1;
    statements.push(db.prepare("INSERT INTO lists (id, title, description, source, position, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, listTitle, String(description).slice(0, 500), String(source).slice(0, 200), position, at));
    const l = cleanLens(lens);
    statements.push(db.prepare("INSERT INTO lenses (list_id, id, title, question, k, filter, position, archived, created_at) VALUES (?, ?, ?, ?, 32, NULL, 1, 0, ?)").bind(id, l.id, l.title, l.question, at));
    ctx = { list: { id, title: listTitle }, lenses: [l], items: [] };
  } else if (lens && (lens.title || lens.question)) {
    const l = cleanLens(lens);
    if (!ctx.lenses.some((x) => x.id === l.id)) {
      statements.push(db.prepare("INSERT INTO lenses (list_id, id, title, question, k, filter, position, archived, created_at) VALUES (?, ?, ?, ?, 32, NULL, ?, 0, ?)").bind(id, l.id, l.title, l.question, ctx.lenses.length + 1, at));
      ctx = { ...ctx, lenses: [...ctx.lenses, l] };
    }
  }
  // Anti-bare-text gate: an aesthetic list (or one gaining an aesthetic lens) only accepts items with visual proof.
  // Synced items replace their meta, so the incoming items are what must carry it. Nothing is written on refusal.
  assertVisualProof(ctx.list, items, ctx.lenses);

  const byId = new Map(ctx.items.map((it) => [it.id, it]));
  const byUrl = new Map(ctx.items.filter((it) => it.url).map((it) => [it.url, it]));
  const bySlug = new Map(ctx.items.map((it) => [slugify(it.title), it]));
  const matched = new Set();
  const fresh = [];
  const report = { added: 0, updated: 0, unchanged: 0 };
  for (const it of items) {
    const hit = (it.id && byId.get(it.id)) || (it.url && byUrl.get(it.url)) || bySlug.get(slugify(it.title));
    if (hit && !matched.has(hit.id)) {
      matched.add(hit.id);
      if (hit.title === it.title && hit.body === it.body && (hit.url ?? null) === (it.url ?? null) && sameMeta(hit.meta, it.meta)) {
        report.unchanged++;
      } else {
        statements.push(db.prepare("UPDATE items SET title = ?, kind = ?, body = ?, url = ?, meta = ? WHERE list_id = ? AND id = ?").bind(it.title, it.kind, it.body, it.url ?? null, JSON.stringify(it.meta ?? {}), id, hit.id));
        report.updated++;
      }
    } else fresh.push(it);
  }
  const withIds = assignIds(fresh.map((it) => (it.id && byId.has(it.id) ? { ...it, id: undefined } : it)), new Set(byId.keys()));
  let position = ctx.items.reduce((m, it) => Math.max(m, it.position ?? 0), 0);
  for (const it of withIds) {
    statements.push(db.prepare("INSERT INTO items (list_id, id, title, kind, body, url, meta, position, retired, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)").bind(id, it.id, it.title, it.kind, it.body, it.url ?? null, JSON.stringify(it.meta ?? {}), ++position, at));
    report.added++;
  }
  const missing = ctx.items.filter((it) => !it.retired && !matched.has(it.id)).map((it) => it.id);
  await runBatches(db, statements);
  return { listId: id, ...report, missing: listId && ctx.items.length ? missing : [] };
}

/** Idempotent seed of the three built-in lists (INSERT OR IGNORE). */
export async function seed(db) {
  const statements = seedStatements().map(({ sql, params }) => db.prepare(sql).bind(...params));
  await runBatches(db, statements);
  return listLists(db);
}

/** SHA-256 of the list's items in a canonical form: the `commit` of an eval-trial export. */
export async function itemsDigest(items) {
  const canonical = [...items]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((it) => JSON.stringify({ id: it.id, title: it.title, kind: it.kind, body: it.body, url: it.url ?? null, meta: it.meta, retired: it.retired }))
    .join("\n");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
