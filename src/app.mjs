import { codenamesForDeck } from "./codename.mjs";
import { ARTIFACT_ORIGIN, mediaUpstream, proxiedMedia, visualPreview } from "./media.mjs";
import { TASTE_TAGS, validateTaste } from "./taste.mjs";
// Verdict's HTTP surface: the JSON API, exports, /healthz, and the app shell. One `handle(request, env)` serves both
// the Cloudflare Worker (worker/index.mjs) and the local dev server (src/dev-server.mjs).
//
// env: DB (D1 binding), ASSETS (static assets fetcher), ENVIRONMENT, RELEASE, REQUIRE_ACCESS ("true" in production).
import { verifyAccessJwt } from "./access.mjs";
import {
  archiveDuel, createDuel, frontierPreview, frontierSeat, getDuel, listDuels, science, settleDuel, showcase, updateDuelMedia, voteOnDuel,
} from "./duels.mjs";
import { deckProgress, defaultDeckLens, finitePairHistory, listDecks, rankingDeck, voteFlows } from "./decks.mjs";
import { leaderboard, liveVotes, judgedPairs, pairCapacity, selectForeverPair, selectPair, validConviction } from "./elo.mjs";
import { eloDeck, evalTrialRows, jsonl, votesJsonl } from "./export.mjs";
import { ImportError, VisualProofError, isLocalImage, parseSource, publicBrandKit } from "./import.mjs";
import { comparisonDetails, isLivePageUrl, previewAddress } from "./judging-content.mjs";
import { LineageError, canRevealLineage, generationBreakdown, lineageOf, usesLineage, withoutLineage } from "./lineage.mjs";
import { clientError, reportWorkerError } from "./sentry.mjs";
import {
  StoreError, candidateKind, visualReadiness, addInitiativeCandidates, archiveList, blindLink, blindTerms, candidateLink, createOrGetInitiativeList, appendRetraction, appendVote, findLens, getList, getRecords, importItems, itemsDigest, lensItems, listLists, seed, updateDeckCadence,
} from "./store.mjs";

export { isLivePageUrl };

export const CSP = [
  "default-src 'self'",
  "style-src 'self'",
  "script-src 'self'",
  "img-src 'self' data:",
  "media-src 'self'",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export const WORKSPACE_CSP = CSP.replace("img-src 'self' data:", "img-src 'self' data: https:")
  .replace("media-src 'self'", "media-src 'self' https:")
  + "; frame-src https: http://localhost:* http://127.0.0.1:*";

export const SECURITY_HEADERS = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
};

export const ACCESS_HEADER = "Cf-Access-Authenticated-User-Email";
export const ACCESS_JWT_HEADER = "Cf-Access-Jwt-Assertion";
export const LOCAL_JUDGE = "local-judge";
const NOTE_MAX = 500;
const BODY_LIMIT = 2_000_000;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function withHeaders(response, extra = {}, { https = false } = {}) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) headers.set(k, v);
  if (https) headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const json = (value, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });

const download = (body, filename, type) =>
  new Response(body, {
    headers: { "Content-Type": `${type}; charset=utf-8`, "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" },
  });

/** Production admits only a verified Access JWT. The email header is a local testing convenience. */
export async function judgeFor(request, env) {
  if (env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) {
    const email = await verifyAccessJwt(request.headers.get(ACCESS_JWT_HEADER), { team: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD, fetchImpl: env.ACCESS_FETCH ?? fetch });
    return email ? email.trim().toLowerCase().slice(0, 320) : null;
  }
  if (String(env.REQUIRE_ACCESS ?? "false") === "true") return null;
  const email = request.headers.get(ACCESS_HEADER)?.trim().toLowerCase();
  if (email) return email.slice(0, 320);
  return LOCAL_JUDGE;
}

async function readJson(request) {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) throw new HttpError(415, "Send JSON with Content-Type: application/json.");
  const text = await request.text();
  if (text.length > BODY_LIMIT) throw new HttpError(413, "That request is too large.");
  try { return text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, "That request isn't valid JSON."); }
}

/** Cross-site requests may not write: a browser always sends Origin on POST, and it must be this host. */
function assertSameOrigin(request, url) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) throw new HttpError(403, "Cross-origin writes are not allowed.");
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && !["same-origin", "none"].includes(site)) throw new HttpError(403, "Cross-site writes are not allowed.");
}

/** Per-request deck facts every card needs: the blind flag, each candidate's codename, and the terms a blind link may not carry. */
function deckOf(ctx) {
  const blind = ctx.list.meta?.blind === true;
  let terms;
  return {
    id: ctx.list.id,
    blind,
    initiative: Boolean(ctx.list.meta),
    codenames: codenamesForDeck(ctx.list.id, ctx.items.map((item) => item.id)),
    get terms() { return terms ??= blindTerms(ctx.items); },
  };
}

/** Provenance fields that hold an address. */
const PROVENANCE_LINKS = ["preview_url", "artifact_url", "url", "href"];

/**
 * Pre-vote blind provenance with every address that names a builder removed, at any depth. A string that looks like an
 * address, and any value under a link key, survives only when it passes the blind scan; emptied containers are dropped.
 */
function scrubBlindProvenance(value, deck, itemId) {
  const clean = (raw) => Boolean(blindLink(raw, deck.terms));
  if (typeof value === "string") {
    const text = value.trim();
    return (/^https?:\/\//i.test(text) || text.startsWith("/")) && !clean(value) ? undefined : value;
  }
  if (Array.isArray(value)) {
    const kept = value.map((entry) => scrubBlindProvenance(entry, deck, itemId)).filter((entry) => entry !== undefined);
    return kept.length ? kept : undefined;
  }
  if (value && typeof value === "object") {
    const kept = {};
    for (const [key, entry] of Object.entries(value)) {
      if (PROVENANCE_LINKS.includes(key) && !clean(entry)) continue;
      const scrubbed = scrubBlindProvenance(entry, deck, itemId);
      if (scrubbed !== undefined) kept[key] = scrubbed;
    }
    return Object.keys(kept).length ? kept : undefined;
  }
  return value;
}

/**
 * What the judging screen may see of an item: content only, never a rating. Every card carries its deck codename and
 * whether it is live code or a visual concept. `safeLinks` withholds a preview link that names its builder.
 */
function cardOf(item, deck, { blind = deck.blind, safeLinks = blind } = {}) {
  const media = {};
  // Stored stills and clips are held to the same scan as the preview link: an address that names its builder is withheld.
  const shown = (raw) => proxiedMedia(safeLinks ? blindLink(raw, deck.terms) : raw);
  for (const key of ["desktop", "desktop_dark", "mobile", "video"]) {
    const src = shown(item.meta?.media?.[key]);
    if (src) media[key] = src;
  }
  if (Array.isArray(item.meta?.media?.images)) {
    media.images = item.meta.media.images.map(shown).filter(Boolean);
  }
  const previewUrl = previewAddress(item.meta) ?? item.meta?.media?.preview_url ?? (deck.initiative ? item.url : null);
  // Scanned on every read: a later import can declare a builder that an already stored link names.
  const link = safeLinks ? blindLink(previewUrl, deck.terms) : candidateLink(previewUrl);
  // Only a link the judge may open is rendered, so a withheld address never reaches the stills or the video.
  const preview = visualPreview(link);
  if (preview?.kind === "video") media.video ??= preview.src;
  if (preview?.kind === "image" && !media.images?.includes(preview.src)) (media.images ??= []).push(preview.src);
  if (link && (item.meta?.media?.preview_url || preview || isLivePageUrl(link))) media.preview_url = preview?.src ?? link;
  // A page a judge can open and use is live code. Screenshots, clips and prose are visual concepts, wherever they are
  // hosted. The kind is read from the stored link, so it does not change when the link is withheld.
  const stored = candidateLink(previewUrl);
  const identity = {
    codename: deck.codenames.get(item.id),
    candidate_kind: candidateKind(item, stored),
  };
  const comparison = comparisonDetails(item.meta, deck.terms);
  if (blind) return { ...comparison, id: item.id, title: "Visual candidate", ...identity, kind: item.kind, body: item.body, media };
  // The candidate's own address is held to the same scan, and its domain is only read from an address that is shown.
  const itemUrl = safeLinks ? blindLink(item.url, deck.terms) : item.url;
  let domain = null;
  if (itemUrl) {
    try { domain = new URL(itemUrl).hostname.replace(/^www\./, ""); } catch {}
  }
  const m = item.meta && typeof item.meta === "object" ? item.meta : {};
  const details = {};
  for (const key of ["group", "fit", "status", "provenance", "section"]) {
    if (typeof m[key] === "string" && m[key].trim()) details[key] = m[key].trim().slice(0, 240);
  }
  if (Array.isArray(m.tags)) {
    const tags = m.tags.filter((t) => typeof t === "string" && t.trim()).slice(0, 12);
    if (tags.length) details.tags = tags;
  }
  return {
    id: item.id,
    title: item.title,
    ...identity,
    ...comparison,
    ...(Object.keys(media).length ? { media } : {}),
    kind: item.kind,
    body: item.body,
    url: itemUrl,
    domain,
    origin: typeof m.origin === "string" ? m.origin : null,
    details: Object.keys(details).length ? details : null,
    preview: [m.preview, m.image].find(isLocalImage) ?? null,
    // Visual dossier for brand-kit items: same-origin screenshots, motion, colours and type. Never a rating.
    brandKit: m.brand_kit ? publicBrandKit(m.brand_kit) : null,
  };
}

const parsePairParam = (value) => {
  const parts = String(value ?? "").split("~");
  return parts.length === 2 && parts[0] && parts[1] && parts[0] !== parts[1] ? parts : null;
};

/** Pairing state for one judge in one lens: the next pair (blind), the progress line, and an empty-state message. */
function nextPairView(ctx, lens, records, judge, { skip = null, salt = "" } = {}) {
  const items = lensItems(ctx, lens);
  const ids = new Set(items.map((i) => i.id));
  const votes = liveVotes(records).filter((v) => v.lens === lens.id && ids.has(v.left) && ids.has(v.right));
  const mine = votes.filter((v) => v.judge === judge);
  const recent = mine.slice(-2).reverse().map((v) => [v.left, v.right]);
  if (skip) recent.unshift(skip);
  const lastSeq = records.filter((r) => r.judge === judge).reduce((m, r) => Math.max(m, r.seq), 0);
  const { cadence } = ctx.list;
  const pairing = { items: [...ids], votes: mine, seed: [ctx.list.id, lens.id, judge, lastSeq, skip?.join("~") ?? "", salt].join("|") };
  const readiness = visualReadiness(ctx);
  const history = cadence === "forever" ? mine : finitePairHistory(records, judge, lens.id, ids);
  const pair = readiness.ready_to_judge === false ? null : (cadence === "forever"
    ? selectForeverPair({ ...pairing, previous: recent[0] })
    : selectPair({ ...pairing, recent, history }));
  const byId = new Map(items.map((i) => [i.id, i]));
  const prog = deckProgress(cadence, [...ids], mine, history);
  const total = pairCapacity(items.length);
  prog.pairs = { total, remaining: total - judgedPairs(history).size };
  const exhausted = readiness.ready_to_judge !== false && cadence !== "forever" && total > 0 && prog.pairs.remaining === 0;
  let empty = null;
  if (!pair) {
    if (readiness.ready_to_judge === false) empty = "Add at least five distinct candidates to start judging.";
    else if (exhausted) empty = "All unique pairs judged.";
    else empty = lens.filter && ctx.items.filter((i) => !i.retired).length >= 2
      ? `This lens matches ${items.length} item${items.length === 1 ? "" : "s"}. Change its filter or add items.`
      : "Add at least two items to start judging.";
  }
  const deck = deckOf(ctx);
  return {
    cadence,
    ...readiness,
    ...(cadence === "forever" ? {} : { exhausted }),
    pair: pair ? { left: cardOf(byId.get(pair.left), deck), right: cardOf(byId.get(pair.right), deck) } : null,
    progress: prog,
    empty,
    ...(cadence === "forever" ? { total_votes: votes.length, candidate_count: items.length, revisiting: pair?.revisiting ?? false } : {}),
  };
}

async function readNextPair(db, ctx, lens, judge, url) {
  const records = await getRecords(db, ctx.list.id, lens.id);
  const skip = parsePairParam(url.searchParams.get("skip"));
  const salt = (url.searchParams.get("salt") ?? "").slice(0, 32);
  return { lens: lensSummary(lens), ...nextPairView(ctx, lens, records, judge, { skip, salt }) };
}

function lensSummary(lens) {
  return { id: lens.id, title: lens.title, question: lens.question, k: lens.k, filter: lens.filter, archived: lens.archived };
}

function judgeParam(url, judge) {
  const j = url.searchParams.get("judge");
  if (!j || j === "me") return judge;
  if (j === "all") return null;
  return j.slice(0, 320);
}

const fileSafe = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, "-");

const MEDIA_REDIRECTS = new Set([301, 302, 303, 307, 308]);
const ARTIFACT_VERSION = /^[0-9a-f-]{36}$/;
const ARTIFACT_MEDIA_TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["webp", "image/webp"],
  ["gif", "image/gif"],
  ["avif", "image/avif"],
  ["mp4", "video/mp4"],
  ["webm", "video/webm"],
]);

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || size === 0) return null;
  const [, start, end] = match;
  if (!start && !end) return null;
  const offset = start ? Number(start) : Math.max(0, size - Number(end));
  const last = start && end ? Math.min(Number(end), size - 1) : size - 1;
  if (offset >= size || last < offset) return null;
  return { offset, length: last - offset + 1 };
}

async function artifactMedia(bucket, pathname, rangeHeader, invalid) {
  const versioned = /^\/a\/([a-z0-9][a-z0-9-]{0,62})\/v\/([0-9a-f-]{36})\/(.+)$/.exec(pathname);
  const latest = /^\/a\/([a-z0-9][a-z0-9-]{0,62})\/(.+)$/.exec(pathname);
  if (!latest) throw invalid;
  const [, slug, latestPath] = latest;
  const path = decodeURIComponent(versioned?.[3] ?? latestPath);
  if (path.startsWith("/") || (!versioned && path.startsWith("v/"))) throw invalid;

  const type = ARTIFACT_MEDIA_TYPES.get(/\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase());
  const unsupported = new HttpError(415, "Unsupported artifact media type.");
  if (!type) throw unsupported;

  const missing = new HttpError(404, "Artifact media not found.");
  let version = versioned?.[2];
  if (!version) {
    const manifest = await bucket.get(`latest/${slug}.json`);
    if (!manifest) throw missing;
    version = (await manifest.json())?.version;
    if (typeof version !== "string" || !ARTIFACT_VERSION.test(version)) throw missing;
  }

  const key = `versions/${slug}/${version}/files/${path}`;
  const headers = new Headers({
    "Content-Type": type,
    "Cache-Control": "private, max-age=300",
    "Accept-Ranges": "bytes",
  });
  let range;
  if (rangeHeader !== null) {
    const metadata = await bucket.head(key);
    if (!metadata) throw missing;
    range = parseRange(rangeHeader, metadata.size);
    if (!range) return json({ error: "Requested range is not satisfiable." }, 416, {
      "Content-Range": `bytes */${metadata.size}`,
      "Accept-Ranges": "bytes",
    });
  }

  const object = range ? await bucket.get(key, { range }) : await bucket.get(key);
  if (!object) throw missing;
  const storedType = object.httpMetadata?.contentType?.split(";")[0].trim().toLowerCase();
  if (storedType && storedType !== type) {
    await object.body.cancel();
    throw unsupported;
  }
  headers.set("Content-Length", range?.length ?? object.size);
  if (range) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
  return new Response(object.body, { status: range ? 206 : 200, headers });
}

async function proxyMedia(request, env, raw) {
  const invalid = new HttpError(400, "Invalid media URL.");
  let upstream = mediaUpstream(raw);
  if (!upstream) throw invalid;
  const { origin, pathname } = upstream;
  const artifact = upstream.origin === ARTIFACT_ORIGIN;
  const evoke = !artifact;

  const range = request.headers.get("Range");
  if (artifact && env.ARTIFACTS_BUCKET) return artifactMedia(env.ARTIFACTS_BUCKET, pathname, range, invalid);

  const headers = new Headers();
  if (range !== null) headers.set("Range", range);
  if (artifact && env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET) {
    headers.set("CF-Access-Client-Id", env.CF_ACCESS_CLIENT_ID);
    headers.set("CF-Access-Client-Secret", env.CF_ACCESS_CLIENT_SECRET);
  }
  if (evoke && env.EVOKE_API_TOKEN) headers.set("Authorization", `Bearer ${env.EVOKE_API_TOKEN}`);

  const unavailable = new HttpError(502, "Upstream media is unavailable.");
  const service = evoke ? env.EVOKE_SERVICE : null;
  const fetchMedia = env.MEDIA_FETCH ?? (service ? (url, init) => service.fetch(url, init) : fetch);
  for (let hop = 0; hop <= 5; hop++) {
    let response;
    try {
      // Check each destination before making a request with upstream credentials.
      response = await fetchMedia(upstream.href, { headers, redirect: "manual" });
      if (MEDIA_REDIRECTS.has(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get("Location");
        if (!location) throw unavailable;
        upstream = new URL(location, upstream);
        if (upstream.protocol !== "https:" || upstream.origin !== origin || upstream.username || upstream.password) throw unavailable;
        continue;
      }
    } catch {
      throw unavailable;
    }

    if (!response.ok || !/^(image|video)\//i.test(response.headers.get("Content-Type") ?? "")) {
      await response.body?.cancel().catch(() => {});
      throw unavailable;
    }
    const mediaHeaders = new Headers({ "Cache-Control": "private, max-age=300" });
    for (const name of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"]) {
      const value = response.headers.get(name);
      if (value !== null) mediaHeaders.set(name, value);
    }
    return new Response(response.body, { status: response.status, headers: mediaHeaders });
  }
  throw unavailable;
}

async function api(request, env, url, judge) {
  const db = env.DB;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;
  const parts = path.split("/").slice(2).map((p) => decodeURIComponent(p));
  // parts: ["lists", list, "lenses", lens, action...]

  const initiativeWrite = method === "POST" && (path === "/api/lists" || path === "/api/decks"
    || (parts[0] === "lists" && parts.length === 3 && ["items", "archive"].includes(parts[2])));
  const accessService = env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD && judge.startsWith("service:");
  if (method !== "GET" && method !== "HEAD" && !(initiativeWrite && accessService)) assertSameOrigin(request, url);

  if (path === "/api/media" && method === "GET") return proxyMedia(request, env, url.searchParams.get("url"));

  if (path === "/api/session" && method === "GET") {
    return json({ judge, environment: env.ENVIRONMENT ?? "local", release: env.RELEASE ?? "dev",
      frontier_seat: frontierSeat(env, judge), frontier_preview: frontierPreview(env), taste_tags: TASTE_TAGS });
  }
  if (path === "/api/science" && method === "GET") return json(await science(db));
  if (path === "/api/decks" && method === "GET") return json({ decks: await listDecks(db, judge, env) });
  if (path === "/api/decks" && method === "POST") {
    const { ctx, lens, created } = await createOrGetInitiativeList(db, await readJson(request));
    const deck = await rankingDeck(db, ctx, lens, judge);
    return json(deck, created ? 201 : 200);
  }
  if (parts[0] === "decks" && parts[1]) {
    const isNext = method === "GET" && parts.length > 2 && parts.at(-1) === "next";
    const [listId, lensId, extra] = parts.slice(1, isNext ? -1 : undefined).join("/").split("/");
    if (extra !== undefined || !["GET", "PATCH"].includes(method)) throw new HttpError(404, "Not found.");
    if (!isNext && method === "GET" && listId === "duel" && lensId) return json(await getDuel(db, lensId, judge, env));
    let ctx = await getList(db, listId);
    if (ctx.list.archived_at) throw new HttpError(409, "This list has been archived.");
    const activeLenses = ctx.lenses.filter((lens) => !lens.archived);
    const lens = lensId ? activeLenses.find((lens) => lens.id === lensId) : defaultDeckLens(activeLenses);
    if (!lens) throw new HttpError(404, "Deck not found.");
    if (isNext) return json(await readNextPair(db, ctx, lens, judge, url));
    if (method === "PATCH") {
      await updateDeckCadence(db, listId, await readJson(request));
      ctx = await getList(db, listId);
    }
    return json(await rankingDeck(db, ctx, lens, judge));
  }
  if (path === "/api/flows" && method === "GET") return json(await voteFlows(db, env, judge));
  if (path === "/api/export/taste.json" && method === "GET") {
    const { taste } = await voteFlows(db, env, judge);
    return download(JSON.stringify(taste, null, 2), "verdict.taste.json", "application/json");
  }
  if (path === "/api/duels" && method === "GET") return json({ duels: await listDuels(db, judge, env) });
  if (path === "/api/duels" && method === "POST") return json(await createDuel(db, await readJson(request), judge), 201);
  if (parts[0] === "duels" && parts[1]) {
    const [, id, action] = parts;
    if (parts.length === 2 && method === "GET") return json(await getDuel(db, id, judge, env));
    if (parts.length === 3 && method === "POST") {
      if (action === "archive") return json(await archiveDuel(db, id, judge, env));
      if (action === "media") return json(await updateDuelMedia(db, id, await readJson(request), judge, env));
      if (action === "vote") return json(await voteOnDuel(db, id, await readJson(request), judge, env), 201);
      if (action === "settle") {
        await readJson(request);
        return json(await settleDuel(db, id, judge, env));
      }
    }
  }
  if (path === "/api/seed" && method === "POST") {
    await readJson(request);
    return json({ seeded: true, lists: await seed(db) });
  }
  if (path === "/api/lists" && method === "GET") return json({ lists: await listLists(db) });
  if (path === "/api/lists" && method === "POST") {
    const { list, lens, created } = await createOrGetInitiativeList(db, await readJson(request));
    return json({ list, lens, href: `/app/judge/${list.id}/default`, rank_href: `/app/rank/${list.id}/default` }, created ? 201 : 200);
  }
  if (path === "/api/lists/import" && method === "POST") {
    const body = await readJson(request);
    const parsed = parseSource(body.text, { format: body.format ?? "auto", section: body.section || null });
    if (body.preview) {
      return json({ format: parsed.format, title: parsed.title, sections: parsed.sections, items: parsed.items.map((it, index) => ({ index, ...it })) });
    }
    const chosen = Array.isArray(body.select) ? parsed.items.filter((_, i) => body.select.includes(i)) : parsed.items;
    const result = await importItems(db, {
      listId: body.list ? String(body.list) : null,
      title: body.title ?? parsed.title,
      description: body.description ?? "",
      source: body.source ?? "import",
      items: chosen,
      lens: body.lens,
    });
    const ctx = await getList(db, result.listId);
    return json({ ...result, list: ctx.list, lenses: ctx.lenses.map(lensSummary) }, 201);
  }

  if (parts[0] !== "lists" || !parts[1]) throw new HttpError(404, "Not found.");
  if (parts.length === 3 && method === "POST") {
    if (parts[2] === "items") return json(await addInitiativeCandidates(db, parts[1], await readJson(request), {
      skipPlayabilityGate: env.ENVIRONMENT === "test" && env.SKIP_PLAYABILITY_GATE === true,
    }), 201);
    if (parts[2] === "archive") return json(await archiveList(db, parts[1]));
  }
  const ctx = await getList(db, parts[1]);
  const deck = deckOf(ctx);
  const { blind } = deck;

  if (parts.length === 2 && method === "GET") {
    return json({ list: ctx.list, lenses: ctx.lenses.map(lensSummary), ...visualReadiness(ctx), items: ctx.items.map((it) => ({ ...cardOf(it, deck), ...(blind ? {} : { meta: it.meta }), retired: it.retired })) });
  }
  if (parts.length === 3 && parts[2] === "votes.jsonl" && method === "GET") {
    const records = await getRecords(db, ctx.list.id);
    return download(votesJsonl(records, { list: ctx.list.id }), `${fileSafe(ctx.list.id)}.votes.jsonl`, "application/x-ndjson");
  }
  if (parts.length === 5 && parts[2] === "items" && parts[4] === "promotion" && method === "POST") {
    const itemId = parts[3];
    if (!ctx.items.some((item) => item.id === itemId)) throw new HttpError(404, "Item not found in this list.");
    const status = (await readJson(request))?.status;
    if (![null, "evolve", "ship_ready", "hold"].includes(status)) {
      throw new HttpError(400, "status must be evolve, ship_ready, hold, or null.");
    }
    if (status === null) {
      await db.prepare("DELETE FROM item_promotions WHERE list_id = ? AND item_id = ?").bind(ctx.list.id, itemId).run();
    } else {
      await db.prepare(`INSERT INTO item_promotions (list_id, item_id, status, updated_at, updated_by)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (list_id, item_id) DO UPDATE SET
          status = excluded.status, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
        .bind(ctx.list.id, itemId, status, new Date().toISOString(), judge).run();
    }
    return json({ ok: true, list_id: ctx.list.id, item_id: itemId, status });
  }
  if (parts[2] !== "lenses" || !parts[3]) throw new HttpError(404, "Not found.");
  const lens = findLens(ctx, parts[3]);
  const action = parts.slice(4).join("/");

  if (ctx.list.archived_at && ["pair", "next", "votes", "undo"].includes(action)) throw new HttpError(409, "This list has been archived.");

  if (["pair", "next"].includes(action) && method === "GET") {
    return json(await readNextPair(db, ctx, lens, judge, url));
  }

  if (action === "votes" && method === "POST") {
    const body = await readJson(request);
    if (visualReadiness(ctx).ready_to_judge === false) throw new HttpError(409, "Add at least five distinct candidates to start judging.");
    const active = new Set(lensItems(ctx, lens).map((i) => i.id));
    const { left, right } = body;
    const outcome = body.outcome === "both_weak" ? "tie" : body.outcome;
    const conviction = body.outcome === "both_weak" ? body.conviction ?? "both_weak" : body.conviction;
    if (typeof left !== "string" || typeof right !== "string" || left === right) throw new HttpError(400, "A judgment needs two different items, left and right.");
    if (!active.has(left) || !active.has(right)) throw new HttpError(400, "Both items must be active in this lens.");
    if (!["left", "right", "tie"].includes(outcome)) throw new HttpError(400, "outcome must be left, right or tie.");
    if (!validConviction(conviction, outcome === "tie") || (body.outcome === "both_weak" && conviction !== "both_weak")) {
      throw new HttpError(400, "Conviction must match the outcome.");
    }
    let note = typeof body.note === "string" ? body.note.replace(/\s+/g, " ").trim() : "";
    if (note.length > NOTE_MAX) throw new HttpError(400, `A note holds at most ${NOTE_MAX} characters.`);
    const ms = Number.isFinite(body.ms) && body.ms >= 0 ? Math.min(Math.round(body.ms), 3_600_000) : null;
    const vote = await appendVote(db, { listId: ctx.list.id, lensId: lens.id, judge, left, right, outcome, conviction, note: note || null, ...validateTaste(body), ms });
    const records = await getRecords(db, ctx.list.id, lens.id);
    return json({ vote, next: nextPairView(ctx, lens, records, judge) }, 201);
  }

  if (action === "undo" && method === "POST") {
    await readJson(request);
    const undone = await appendRetraction(db, { listId: ctx.list.id, lensId: lens.id, judge });
    if (!undone) return json({ retracted: null, message: "Nothing to undo in this lens." });
    const records = await getRecords(db, ctx.list.id, lens.id);
    const view = nextPairView(ctx, lens, records, judge);
    const byId = new Map(ctx.items.map((i) => [i.id, i]));
    const { retracted, retraction } = undone;
    return json({
      retraction,
      retracted,
      restored: { left: cardOf(byId.get(retracted.left), deck), right: cardOf(byId.get(retracted.right), deck), note: retracted.note ?? "" },
      progress: view.progress,
    });
  }

  if (["leaderboard", "rank"].includes(action) && method === "GET") {
    const records = await getRecords(db, ctx.list.id, lens.id);
    const votes = liveVotes(records);
    const mine = votes.filter((v) => v.judge === judge);
    const revealLineage = canRevealLineage(ctx.list, mine, judge);
    const forJudge = judgeParam(url, judge);
    const items = lensItems(ctx, lens);
    const board = leaderboard(records, { items, lens: lens.id, judge: forJudge });
    const byId = new Map(items.map((item) => [item.id, item]));
    if (revealLineage) board.rows = board.rows.map((row) => ({ ...row, ...lineageOf(byId.get(row.id)) }));
    if (revealLineage && board.rows.some(usesLineage)) board.generation_breakdown = generationBreakdown(board.rows);
    if (action === "rank") {
      const { results } = await db.prepare("SELECT item_id, status FROM item_promotions WHERE list_id = ?").bind(ctx.list.id).all();
      const promotions = new Map(results.map(({ item_id, status }) => [item_id, status]));
      const survivorVotes = new Map();
      for (const vote of mine) {
        if (vote.conviction === "both_weak") continue;
        if (vote.outcome !== "right") survivorVotes.set(vote.left, vote);
        if (vote.outcome !== "left") survivorVotes.set(vote.right, vote);
      }
      board.rows = board.rows.map((row) => {
        const item = byId.get(row.id);
        // Rank shows the full dossier. Until this judge has voted on a blind deck, a preview link that names its builder stays withheld.
        const card = cardOf(item, deck, { blind: false, safeLinks: !revealLineage });
        // Every address kept in provenance, at any depth, is held to the same scan as the preview link itself.
        const provenance = revealLineage ? item.meta?.provenance
          : scrubBlindProvenance(withoutLineage(item.meta?.provenance), deck, item.id) ?? null;
        // A provenance copy of the preview link is never shown while the preview itself is withheld.
        if (!revealLineage && provenance && typeof provenance === "object" && !Array.isArray(provenance)
          && "preview_url" in provenance && !card.media?.preview_url) delete provenance.preview_url;
        // A withheld address is left off the row rather than sent empty.
        const vote = survivorVotes.get(row.id);
        const riff = vote && cardOf(item, deck).media?.preview_url;
        return { ...row, ...(riff && card.candidate_kind === "live_code" && isLivePageUrl(riff)
          ? { riff: { url: riff, note: vote.taste_note ?? vote.note ?? "" } } : {}), codename: card.codename, candidate_kind: card.candidate_kind,
          promotion_status: promotions.get(row.id) ?? null, matches: row.games, media: card.media ?? {},
          ...(provenance ? { provenance } : {}), ...(revealLineage || card.url ? { url: card.url } : {}) };
      });
    }
    const judges = [...new Set(votes.map((v) => v.judge))].sort();
    const activeVotes = mine.filter((v) => byId.has(v.left) && byId.has(v.right));
    const history = ctx.list.cadence === "forever" ? activeVotes : finitePairHistory(records, judge, lens.id, byId);
    return json({ list: ctx.list, lens: lensSummary(lens), judges,
      progress: deckProgress(ctx.list.cadence, [...byId.keys()], activeVotes, history), ...board });
  }

  if (action === "export/eval-trial.jsonl" && method === "GET") {
    const records = await getRecords(db, ctx.list.id, lens.id);
    const commit = (await itemsDigest(ctx.items)).slice(0, 12);
    const revealLineage = canRevealLineage(ctx.list, liveVotes(records), judge);
    const candidates = revealLineage ? new Map(ctx.items.map((item) => [item.id, lineageOf(item)])) : null;
    const rows = evalTrialRows(records, { list: ctx.list.id, lens: lens.id, judge: judgeParam(url, judge), commit, repo: env.EXPORT_REPO || "verdict", candidates });
    return download(jsonl(rows), `${fileSafe(ctx.list.id)}.${fileSafe(lens.id)}.eval-trial.jsonl`, "application/x-ndjson");
  }

  if (action === "export/elo.json" && method === "GET") {
    const records = await getRecords(db, ctx.list.id, lens.id);
    const deck = eloDeck(records, {
      list: ctx.list.id,
      lens: lens.id,
      title: `${ctx.list.title} · ${lens.title}`,
      k: lens.k,
      items: ctx.items,
      activeIds: new Set(lensItems(ctx, lens).map((i) => i.id)),
      judge: judgeParam(url, judge),
      revealLineage: canRevealLineage(ctx.list, liveVotes(records), judge),
      now: new Date().toISOString(),
    });
    return download(JSON.stringify(deck, null, 2) + "\n", `${fileSafe(ctx.list.id)}.${fileSafe(lens.id)}.elo.json`, "application/json");
  }

  throw new HttpError(404, "Not found.");
}

async function healthz(env) {
  let d1 = "ok";
  try {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM lists").first();
    if (!row || typeof row.n !== "number") d1 = "error";
  } catch { d1 = "error"; }
  const body = { status: d1 === "ok" ? "ok" : "degraded", service: "verdict", environment: env.ENVIRONMENT ?? "local", release: env.RELEASE ?? "dev", d1 };
  return json(body, d1 === "ok" ? 200 : 503);
}

// Only these file families contain public UI code or published media. The app shell, brand kits and other media stay gated.
const PUBLIC_ASSET = /^\/(?:app\.(?:css|js)|app-[a-z0-9-]+\.js|duels\.js|landing\.(?:html|css|js)|landing-theme\.js|landing-components\.(?:js|css)|llms\.txt|index\.md|favicon\.svg|(?:brand|fonts|media\/landing)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+)$/;
// The cockpit: /app (Deck Queue), /app/judge|rank/<list>/<lens>, /app/duels[/<id>], /app/analyze, /app/new, plus the
// v0.x paths (/judge, /leaderboard, /lists, /app/science, /app/lists) that the client canonicalises.
const WORKSPACE = /^\/(?:app(?:\/(?:duels|science|lists|analyze|decks|new|judge|rank)|\/(?:judge|rank|duels)(?:\/[^/]+){1,2})?|lists|(?:judge|leaderboard)(?:\/[^/]+){0,2})\/?$/;

async function asset(request, env, url, isPublic, https) {
  let path = url.pathname;
  if (path === "/") path = "/landing.html";
  else if (WORKSPACE.test(path)) path = "/index.html";
  const target = path === url.pathname ? request : new Request(new URL(path, url), request);
  const res = await env.ASSETS.fetch(target);
  if (res.status === 404) return withHeaders(json({ error: "Not found." }, 404), {}, { https });
  const cache = !isPublic ? "private, no-store" : path.startsWith("/fonts/") ? "public, max-age=31536000, immutable" : "no-cache";
  const extra = { "Cache-Control": cache };
  if (path === "/index.html") extra["Content-Security-Policy"] = WORKSPACE_CSP;
  if (path === "/index.md") extra["Content-Type"] = "text/markdown; charset=utf-8";
  return withHeaders(res, extra, { https });
}

export async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const https = url.protocol === "https:";
  try {
    const read = request.method === "GET" || request.method === "HEAD";
    if (read && ["/healthz", "/api/health"].includes(url.pathname)) return withHeaders(await healthz(env), {}, { https });
    if (read && url.pathname === "/api/public/showcase") return withHeaders(json(await showcase(env.DB)), {}, { https });
    if (request.method === "POST" && url.pathname === "/api/client-error") {
      assertSameOrigin(request, url);
      if (request.headers.get("Origin") !== url.origin) throw new HttpError(403, "Same-origin telemetry is required.");
      return withHeaders(await clientError(request, env, ctx), {}, { https });
    }
    const isPublic = read && (url.pathname === "/" || PUBLIC_ASSET.test(url.pathname));
    const judge = isPublic ? null : await judgeFor(request, env);
    if (!isPublic && !judge) return withHeaders(json({ error: "Sign in through Cloudflare Access to use Verdict." }, 401), {}, { https });
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return withHeaders(await api(request, env, url, judge), {}, { https });
    }
    if (!read) return withHeaders(json({ error: "Method not allowed." }, 405, { Allow: "GET, HEAD" }), {}, { https });
    return await asset(request, env, url, isPublic, https);
  } catch (err) {
    const status = err instanceof HttpError || err instanceof StoreError ? err.status : err instanceof LineageError ? 422 : err instanceof ImportError ? 400 : 500;
    if (status === 500) reportWorkerError(err, env, ctx);
    const message = status === 500 ? "Something went wrong on the server. Nothing was lost; try again." : err.message;
    const body = err instanceof VisualProofError ? { error: message, offenders: err.offenders } : { error: message, ...(err instanceof StoreError ? err.details : {}) };
    return withHeaders(json(body, status), {}, { https });
  }
}
