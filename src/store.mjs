import { playabilityProblems } from "./playability-proof.mjs";
import { ARTIFACT_LINK, blindMedia, comparisonDetails, isLivePageUrl, previewAddress, runnerBody, stripJson } from "./judging-content.mjs";
import { scanProvenance } from "./science/blind.mjs";
import { ARTIFACT_ORIGIN, proxiedMedia, visualPreview } from "./media.mjs";
// Storage over the Cloudflare D1 API (prepare / bind / all / first / run / batch). The same code runs against D1 in
// production and against src/d1-sqlite.mjs (node:sqlite) in local dev and tests.
import { latestLiveVote } from "./elo.mjs";
import { assertVisualProof, assignIds, matchesFilter, slugify } from "./import.mjs";
import { lineageOf, readLineage, withoutLineage } from "./lineage.mjs";
import { resolveLensQuestion, seedStatements } from "./seed.mjs";

export class StoreError extends Error {
  constructor(message, status = 400, details = {}) { super(message); this.status = status; this.details = details; }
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
    ...lineageOf(r),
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

const listMeta = (row) => {
  const meta = parseJson(row.meta_json, null);
  return meta ? { kind: meta.kind, meta } : {};
};

export async function listLists(db) {
  const [lists, lenses, items, votes] = await db.batch([
    db.prepare("SELECT id, title, description, source, position, created_at, meta_json, cadence FROM lists WHERE archived_at IS NULL ORDER BY position, created_at, id"),
    db.prepare("SELECT list_id, id, title, question, k, filter, position, archived FROM lenses ORDER BY list_id, position, id"),
    db.prepare("SELECT list_id, COUNT(*) AS n FROM items WHERE retired = 0 GROUP BY list_id"),
    db.prepare("SELECT list_id, kind, COUNT(*) AS n FROM votes GROUP BY list_id, kind"),
  ]);
  const itemCount = new Map(items.results.map((r) => [r.list_id, r.n]));
  const voteCount = new Map();
  const lensesByList = Map.groupBy(lenses.results.filter((r) => !r.archived), (r) => r.list_id);
  for (const r of votes.results) voteCount.set(r.list_id, (voteCount.get(r.list_id) ?? 0) + (r.kind === "vote" ? r.n : -r.n));
  return lists.results.map((l) => ({
    id: l.id,
    title: l.title,
    description: l.description,
    source: l.source,
    cadence: l.cadence,
    ...listMeta(l),
    itemCount: itemCount.get(l.id) ?? 0,
    judgments: voteCount.get(l.id) ?? 0,
    lenses: (lensesByList.get(l.id) ?? []).map((x) => lensFromRow(x)),
  }));
}

function listFromRow(row) {
  return { id: row.id, title: row.title, description: row.description, source: row.source, createdAt: row.created_at, cadence: row.cadence, ...listMeta(row),
    ...(row.archived_at ? { archived_at: row.archived_at } : {}) };
}

/** Load the ranking queue's list contexts and vote logs in one D1 batch. */
export async function listDeckInputs(db) {
  const [lists, lenses, items, votes] = await db.batch([
    db.prepare("SELECT * FROM lists WHERE archived_at IS NULL ORDER BY position, created_at, id"),
    db.prepare("SELECT lenses.* FROM lenses JOIN lists ON lists.id = lenses.list_id WHERE lists.archived_at IS NULL ORDER BY lenses.list_id, lenses.position, lenses.id"),
    db.prepare("SELECT items.* FROM items JOIN lists ON lists.id = items.list_id WHERE lists.archived_at IS NULL AND items.retired = 0 ORDER BY items.list_id, items.position, items.id"),
    db.prepare("SELECT votes.* FROM votes JOIN lists ON lists.id = votes.list_id WHERE lists.archived_at IS NULL ORDER BY votes.id"),
  ]);
  const lensesByList = Map.groupBy(lenses.results, (r) => r.list_id);
  const itemsByList = Map.groupBy(items.results, (r) => r.list_id);
  const votesByList = Map.groupBy(votes.results, (r) => r.list_id);
  return lists.results.map((row) => {
    const voteRows = votesByList.get(row.id) ?? [];
    const votesByLens = Map.groupBy(voteRows, (r) => r.lens_id);
    return {
      ctx: {
        list: listFromRow(row),
        visualCandidateGates: row.visual_candidate_gates === 1,
        lenses: (lensesByList.get(row.id) ?? []).map((r) => lensFromRow(r)),
        items: (itemsByList.get(row.id) ?? []).map(itemFromRow),
      },
      recordsForLens: (lensId) => (votesByLens.get(lensId) ?? []).map(recordFromRow),
    };
  });
}

/** The list, its lenses and all its items (retired included, flagged). Throws 404 for an unknown list. */
export async function getList(db, listId) {
  const [list, lenses, items] = await db.batch([
    db.prepare("SELECT * FROM lists WHERE id = ?").bind(listId),
    db.prepare("SELECT id, title, question, k, filter, position, archived FROM lenses WHERE list_id = ? ORDER BY position, id").bind(listId),
    db.prepare("SELECT * FROM items WHERE list_id = ? ORDER BY position, id").bind(listId),
  ]);
  const row = list.results[0];
  if (!row) throw new StoreError(`No list called ${JSON.stringify(listId)}.`, 404);
  return {
    list: listFromRow(row),
    visualCandidateGates: row.visual_candidate_gates === 1,
    lenses: lenses.results.map((x) => lensFromRow(x, row.id)),
    items: items.results.map(itemFromRow),
  };
}

export function findLens(ctx, lensId) {
  const lens = ctx.lenses.find((l) => l.id === lensId);
  if (!lens) throw new StoreError(`No lens called ${JSON.stringify(lensId)} in ${ctx.list.title}.`, 404);
  return lens;
}

/** Items a lens pairs and ranks: active (not retired) and matching its filter. */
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
 * Undo: append a retraction of the judge's latest live vote in this lens. Returns the retracted vote and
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
 * Import items into a new list, or sync them into an existing one: each incoming item matches an existing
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
  if (ctx?.list.archived_at) throw new StoreError("This list has been archived.", 409);
  if (ctx?.list.meta) throw new StoreError("Add initiative candidates through the items endpoint.", 422);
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
      const { generation, parent_id, origin } = it.lineage ?? hit;
      const sameLineage = generation === hit.generation && parent_id === hit.parent_id && origin === hit.origin;
      if (hit.title === it.title && hit.body === it.body && (hit.url ?? null) === (it.url ?? null) && sameMeta(hit.meta, it.meta) && sameLineage) {
        report.unchanged++;
      } else {
        const lineageSet = it.lineage ? ", generation = ?, parent_id = ?, origin = ?" : "";
        const lineageValues = it.lineage ? [generation, parent_id, origin] : [];
        statements.push(db.prepare(`UPDATE items SET title = ?, kind = ?, body = ?, url = ?, meta = ?${lineageSet} WHERE list_id = ? AND id = ?`)
          .bind(it.title, it.kind, it.body, it.url ?? null, JSON.stringify(it.meta ?? {}), ...lineageValues, id, hit.id));
        report.updated++;
      }
    } else fresh.push(it);
  }
  const withIds = assignIds(fresh.map((it) => (it.id && byId.has(it.id) ? { ...it, id: undefined } : it)), new Set(byId.keys()));
  let position = ctx.items.reduce((m, it) => Math.max(m, it.position ?? 0), 0);
  for (const it of withIds) {
    statements.push(db.prepare("INSERT INTO items (list_id, id, title, kind, body, url, meta, position, retired, created_at, generation, parent_id, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)")
      .bind(id, it.id, it.title, it.kind, it.body, it.url ?? null, JSON.stringify(it.meta ?? {}), ++position, at,
        it.lineage?.generation ?? null, it.lineage?.parent_id ?? null, it.lineage?.origin ?? null));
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

const initiativeSlug = /^[a-z0-9][a-z0-9-]{0,63}$/;
const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const textField = (value) => typeof value === "string" ? value.trim() : "";

function validateCadence(cadence) {
  if (cadence !== "finite" && cadence !== "forever") {
    throw new StoreError('cadence must be "finite" or "forever".', 400);
  }
  return cadence;
}

export async function updateDeckCadence(db, listId, input) {
  const { cadence } = input ?? {};
  if (cadence !== undefined) {
    await db.prepare("UPDATE lists SET cadence = ? WHERE id = ? AND archived_at IS NULL")
      .bind(validateCadence(cadence), listId).run();
  }
}

export async function createOrGetInitiativeList(db, input) {
  const { id, title, description, question, kind, blind, cadence = "finite" } = input ?? {};
  validateCadence(cadence);
  const name = textField(title);
  if ((name.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 4 || name.length > 200 || /^build\s+comparison$/i.test(name)) {
    throw new StoreError("Give the initiative a specific title with at least four alphanumeric characters.", 422);
  }
  const listId = id ?? slugify(name);
  if (typeof listId !== "string" || !initiativeSlug.test(listId)) {
    throw new StoreError("Provide a list ID using up to 64 lowercase letters, digits and hyphens.", 422);
  }
  const prompt = textField(question) || "Which is better?";
  const meta = { kind: textField(kind) || "visual", blind: blind !== false, description: textField(description) };
  const at = new Date().toISOString();
  const [insert] = await db.batch([
    db.prepare(`INSERT INTO lists (id, title, description, position, created_at, meta_json, cadence, visual_candidate_gates)
      VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM lists), ?, ?, ?, 1)
      ON CONFLICT(id) DO NOTHING`).bind(listId, name, meta.description, at, JSON.stringify(meta), cadence),
    db.prepare(`INSERT INTO lenses (list_id, id, title, question, position, created_at)
      VALUES (?, 'default', ?, ?, -1, ?) ON CONFLICT(list_id, id) DO NOTHING`).bind(listId, prompt, prompt, at),
  ]);
  const ctx = await getList(db, listId);
  return { ctx, list: ctx.list, lens: findLens(ctx, "default"), created: Boolean(insert.meta.changes) };
}

const SAFE_LINK = /^https?:\/\/[^\s\\]+$/i;
export function candidateLink(value) {
  if (proxiedMedia(value) === value) return value;
  if (typeof value !== "string" || !SAFE_LINK.test(value)) return null;
  try {
    const url = new URL(value);
    return url.username || url.password ? null : value;
  } catch { return null; }
}

export const CANDIDATE_KINDS = ["live_code", "visual_concept"];
const initiativeProvenance = ["linen", "juice", "tryjuice", "chatgpt", "agy"];
const candidateProvenance = (candidate) => object(candidate?.provenance) ? withoutLineage(candidate.provenance) : null;
/** Every string held anywhere inside a value: the leaves of nested objects and arrays, at any depth. */
function collectStrings(value) {
  const strings = [];
  const stack = [value];
  while (stack.length) {
    const entry = stack.pop();
    if (typeof entry === "string") strings.push(entry);
    else if (entry && typeof entry === "object") stack.push(...Object.values(entry).reverse());
  }
  return strings;
}
/** Every builder value a candidate declares, however deeply its provenance nests it. */
const declaredProvenance = (candidate) => collectStrings(candidateProvenance(candidate) ?? {});

/** Provenance fields that hold the candidate's own address. Their host is where the work is stored, not who built it. */
const ARTIFACT_FIELDS = new Set(["preview_url", "artifact_url"]);
/** Verdict's own artifact store serves every deck. A provenance copy of an address there names the store, not a builder. */
const ARTIFACT_HOST = new URL(ARTIFACT_ORIGIN).hostname;
/**
 * The hostname of every address a candidate declares as a builder value, at any depth. A builder given as an address
 * ("https://studio.example.test") names itself by its host, so a blind link on that host names the builder too.
 */
function declaredHosts(provenance) {
  const hosts = [];
  const stack = [provenance];
  while (stack.length) {
    const entry = stack.pop();
    if (typeof entry === "string") {
      if (!/^https?:\/\//i.test(entry)) continue;
      try { hosts.push(new URL(entry).hostname.replace(/^www\./, "")); } catch { /* Not an address after all. */ }
    } else if (Array.isArray(entry)) stack.push(...entry);
    else if (entry && typeof entry === "object") {
      for (const [key, field] of Object.entries(entry)) if (!ARTIFACT_FIELDS.has(key)) stack.push(field);
    }
  }
  return hosts.filter((host) => host && host !== ARTIFACT_HOST);
}

function blindCandidateUrl(src, declared) {
  let decoded = src;
  for (let depth = 0; /%[\da-f]{2}/i.test(decoded); depth++) {
    if (depth === 8) return false;
    try { decoded = decodeURIComponent(decoded); } catch { return false; }
  }
  return !scanProvenance([src, decoded], declared, { artifactLink: true }).length;
}

/** Terms a blind link may not contain: every declared builder value, builder hostname and lineage marker in the deck. */
export function blindTerms(items) {
  const terms = new Set(initiativeProvenance);
  for (const item of items) {
    for (const value of declaredProvenance(item.meta)) if (!SAFE_LINK.test(value)) terms.add(value);
    for (const host of declaredHosts(candidateProvenance(item.meta) ?? {})) terms.add(host);
    if (item.generation >= 1 || item.origin || item.parent_id) {
      for (const term of [`Gen ${item.generation}`, `Generation ${item.generation}`, item.parent_id, item.origin]) {
        if (term) terms.add(term);
      }
    }
  }
  return [...terms];
}

/**
 * A stored link that a blind judge may open. The whole link is scanned as stored: setting the deck or candidate id
 * aside first would let an id that is part of a declared builder ("press" in "Orchid Press") mask that builder.
 */
export function blindLink(value, terms) {
  const link = candidateLink(value);
  if (!link) return null;
  return blindCandidateUrl(link, terms) ? link : null;
}

function initiativeCandidate(candidate, blind, declared) {
  if (!object(candidate)) throw new StoreError("Each candidate must be an object.", 422);
  const title = textField(candidate.title) || "Visual candidate";
  const body = textField(candidate.body);
  if (/^build\s+result$/i.test(title) || /\b(?:exitCode|stderrOffset|stdoutOffset)\b/i.test(`${title} ${body}`)
    || runnerBody(body) || (candidate.body != null && typeof candidate.body !== "string")) {
    throw new StoreError("Candidates must describe the work without Build result titles or runner JSON.", 422);
  }
  if (title.length > 200) throw new StoreError("Candidate title is too long.", 422);
  const provenance = candidateProvenance(candidate);
  const lineage = readLineage(candidate);
  if (blind && lineage) {
    const { generation, parent_id, origin } = lineage;
    declared = [...declared, `Gen ${generation}`, `Generation ${generation}`, parent_id, origin].filter(Boolean);
  }
  const input = candidate.media ?? {};
  // A preview can be a live page. Only proxyable visual media can be rendered as screenshots or video.
  const { preview_url = previewAddress(candidate), ...visual } = input;
  const { media, invalid } = blindMedia(visual, blind ? declared : null);
  if (!object(input) || invalid || Object.values(media ?? {}).flat().some((src) => !proxiedMedia(src))
    || (preview_url != null && !candidateLink(preview_url))) {
    throw new StoreError("Supply valid candidate media URLs.", 422);
  }
  const url = candidate.url == null ? null : candidateLink(candidate.url);
  if (candidate.url != null && !url) throw new StoreError("Supply a valid candidate URL.", 422);
  const prose = stripJson(body).replace(ARTIFACT_LINK, " ").replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi, " ").trim();
  if (!Object.values(media).flat().length && !preview_url && !isLivePageUrl(url) && (prose.length < 12 || !/\p{L}/u.test(prose))) {
    throw new StoreError("Each candidate needs a visual preview or at least 12 characters of human-readable prose.", 422);
  }
  const id = candidate.id ?? crypto.randomUUID();
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    throw new StoreError("Supply a valid candidate ID.", 422);
  }
  if (blind && (scanProvenance([title, body, id], declared).length
    || [...Object.values(media).flat(), url, preview_url].filter(Boolean).some((src) => !blindCandidateUrl(src, declared)))) {
    throw new StoreError("Blinded candidate text and URLs must omit provenance.", 422);
  }
  if (preview_url) media.preview_url = preview_url;
  const { candidate_kind } = candidate;
  if (candidate_kind != null && !CANDIDATE_KINDS.includes(candidate_kind)) {
    throw new StoreError("candidate_kind must be live_code or visual_concept.", 422);
  }
  return { id, title, body: body.slice(0, 600), url, lineage, kind: Object.keys(media).length ? "image" : "text",
    meta: { ...comparisonDetails(candidate, [...declared, ...declaredProvenance(candidate)]), media, provenance, blind, ...(candidate_kind ? { candidate_kind } : {}) } };
}

export function candidateKind(item, address) {
  const declared = item.meta?.candidate_kind;
  return declared ?? (!visualPreview(address) && isLivePageUrl(address) ? "live_code" : "visual_concept");
}

const MIN_VISUAL_CANDIDATES = 5;
const requiresMinimum = (ctx) => ctx.visualCandidateGates && ctx.list.kind === "visual" && ctx.list.cadence === "finite";

function distinctCandidates(items) {
  const keys = new Set();
  for (const item of items) {
    if (item.retired) continue;
    const url = item.meta?.media?.preview_url ?? item.url;
    let address = url;
    if (url) {
      try {
        const parsed = new URL(url);
        parsed.hash = "";
        address = parsed.href;
      } catch { /* Relative media paths already have a stable address. */ }
    }
    const label = (value) => (value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
    keys.add(address ? JSON.stringify([address]) : JSON.stringify([label(item.title), label(item.meta?.axis)]));
  }
  return keys.size;
}

export function visualReadiness(ctx) {
  if (!requiresMinimum(ctx)) return {};
  return { ready_to_judge: distinctCandidates(ctx.items) >= MIN_VISUAL_CANDIDATES };
}

export async function addInitiativeCandidates(db, listId, candidates, { blind, skipPlayabilityGate = false } = {}) {
  const ctx = await getList(db, listId);
  if (ctx.list.archived_at) throw new StoreError("This list has been archived.", 409);
  const input = object(candidates) && Object.hasOwn(candidates, "candidates") ? candidates.candidates : [candidates];
  if (!Array.isArray(input) || !input.length) throw new StoreError("Supply at least one candidate.", 422);
  const isBlind = ctx.list.meta?.blind === true || blind === true;
  const declared = isBlind ? [...new Set([...initiativeProvenance, ...input.flatMap(declaredProvenance)])] : [];
  const entries = input.map((candidate) => initiativeCandidate(candidate, isBlind, declared));
  const details = entries.flatMap((entry, index) => {
    const proof = input[index].playability_proof;
    if (candidateKind(entry, entry.meta.media.preview_url ?? entry.url) !== "live_code") return [];
    if (!Object.hasOwn(input[index], "playability_proof") && (ctx.list.kind !== "visual" || skipPlayabilityGate)) return [];
    const problems = playabilityProblems(proof);
    return problems.length ? [{ index, id: entry.id, problems }] : [];
  });
  if (details.length) throw new StoreError("playability_gate_failed", 422, { details });

  const at = new Date().toISOString();
  if (requiresMinimum(ctx) && candidates.allow_partial !== true) {
    const resulting = new Map(ctx.items.map((item) => [item.id, item]));
    const additions = [];
    for (const entry of entries) {
      if (resulting.has(entry.id)) continue;
      resulting.set(entry.id, entry);
      additions.push(entry);
    }
    const actual = distinctCandidates(resulting.values());
    if (actual < MIN_VISUAL_CANDIDATES) {
      throw new StoreError("min_candidates_required", 422, { minimum: MIN_VISUAL_CANDIDATES, actual });
    }
    if (additions.length) {
      // Initiative ingest only appends. Guard the snapshot so a concurrent append cannot
      // occupy an ID used to satisfy the minimum between validation and insertion.
      const { results } = await db.prepare(`INSERT INTO items
        (list_id, id, title, kind, body, url, meta, position, created_at, generation, parent_id, origin)
        SELECT ?1, value ->> '$.id', value ->> '$.title', value ->> '$.kind', value ->> '$.body',
          value ->> '$.url', value -> '$.meta',
          (SELECT COALESCE(MAX(position), 0) FROM items WHERE list_id = ?1) + key + 1,
          ?2, value ->> '$.lineage.generation', value ->> '$.lineage.parent_id', value ->> '$.lineage.origin'
        FROM json_each(?3)
        WHERE (SELECT COUNT(*) FROM items WHERE list_id = ?1) = ?4
          AND EXISTS (SELECT 1 FROM lists WHERE id = ?1 AND archived_at IS NULL)
        RETURNING id`).bind(listId, at, JSON.stringify(additions), ctx.items.length).all();
      if (!results.length) throw new StoreError("The deck changed while finalizing. Retry the batch.", 409);
    }
  } else {
    await db.batch(entries.map((it) => db.prepare(`INSERT INTO items
      (list_id, id, title, kind, body, url, meta, position, created_at, generation, parent_id, origin)
      VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM items WHERE list_id = ?), ?, ?, ?, ?)
      ON CONFLICT(list_id, id) DO NOTHING`).bind(listId, it.id, it.title, it.kind, it.body, it.url, JSON.stringify(it.meta), listId, at,
        it.lineage?.generation ?? null, it.lineage?.parent_id ?? null, it.lineage?.origin ?? null)));
  }
  const ids = new Set(entries.map((it) => it.id));
  const stored = await getList(db, listId);
  return { items: stored.items.filter((it) => ids.has(it.id)), count: ids.size, ...visualReadiness(stored) };
}

export async function archiveList(db, listId) {
  const result = await db.prepare("UPDATE lists SET archived_at = COALESCE(archived_at, ?) WHERE id = ?")
    .bind(new Date().toISOString(), listId).run();
  if (!result.meta.changes) throw new StoreError("List not found.", 404);
  return { archived: true, id: listId };
}
