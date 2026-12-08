// node --test src/*.test.mjs — the HTTP API end to end through the Worker's own handler, on node:sqlite D1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ACCESS_HEADER, CSP, WORKSPACE_CSP, handle } from "./app.mjs";
import { D1Database, applyMigrations } from "./d1-sqlite.mjs";
import { assetsFromDir, createEnv } from "./dev-server.mjs";
import { SHARPENED_LENS_QUESTIONS } from "./seed.mjs";

const repo = resolve(fileURLToPath(import.meta.url), "..", "..");
const ORIGIN = "http://verdict.test";

function client(vars = {}, ctx) {
  const env = createEnv({ dbPath: ":memory:", vars });
  const call = async (method, path, { body, headers = {}, judge } = {}) => {
    const h = { ...headers };
    if (body !== undefined) h["Content-Type"] ??= "application/json";
    if (judge) h[ACCESS_HEADER] = judge;
    const res = await handle(new Request(ORIGIN + path, { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }), env, ctx);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, text, json };
  };
  return {
    env,
    get: (path, opts) => call("GET", path, opts),
    post: (path, body = {}, opts = {}) => call("POST", path, { ...opts, body }),
    sql: (q, ...params) => env.DB.sqlite.prepare(q).all(...params),
  };
}

const LENS = "/api/lists/companies/lenses/aesthetic";
const mediaPath = (url) => `/api/media?url=${encodeURIComponent(url)}`;
const ARTIFACT_MEDIA = "https://artifacts.mistystep.io/a/test/media/hero.png";

test("the media proxy requires Access and rejects URLs outside the media allowlist", async () => {
  const unexpectedFetch = () => assert.fail("Invalid or unauthenticated requests must not fetch upstream");
  const protectedClient = client({ REQUIRE_ACCESS: "true", MEDIA_FETCH: unexpectedFetch });
  assert.equal((await protectedClient.get(mediaPath(ARTIFACT_MEDIA), { judge: "forged@example.test" })).status, 401);

  const c = client({ MEDIA_FETCH: unexpectedFetch });
  assert.equal((await c.get("/api/media")).status, 400);
  for (const url of [
    "https://evil.example/x.png",
    "http://artifacts.mistystep.io/a/test/media/hero.png",
    "https://artifacts.mistystep.io/v/test/media/hero.png",
    "https://artifacts.mistystep.io/a/test/%2e%2e/test/media/hero.png",
    "https://name:password@artifacts.mistystep.io/a/test/media/hero.png",
    "https://evoke.mistystep.io/v1/other/hero.png",
  ]) {
    assert.equal((await c.get(mediaPath(url))).status, 400, url);
  }
});

test("the media proxy follows same-origin redirects and streams ranged images with Access credentials", async () => {
  const redirected = "https://artifacts.mistystep.io/v/test/media/hero.png";
  const requests = [];
  const c = client({
    CF_ACCESS_CLIENT_ID: "test-id", CF_ACCESS_CLIENT_SECRET: "test-secret", EVOKE_API_TOKEN: "evoke-token",
    MEDIA_FETCH: async (url, options) => {
      requests.push(url);
      assert.equal(options.redirect, "manual");
      assert.deepEqual(Object.fromEntries(options.headers), {
        "cf-access-client-id": "test-id", "cf-access-client-secret": "test-secret", range: "bytes=0-2",
      });
      if (url === ARTIFACT_MEDIA) return new Response(null, { status: 302, headers: { Location: new URL(redirected).pathname } });
      const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("PNG")); controller.close(); } });
      return new Response(body, { status: 206, headers: {
        "Content-Type": "image/png", "Content-Length": "3", "Content-Range": "bytes 0-2/12", "Accept-Ranges": "bytes",
      } });
    },
  });
  const res = await c.get(mediaPath(ARTIFACT_MEDIA), { headers: { Range: "bytes=0-2", Cookie: "access=browser-cookie" } });
  assert.deepEqual(requests, [ARTIFACT_MEDIA, redirected]);
  assert.equal(res.status, 206);
  assert.equal(res.text, "PNG");
  for (const [name, value] of Object.entries({
    "Content-Type": "image/png", "Content-Length": "3", "Content-Range": "bytes 0-2/12", "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff",
  })) assert.equal(res.headers.get(name), value, name);
});

test("the media proxy dispatches Evoke requests to its bound Worker with bearer auth", async () => {
  const evokedClip = "https://evoke.mistystep.io/v1/blobs/test.mp4";
  const requests = [];
  const c = client({
    EVOKE_API_TOKEN: "evoke-token",
    EVOKE_SERVICE: {
      async fetch(url, { headers, redirect }) {
        requests.push(url);
        assert.equal(redirect, "manual");
        assert.equal(headers.get("Authorization"), "Bearer evoke-token");
        return new Response("clip", { headers: { "Content-Type": "video/mp4" } });
      },
    },
  });

  const video = await c.get(mediaPath(evokedClip));
  assert.equal(video.status, 200);
  assert.equal(video.text, "clip");
  assert.deepEqual(requests, [evokedClip]);
});

test("the media proxy scopes bearer auth to Evoke and rejects login responses", async () => {
  const evoke = "https://evoke.mistystep.io/v1/blobs/test.mp4";
  const requests = [];
  const c = client({
    CF_ACCESS_CLIENT_ID: "test-id", CF_ACCESS_CLIENT_SECRET: "test-secret", EVOKE_API_TOKEN: "evoke-token",
    MEDIA_FETCH: async (url, { headers }) => {
      requests.push(url);
      if (url === evoke) {
        assert.deepEqual(Object.fromEntries(headers), { authorization: "Bearer evoke-token" });
        return new Response("clip", { headers: { "Content-Type": "video/mp4" } });
      }
      if (url === ARTIFACT_MEDIA) return new Response("<html>Sign in</html>", { headers: { "Content-Type": "text/html" } });
      return new Response(null, { status: 302, headers: { Location: "https://team.cloudflareaccess.com/login" } });
    },
  });
  const video = await c.get(mediaPath(evoke));
  assert.equal(video.status, 200);
  assert.equal(video.text, "clip");
  assert.equal((await c.get(mediaPath(ARTIFACT_MEDIA))).status, 502);
  const redirect = ARTIFACT_MEDIA + "?redirect=yes";
  assert.equal((await c.get(mediaPath(redirect))).status, 502);
  assert.deepEqual(requests, [evoke, ARTIFACT_MEDIA, redirect]);
});

test("both health endpoints report service, environment, release and D1, unauthenticated", async () => {
  const c = client({ ENVIRONMENT: "production", RELEASE: "abc1234", REQUIRE_ACCESS: "true" });
  for (const path of ["/healthz", "/api/health"]) {
    const res = await c.get(path);
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { status: "ok", service: "verdict", environment: "production", release: "abc1234", d1: "ok" });
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  }
});

test("app shell styles, fonts and the recursive module graph load without an Access JWT", async () => {
  const c = client({ REQUIRE_ACCESS: "true" });
  const shell = readFileSync(join(repo, "public/index.html"), "utf8");
  const seen = new Set();
  async function checkAsset(reference, parent) {
    const url = new URL(reference, ORIGIN + parent);
    if (url.origin !== ORIGIN || seen.has(url.pathname)) return;
    const path = url.pathname;
    seen.add(path);
    const res = await c.get(path);
    assert.equal(res.status, 200, `${parent} → ${path}`);
    const imports = path.endsWith(".js")
      ? /\b(?:import\s*(?:[^;'"`]+?\s+from\s*)?|export\s+(?:\*[^;'"`]*?|\{[^}]*\})\s+from\s*|import\s*\(\s*)["']((?:\.{1,2}\/|\/)[^"']+)["']/g
      : path.endsWith(".css") ? /(?:url\(\s*["']?([^\s"')]+)|@import\s+["']([^"']+)["'])/g : null;
    if (imports) for (const match of res.text.matchAll(imports)) await checkAsset(match[1] ?? match[2], path);
  }
  for (const match of shell.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) {
    await checkAsset(match[1], "/app");
  }
  assert.equal(seen.size, 17);
  assert.ok(seen.has("/app.js"), "the shell loads the app entry module");
  for (const path of ["/app", "/app/", "/app/analyze", "/index.html", "/api", "/api/session", "/api/decks",
    "/api/client-error", "/api/export/taste.json", "/api/lists/companies/votes.jsonl", "/brand-kits/warp/kit.json", "/media/references/",
    "/brand/%2e%2e%2fbrand-kits/warp/kit.json", "/api/duels", "/api/duels/demo-retry-copy", "/app/judge/duels/demo-retry-copy"]) {
    assert.equal((await c.get(path)).status, 401, path);
  }
  assert.equal((await c.post(`${LENS}/votes`)).status, 401);
  assert.equal((await c.post("/api/public/showcase")).status, 401);
  assert.equal((await c.post("/api/duels/demo-retry-copy/archive")).status, 401);
  assert.equal((await c.post("/api/duels/demo-retry-copy/media")).status, 401);
});

test("Sentry receives only structured errors and browser ingress validates and rate limits", async (t) => {
  const reports = [];
  const jobs = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(String(url), "https://ingest.example.test/api/42/envelope/");
    assert.match(options.headers["X-Sentry-Auth"], /sentry_key=testkey$/);
    reports.push(options.body.split("\n").map(JSON.parse));
    return new Response(null, { status: 200 });
  });
  const log = t.mock.method(console, "error", () => {});
  const c = client({ REQUIRE_ACCESS: "true", SENTRY_DSN: "https://testkey@ingest.example.test/42",
    CLIENT_ERROR_LIMITER: { limit: async ({ key }) => ({ success: key === "verdict-browser-error" && reports.length < 2 }) },
  }, { waitUntil: (job) => jobs.push(job) });
  const privateData = "private@example.test cookie=secret-token";
  const opts = { headers: { Origin: ORIGIN, Cookie: privateData, Authorization: privateData } };
  const post = (body, options = opts) => c.post(`/api/client-error?token=${encodeURIComponent(privateData)}`, body, options);
  assert.equal((await post({ kind: "error" }, { headers: { Origin: "https://other.example.test" } })).status, 403);
  assert.equal((await post({ kind: "error" }, { headers: { ...opts.headers, "Content-Type": "text/plain" } })).status, 415);
  for (const payload of [{ kind: "unknown" }, { kind: "error", message: privateData }, { kind: "error", filename: privateData, line: 1, column: 1 }, " ".repeat(256) + "{}", "invalid json"]) {
    assert.equal((await post(payload)).status, 400);
  }
  assert.equal((await post({ kind: "error", filename: "app-kit.js", line: 54, column: 3 })).status, 204);
  c.env.ASSETS = { fetch() { throw new TypeError(privateData); } };
  assert.equal((await c.get(`/app.js?token=${encodeURIComponent(privateData)}`, opts)).status, 500);
  assert.equal((await post({ kind: "unhandledrejection" })).status, 429);
  assert.equal(jobs.length, 2);
  await Promise.all(jobs);
  assert.deepEqual(reports.map(([, item, event]) => [item.type, event.tags.runtime]), [["event", "browser"], ["event", "worker"]]);
  assert.equal(reports[0][2].exception.values[0].stacktrace.frames[0].filename, "app-kit.js");
  assert.doesNotMatch(JSON.stringify(reports), /private@example|secret-token|testkey|"request"|"user"/);
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0].arguments), /private@example|secret-token/);
});

test("every response carries the strict CSP and security headers", async () => {
  const c = client();
  for (const path of ["/healthz", "/api/lists", "/", "/judge/companies/aesthetic", "/app.css", "/fonts/ibm-plex-sans-latin-400-normal.woff2", "/nope.png"]) {
    const res = await c.get(path);
    assert.equal(res.headers.get("Content-Security-Policy"), path.startsWith("/judge/") ? WORKSPACE_CSP : CSP, path);
    assert.match(CSP, /^default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; media-src 'self'; font-src 'self'; frame-ancestors 'none'/);
    assert.match(WORKSPACE_CSP, /^default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data: https:; media-src 'self' https:; font-src 'self'; frame-ancestors 'none'/);
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff", path);
    assert.equal(res.headers.get("Referrer-Policy"), "no-referrer", path);
  }
});

test("the judge is the Cloudflare Access identity, else local-judge; production requires Access", async () => {
  const local = client();
  assert.equal((await local.get("/api/session")).json.judge, "local-judge");
  assert.equal((await local.get("/api/session", { judge: "Owner@Example.com" })).json.judge, "owner@example.com");
  const prod = client({ REQUIRE_ACCESS: "true" });
  const denied = await prod.get("/api/lists");
  assert.equal(denied.status, 401);
  assert.match(denied.json.error, /Cloudflare Access/);
  assert.equal((await prod.get("/api/lists", { judge: "owner@example.com" })).status, 401);
  assert.equal((await prod.get("/healthz")).status, 200);
});

test("migrations seed the reference lists and the Misty Step arena, and seeding again is idempotent", async () => {
  const c = client();
  const { lists } = (await c.get("/api/lists")).json;
  assert.deepEqual(lists.map((l) => [l.id, l.itemCount, l.lenses.map((x) => x.id)]), [
    ["companies", 11, ["aesthetic", "product", "work"]],
    ["names", 32, ["product-name", "systems-tool", "memorable"]],
    ["references", 20, ["editorial", "density", "warmth"]],
    ["mistystep-persuasion-2026-12-04", 8, ["persuasion", "craft"]],
  ]);
  const companies = (await c.get("/api/lists/companies")).json.items.map((i) => i.title);
  for (const name of ["Flexport", "Peregrine", "Palantir", "Anthropic", "OpenAI", "Google DeepMind", "Warp", "Factory", "Chai Discovery", "Superlogical", "Slopcannon"]) assert.ok(companies.includes(name), name);
  assert.equal((await c.get("/api/lists/companies/lenses/work/pair")).json.lens.question, "Which company's way of working — org craft, engineering velocity, team size, and operating culture — do you admire more?");
  const again = await c.post("/api/seed");
  assert.equal(again.status, 200);
  assert.deepEqual(again.json.lists.map((l) => l.itemCount), [11, 32, 20, 8]);
  const check = spawnSync(process.execPath, [join(repo, "scripts", "seed.mjs"), "check"], { encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr);
  assert.equal(readFileSync(join(repo, "seed", "seed.sql"), "utf8"), readFileSync(join(repo, "migrations", "0002_seed.sql"), "utf8"));
});

test("v0.3: all lists expose sharpened distinct ranking questions, fallback works, and 0005 migration is idempotent", async () => {
  const c = client();
  assert.ok(c.sql("SELECT name FROM d1_migrations").some((r) => r.name === "0005_lens_questions.sql"));
  const { lists } = (await c.get("/api/lists")).json;
  assert.equal(lists.length, 4);
  const seenQuestions = new Set();
  for (const list of lists) {
    assert.ok(list.lenses.length >= 2, `${list.id} has lenses`);
    for (const lens of list.lenses) {
      assert.ok(typeof lens.question === "string" && lens.question.trim().length > 20, `${list.id}/${lens.id} has sharp question`);
      assert.ok(!seenQuestions.has(lens.question), `question is unique: ${lens.question}`);
      seenQuestions.add(lens.question);
    }
  }
  const companies = lists.find((l) => l.id === "companies");
  const productQ = companies.lenses.find((l) => l.id === "product").question;
  const workQ = companies.lenses.find((l) => l.id === "work").question;
  assert.notEqual(productQ, workQ);
  assert.match(productQ, /product & business model/i);
  assert.match(workQ, /way of working/i);

  // Fallback resolves sharpened questions even if a database still carries legacy 0002 wording.
  const { resolveLensQuestion, LEGACY_0002_QUESTIONS } = await import("./seed.mjs");
  assert.equal(resolveLensQuestion("companies", "product", LEGACY_0002_QUESTIONS["companies/product"]), productQ);
  assert.equal(resolveLensQuestion("companies", "work", ""), workQ);
  assert.equal(resolveLensQuestion("companies", "work", "Custom judge prompt?"), "Custom judge prompt?");

  // Re-running 0005_lens_questions.sql is idempotent and leaves votes untouched.
  const { pair } = (await c.get(`${LENS}/pair`)).json;
  await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left" });
  const beforeVotes = c.sql("SELECT * FROM votes");
  const beforeLenses = c.sql("SELECT list_id, id, question FROM lenses ORDER BY list_id, id");
  c.env.DB.sqlite.exec(readFileSync(join(repo, "migrations", "0005_lens_questions.sql"), "utf8"));
  assert.deepEqual(c.sql("SELECT list_id, id, question FROM lenses ORDER BY list_id, id"), beforeLenses);
  assert.deepEqual(c.sql("SELECT * FROM votes"), beforeVotes);
});

test("v2: the cockpit shell exposes the three verbs, the flat Deck strip, the immersive stage, the vote pill and the theme cycle", async () => {
  const c = client();
  const html = (await c.get("/app")).text;
  for (const view of ["decks", "judge", "rank", "analyze"]) assert.match(html, new RegExp(`data-view="${view}"`));
  assert.match(html, /id="deck-strip"/);
  assert.match(html, /data-theme-cycle/);
  assert.doesNotMatch(html, /style=|<script>(?!<\/script>)|https?:\/\/(?!www\.w3)/, "no inline styles or scripts, nothing off-origin");
  const js = (await c.get("/app.js")).text;
  assert.match(js, /data-judge-stage/);
  assert.match(js, /is-immersive-judge/);
  assert.match(js, /judge-votes/);
  assert.match(js, /renderDeckStrip/);
  assert.match(js, /Clear A/);
  assert.match(js, /Clear B/);
  assert.doesNotMatch(js, /\bl: "right"|L: "right"/, "no letter collision: l never means right");
  assert.doesNotMatch(js, /startViewTransition/);
  for (const path of ["/app.js", "/app-kit.js", "/app-rank.js", "/app-analyze.js", "/duels.js"]) {
    const src = (await c.get(path)).text;
    assert.doesNotMatch(src, /\.innerHTML\s*=/, `${path}: no innerHTML assignment`);
    assert.doesNotMatch(src, /\.setAttribute\(\s*["']style["']/, `${path}: no inline style attributes`);
  }
  for (const path of ["/app/judge/companies/aesthetic", "/app/rank/names/product-name", "/app/analyze", "/app/duels", "/app/duels/demo-retry-copy", "/app/judge/duels/demo-retry-copy", "/app/rank/duels/demo-retry-copy", "/app/new"]) {
    assert.equal((await c.get(path)).status, 200, path);
  }
});

test("GET /api/decks places rankings before open Twincasts with one default question per list", async () => {
  const c = client();
  const before = c.sql("SELECT COUNT(*) AS n FROM votes")[0].n;
  const { decks } = (await c.get("/api/decks")).json;
  const ranking = decks.filter((d) => d.kind === "ranking");
  const duels = decks.filter((d) => d.kind === "duel");
  const { lists } = (await c.get("/api/lists")).json;
  assert.equal(duels.length, 2);
  assert.deepEqual(decks, [...ranking, ...duels]);
  assert.ok(duels.every((d) => d.status === "open" && d.tags.includes("Twincast") && d.href.startsWith("/app/judge/duels/")));
  assert.doesNotMatch(JSON.stringify(duels), /builder_|prompt":|manifest|blind_order|gpt|claude/);
  assert.deepEqual(ranking.map((d) => [d.list, d.lens, d.question]), lists.map((l) => [l.id, l.lenses[0].id, "Which is better?"]));
  const aesthetic = ranking.find((d) => d.id === "companies/aesthetic");
  assert.equal(aesthetic.entries, 11);
  assert.equal(aesthetic.pairs, 55);
  assert.equal(aesthetic.unjudged, 55);
  assert.equal(aesthetic.href, "/app/judge/companies/aesthetic");
  assert.ok(aesthetic.covers.length > 0 && aesthetic.covers.every((src) => src.startsWith("/brand-kits/")));
  assert.ok(aesthetic.tags.includes("Visual"));
  assert.ok(!/\b(rating|elo)\b/i.test(JSON.stringify(decks)), "decks never leak ratings");

  const firstDuel = duels[0];
  assert.equal((await c.post(`/api/duels/${firstDuel.duel}/vote`, { winner_slot: "A", conviction: "edge" })).status, 201);
  const { pair } = (await c.get(`${LENS}/pair`)).json;
  await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "tie" });
  const after = (await c.get("/api/decks")).json.decks;
  assert.equal(after.find((d) => d.kind === "duel").duel, duels[1].duel);
  assert.equal(after.at(-1).id, firstDuel.id, "an already-voted duel follows pending list rounds");
  assert.equal(after.at(-1).unjudged, 0);
  assert.equal(after.find((d) => d.id === "companies/aesthetic").unjudged, 54);
  assert.equal(after.find((d) => d.id === "companies/aesthetic").progress.round.judged, 1);
  assert.equal(c.sql("SELECT COUNT(*) AS n FROM votes")[0].n, before + 1);
});

test("list conviction persists across the log, round progress, Rank, undo and exports", async () => {
  const c = client();
  const arena = "/api/lists/mistystep-persuasion-2026-12-04/lenses/persuasion";
  const initial = (await c.get(`${arena}/pair`)).json;
  assert.deepEqual(initial.progress.round, { judged: 0, target: 12, complete: false, converged: false, label: "Ranking taking shape" });
  const { left, right } = initial.pair;
  const sides = { left: left.id, right: right.id };
  assert.equal((await c.post(`${arena}/votes`, { ...sides, outcome: "right", conviction: "both_weak" })).status, 400);
  assert.equal((await c.post(`${arena}/votes`, { ...sides, outcome: "tie", conviction: "edge" })).status, 400);
  for (let i = 1; i <= 12; i++) {
    const { json, status } = await c.post(`${arena}/votes`, { ...sides, outcome: i === 1 ? "tie" : "both_weak", conviction: "both_weak" });
    assert.equal(status, 201);
    assert.equal(json.vote.conviction, "both_weak");
    assert.equal(json.next.progress.round.judged, 1, "repeated historical judgments count once toward coverage");
    assert.equal(json.next.progress.round.complete, false);
    assert.equal(json.next.progress.round.converged, false);
  }
  const board = (await c.get(`${arena}/leaderboard`)).json;
  for (const row of board.rows.filter((r) => Object.values(sides).includes(r.id))) {
    assert.equal(row.bothWeak, 12);
    assert.equal(row.ties, 0);
    assert.ok(row.rating < 1500);
  }
  const log = await c.get("/api/lists/mistystep-persuasion-2026-12-04/votes.jsonl");
  assert.equal(JSON.parse(log.text.trim().split("\n")[0]).conviction, "both_weak");
  const flow = (await c.get("/api/flows")).json.votes[0];
  assert.equal(flow.winner, null);
  assert.equal(flow.conviction, "both_weak");
  const undo = (await c.post(`${arena}/undo`)).json;
  assert.equal(undo.retracted.conviction, "both_weak");
  assert.equal(undo.progress.round.complete, false);
});

test("archiving removes an open duel from both queues and keeps the original duel and vote history", async () => {
  const c = client();
  const id = "demo-retry-copy";
  const path = `/api/duels/${id}`;
  assert.equal((await c.post(`${path}/vote`, { winner_slot: "A" })).status, 201);
  const votes = () => c.sql("SELECT * FROM duel_votes WHERE duel_id = ?", id);
  const before = votes();
  assert.equal((await c.get("/api/decks")).json.decks.some((deck) => deck.duel === id), true);

  const archived = await c.post(`${path}/archive`);
  assert.equal(archived.status, 200);
  assert.match(archived.json.archived_at, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal((await c.post(`${path}/archive`)).json.archived_at, archived.json.archived_at);
  assert.equal((await c.get("/api/decks")).json.decks.some((deck) => deck.duel === id), false);
  assert.equal((await c.get("/api/duels")).json.duels.some((duel) => duel.id === id), false);
  const direct = (await c.get(path)).json;
  assert.equal(direct.archived_at, archived.json.archived_at);
  assert.equal(direct.can_settle, false);
  assert.equal(direct.my_vote, "A");
  assert.deepEqual(votes(), before);
  assert.equal((await c.post(`${path}/vote`, { winner_slot: "B" }, { judge: "reader" })).status, 409);
  assert.equal((await c.post(`${path}/settle`)).status, 409);
});

test("GET /api/flows traces deck votes (judge kind, side, winner) and only settled duels", async () => {
  const c = client();
  const { pair } = (await c.get(`${LENS}/pair`)).json;
  await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "right", note: "calmer" });
  const flows = (await c.get("/api/flows")).json;
  assert.deepEqual(flows.votes, [{ deck: "companies/aesthetic", deckTitle: "Admired companies · Aesthetic craft", judge: "human", outcome: "right", winner: pair.right.title, note: true }]);
  assert.ok(flows.duels.length > 0 && flows.duels.every((d) => ["human", "frontier"].includes(d.judge) && ["control", "treatment", "tie"].includes(d.outcome)));
  // Undo retracts it from the flow (append-only log, live view).
  await c.post(`${LENS}/undo`, {});
  assert.deepEqual((await c.get("/api/flows")).json.votes, []);
});

test("migration 0003 attaches a captured brand kit to every company, idempotently, without touching votes", async () => {
  const c = client();
  assert.ok(c.sql("SELECT name FROM d1_migrations").some((r) => r.name === "0003_company_brand_kits.sql"));
  const { pair } = (await c.get(`${LENS}/pair`)).json;
  await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left" });
  const before = c.sql("SELECT * FROM votes");

  const items = (await c.get("/api/lists/companies")).json.items;
  assert.equal(items.length, 11, "nine 0003 kits plus Superlogical and Slopcannon");
  for (const it of items) {
    const kit = it.meta.brand_kit;
    assert.ok(kit, `${it.id} has a brand kit`);
    for (const key of ["hero_desktop", "mid_desktop", "hero_mobile", "motion", "kit"]) {
      assert.match(kit[key], new RegExp(`^/brand-kits/${it.id}/[a-z-]+\\.(webp|mp4|json)$`), `${it.id}.${key}`);
      assert.ok(statSync(join(repo, "public", kit[key])).size > 0, `${it.id}.${key} exists`);
    }
    assert.ok(statSync(join(repo, "public", kit.motion)).size <= 1_000_000, `${it.id} motion.mp4 fits in 1 MB`);
    const roles = kit.colors.map((x) => x.role);
    for (const role of ["background", "ink-primary"]) assert.ok(roles.includes(role), `${it.id} ${role}`);
    for (const x of kit.colors) assert.match(x.hex, /^#[0-9a-f]{6}$/);
    for (const k of ["h1", "body"]) assert.ok(kit.typography[k]?.family && kit.typography[k].size_px > 0, `${it.id} ${k}`);
    if (it.meta.group) assert.equal(it.meta.group, "Frontier Labs", "other meta keys survive");
  }

  // Re-running 0003 followed by 0006 (and 0006 alone) converges to the same rows and leaves the vote log as it was.
  const meta = c.sql("SELECT id, meta FROM items WHERE list_id = 'companies' ORDER BY id");
  c.env.DB.sqlite.exec(readFileSync(join(repo, "migrations", "0006_anthropic_hero_capture.sql"), "utf8"));
  assert.deepEqual(c.sql("SELECT id, meta FROM items WHERE list_id = 'companies' ORDER BY id"), meta);
  c.env.DB.sqlite.exec(readFileSync(join(repo, "migrations", "0003_company_brand_kits.sql"), "utf8"));
  c.env.DB.sqlite.exec(readFileSync(join(repo, "migrations", "0006_anthropic_hero_capture.sql"), "utf8"));
  assert.deepEqual(c.sql("SELECT id, meta FROM items WHERE list_id = 'companies' ORDER BY id"), meta);
  assert.deepEqual(c.sql("SELECT * FROM votes"), before);
  assert.throws(() => c.env.DB.sqlite.exec("UPDATE votes SET outcome = 'right'"), /append-only/);
  assert.throws(() => c.env.DB.sqlite.exec("DELETE FROM votes"), /append-only/);

  const asset = await c.get(items[0].meta.brand_kit.hero_desktop);
  assert.equal(asset.status, 200);
});

test("migrations 0005..0018 upgrade existing 0001..0004 D1 databases AND match fresh 0001..0018 databases", async () => {
  const migrationsDir = join(repo, "migrations");
  const anthropicKit = JSON.parse(readFileSync(join(repo, "public", "brand-kits", "anthropic", "kit.json"), "utf8"));

  // (a) Simulate an existing production D1 that already applied 0001..0004 and has live votes.
  const upgraded = new D1Database(":memory:");
  upgraded.sqlite.exec("CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)");
  for (const name of ["0001_init.sql", "0002_seed.sql", "0003_company_brand_kits.sql", "0004_reference_previews.sql"]) {
    upgraded.sqlite.exec(readFileSync(join(migrationsDir, name), "utf8"));
    upgraded.sqlite.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(name);
  }
  const beforeAnthropic = JSON.parse(upgraded.sqlite.prepare("SELECT meta FROM items WHERE list_id = 'companies' AND id = 'anthropic'").get().meta);
  assert.equal(beforeAnthropic.brand_kit.captured_at, "2026-12-03T17:46:00.336Z", "existing prod D1 starts on 0003 capture timestamp");
  upgraded.sqlite.prepare("INSERT INTO votes (list_id, lens_id, kind, judge, left_id, right_id, outcome, created_at) VALUES ('companies', 'aesthetic', 'vote', 'owner@example.com', 'anthropic', 'openai', 'left', '2026-12-03T18:00:00.000Z')").run();

  const applied = applyMigrations(upgraded, migrationsDir);
  assert.deepEqual(applied, ["0005_lens_questions.sql", "0006_anthropic_hero_capture.sql", "0007_add_superlogical.sql", "0008_duels_and_science.sql", "0009_mistystep_arena_brand_kits.sql", "0010_add_slopcannon.sql", "0011_conviction_voting.sql", "0012_taste_notes.sql", "0013_duel_archive.sql", "0014_initiative_decks.sql", "0015_promotion_status.sql", "0016_deck_cadence.sql", "0017_candidate_lineage.sql", "0018_visual_candidate_gates.sql"]);

  // (b) Fresh D1 applying 0001..0018 from scratch.
  const fresh = new D1Database(":memory:");
  const freshApplied = applyMigrations(fresh, migrationsDir);
  assert.deepEqual(freshApplied, [
    "0001_init.sql", "0002_seed.sql", "0003_company_brand_kits.sql", "0004_reference_previews.sql", "0005_lens_questions.sql", "0006_anthropic_hero_capture.sql",
    "0007_add_superlogical.sql", "0008_duels_and_science.sql", "0009_mistystep_arena_brand_kits.sql", "0010_add_slopcannon.sql", "0011_conviction_voting.sql", "0012_taste_notes.sql", "0013_duel_archive.sql", "0014_initiative_decks.sql", "0015_promotion_status.sql", "0016_deck_cadence.sql", "0017_candidate_lineage.sql", "0018_visual_candidate_gates.sql",
  ]);

  for (const [label, db] of [["upgraded 0001..0004 -> 0005..0018", upgraded], ["fresh 0001..0018", fresh]]) {
    const superlogical = db.sqlite.prepare("SELECT list_id, position FROM items WHERE id = 'superlogical' ORDER BY list_id").all();
    assert.deepEqual(superlogical.map((r) => [r.list_id, r.position]), [["companies", 10], ["references", 19]], `${label}: Superlogical appended to both lists`);
    const row = db.sqlite.prepare("SELECT meta FROM items WHERE list_id = 'companies' AND id = 'anthropic'").get();
    const meta = JSON.parse(row.meta);
    assert.equal(meta.group, "Frontier Labs", `${label}: existing meta keys preserved`);
    const lineage = db.sqlite.prepare("SELECT generation, parent_id, origin FROM items WHERE list_id = 'companies' AND id = 'anthropic'").get();
    assert.deepEqual({ ...lineage }, { generation: null, parent_id: null, origin: null });
    assert.equal(meta.brand_kit.captured_at, anthropicKit.captured_at, `${label}: Anthropic captured_at matches kit.json (${anthropicKit.captured_at})`);
    assert.equal(meta.brand_kit.captured_at, "2026-12-03T19:47:32.484Z");
    assert.equal(meta.brand_kit.source_url, anthropicKit.source.final_url);
    assert.equal(meta.brand_kit.hero_desktop, anthropicKit.assets.hero_desktop);
    assert.deepEqual(meta.brand_kit.colors, anthropicKit.colors.map(({ role, hex, usage }) => ({ role, hex, usage })));

    const dbLenses = Object.fromEntries(
      db.sqlite.prepare("SELECT list_id, id, question FROM lenses WHERE list_id IN ('companies', 'names', 'references')")
        .all().map((r) => [`${r.list_id}/${r.id}`, r.question]),
    );
    assert.equal(Object.keys(dbLenses).length, 9, `${label}: all 9 lenses present`);
    assert.deepEqual(dbLenses, SHARPENED_LENS_QUESTIONS, `${label}: all 9 sharpened lens questions stored in DB`);

    const env = { DB: db, ASSETS: assetsFromDir(join(repo, "public")), ENVIRONMENT: "local", RELEASE: "dev", REQUIRE_ACCESS: "false" };
    const apiLists = await (await handle(new Request(`${ORIGIN}/api/lists`), env)).json();
    const apiLenses = Object.fromEntries(
      apiLists.lists.filter((l) => l.id !== "mistystep-persuasion-2026-12-04")
        .flatMap((l) => l.lenses.map((x) => [`${l.id}/${x.id}`, x.question])),
    );
    assert.deepEqual(apiLenses, SHARPENED_LENS_QUESTIONS, `${label}: all 9 sharpened lens questions exposed via API`);
  }

  // Existing vote on upgraded DB survived untouched.
  assert.equal(upgraded.sqlite.prepare("SELECT COUNT(*) AS n FROM votes").get().n, 1);
  upgraded.close();
  fresh.close();
});

/** Every key, at any depth. */
const keysDeep = (v, out = new Set()) => {
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.add(k); keysDeep(x, out); }
  return out;
};

test("the judging pair is blind: no rating, rank, record or prediction", async () => {
  const c = client();
  for (let i = 0; i < 3; i++) {
    const { pair } = (await c.get(`${LENS}/pair`)).json;
    await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left" });
  }
  const res = (await c.get(`${LENS}/pair`)).json;
  const keys = keysDeep(res.pair);
  for (const banned of ["rating", "rank", "elo", "wins", "losses", "ties", "games", "se", "expected", "band"]) assert.ok(!keys.has(banned), banned);
  assert.notEqual(res.pair.left.id, res.pair.right.id);
  assert.match(res.progress.text, /judgments per item/);
});

test("votes append, return the next pair, and are validated", async () => {
  const c = client();
  const { pair } = (await c.get(`${LENS}/pair`)).json;
  const ok = await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "right", note: "  calm\nwork ", ms: 1234.4 });
  assert.equal(ok.status, 201);
  assert.deepEqual([ok.json.vote.kind, ok.json.vote.outcome, ok.json.vote.note, ok.json.vote.ms, ok.json.vote.judge], ["vote", "right", "calm work", 1234, "local-judge"]);
  assert.ok(ok.json.next.pair);
  const bad = [
    [{ left: pair.left.id, right: pair.left.id, outcome: "left" }, /two different items/],
    [{ left: pair.left.id, right: "nope", outcome: "left" }, /active in this lens/],
    [{ left: pair.left.id, right: pair.right.id, outcome: "both" }, /left, right or tie/],
    [{ left: pair.left.id, right: pair.right.id, outcome: "tie", note: "x".repeat(501) }, /at most 500/],
  ];
  for (const [body, msg] of bad) {
    const res = await c.post(`${LENS}/votes`, body);
    assert.equal(res.status, 400);
    assert.match(res.json.error, msg);
  }
  assert.equal((await c.post(`${LENS}/votes`, "{}", { headers: { "Content-Type": "text/plain" } })).status, 415);
  assert.equal((await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left" }, { headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left" }, { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await c.get("/api/lists/nope/lenses/x/pair")).status, 404);
  assert.equal((await c.get("/api/lists/companies/lenses/nope/pair")).status, 404);
  assert.equal(c.sql("SELECT COUNT(*) AS n FROM votes")[0].n, 1, "rejected judgments write nothing");
});

test("undo appends a retraction and restores the exact pair, sides and note, walking back", async () => {
  const c = client();
  const p1 = (await c.get(`${LENS}/pair`)).json.pair;
  const v1 = await c.post(`${LENS}/votes`, { left: p1.left.id, right: p1.right.id, outcome: "left", note: "first" });
  const p2 = v1.json.next.pair;
  await c.post(`${LENS}/votes`, { left: p2.left.id, right: p2.right.id, outcome: "tie", note: "too close" });
  const before = c.sql("SELECT * FROM votes ORDER BY id");

  const u1 = await c.post(`${LENS}/undo`);
  assert.equal(u1.status, 200);
  assert.deepEqual([u1.json.restored.left.id, u1.json.restored.right.id, u1.json.restored.note], [p2.left.id, p2.right.id, "too close"]);
  assert.equal(u1.json.retraction.kind, "retract");
  const u2 = await c.post(`${LENS}/undo`);
  assert.deepEqual([u2.json.restored.left.id, u2.json.restored.right.id, u2.json.restored.note], [p1.left.id, p1.right.id, "first"]);
  const u3 = await c.post(`${LENS}/undo`);
  assert.equal(u3.status, 200);
  assert.equal(u3.json.retracted, null);

  const after = c.sql("SELECT * FROM votes ORDER BY id");
  assert.deepEqual(after.slice(0, before.length), before, "earlier rows are untouched: the log only grows");
  assert.deepEqual(after.slice(before.length).map((r) => [r.kind, r.retracts]), [["retract", before[1].id], ["retract", before[0].id]]);
  const view = c.sql("SELECT id, retracted_by FROM vote_log WHERE kind = 'vote' ORDER BY id");
  assert.deepEqual(view.map((r) => r.retracted_by), [after[3].id, after[2].id]);
  assert.equal((await c.get(`${LENS}/leaderboard`)).json.judgments, 0, "retracted judgments count in no view");
});

test("one judge's undo never retracts another judge's judgment", async () => {
  const c = client();
  const { pair } = (await c.get(`${LENS}/pair`, { judge: "a@x.io" })).json;
  await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left" }, { judge: "a@x.io" });
  assert.equal((await c.post(`${LENS}/undo`, {}, { judge: "b@x.io" })).json.retracted, null);
  assert.equal((await c.get(`${LENS}/leaderboard`, { judge: "a@x.io" })).json.judgments, 1);
  assert.equal((await c.get(`${LENS}/leaderboard?judge=all`, { judge: "b@x.io" })).json.judgments, 1);
  assert.deepEqual((await c.get(`${LENS}/leaderboard`, { judge: "b@x.io" })).json.judges, ["a@x.io"]);
});

test("the database itself refuses to edit or delete history, or to retract twice", async () => {
  const c = client();
  const { pair } = (await c.get(`${LENS}/pair`)).json;
  await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left" });
  const id = c.sql("SELECT id FROM votes")[0].id;
  assert.throws(() => c.sql("UPDATE votes SET outcome = 'right' WHERE id = ?", id), /append-only/);
  assert.throws(() => c.sql("DELETE FROM votes WHERE id = ?", id), /append-only/);
  assert.throws(() => c.sql("INSERT INTO votes (list_id, lens_id, kind, judge, retracts, created_at) VALUES ('companies', 'aesthetic', 'retract', 'someone-else', ?, 'now')", id), /same judge/);
  c.sql("INSERT INTO votes (list_id, lens_id, kind, judge, retracts, created_at) VALUES ('companies', 'aesthetic', 'retract', 'local-judge', ?, 'now')", id);
  assert.throws(() => c.sql("INSERT INTO votes (list_id, lens_id, kind, judge, retracts, created_at) VALUES ('companies', 'aesthetic', 'retract', 'local-judge', ?, 'now')", id), /UNIQUE/);
});

test("the leaderboard updates per lens with Elo, W-L-T, confidence band and notes", async () => {
  const c = client();
  for (let i = 0; i < 4; i++) {
    const { pair } = (await c.get(`${LENS}/pair`)).json;
    await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left", note: i === 0 ? "the type does the work" : undefined });
  }
  const board = (await c.get(`${LENS}/leaderboard`)).json;
  assert.equal(board.model, "elo");
  assert.equal(board.judgments, 4);
  assert.equal(board.rows.length, 11);
  const top = board.rows[0];
  assert.ok(top.rating > 1500);
  assert.equal(top.wins, 1);
  assert.ok(["uncalibrated", "settling", "settled"].includes(top.band));
  assert.ok(board.rows.some((r) => r.notes.includes("the type does the work")));
  assert.equal((await c.get("/api/lists/companies/lenses/work/leaderboard")).json.judgments, 0, "another lens is untouched");
  const again = (await c.get(`${LENS}/leaderboard`)).text;
  assert.equal((await c.get(`${LENS}/leaderboard`)).text, again, "byte-identical on every read");
});

test("import: preview writes nothing; import creates a list; re-import syncs instead of duplicating", async () => {
  const c = client();
  const text = readFileSync(join(repo, "testdata", "companies.md"), "utf8");
  const preview = await c.post("/api/lists/import", { text, preview: true });
  assert.equal(preview.status, 200);
  assert.equal(preview.json.items.length, 10);
  assert.equal((await c.get("/api/lists")).json.lists.length, 4, "preview wrote nothing");

  const select = preview.json.items.filter((i) => i.kind === "url").map((i) => i.index);
  const created = await c.post("/api/lists/import", { text, select, lens: { title: "Craft", question: "Whose craft would you rather study?" } });
  assert.equal(created.status, 201);
  assert.equal(created.json.listId, "cool-companies-and-admired-operators");
  assert.equal(created.json.added, 7);
  assert.deepEqual(created.json.lenses.map((l) => [l.id, l.question]), [["craft", "Whose craft would you rather study?"]]);

  const resync = await c.post("/api/lists/import", { text, select, list: created.json.listId });
  assert.deepEqual([resync.json.added, resync.json.updated, resync.json.unchanged], [0, 0, 7]);
  const edited = await c.post("/api/lists/import", { text: text.replace("Freight forwarding made legible", "Freight made legible"), select, list: created.json.listId });
  assert.deepEqual([edited.json.added, edited.json.updated, edited.json.unchanged], [0, 1, 6]);

  const json = await c.post("/api/lists/import", { text: JSON.stringify([{ title: "Alpha" }, { title: "Beta", body: "b" }, { title: "alpha" }]), title: "Greek" });
  assert.equal(json.json.listId, "greek");
  assert.deepEqual(json.json.lenses.map((l) => [l.id, l.question]), [["overall", "Which is better?"]]);
  const items = (await c.get("/api/lists/greek")).json.items.map((i) => i.id);
  assert.deepEqual(items, ["alpha", "beta", "alpha-2"]);
  const dup = await c.post("/api/lists/import", { text: "- one\n- two", title: "Greek" });
  assert.equal(dup.json.listId, "greek-2", "list ids never collide");
  const pair = (await c.get("/api/lists/greek/lenses/overall/pair")).json.pair;
  assert.ok(pair.left && pair.right);
  assert.equal((await c.post("/api/lists/import", { text: "" })).status, 400);
  assert.equal((await c.post("/api/lists/import", { text: "[{]", format: "json" })).status, 400);
});

test("a list with fewer than two items explains itself instead of pairing", async () => {
  const c = client();
  const res = await c.post("/api/lists/import", { text: "- only one", title: "Solo" });
  const pair = (await c.get(`/api/lists/${res.json.listId}/lenses/overall/pair`)).json;
  assert.equal(pair.pair, null);
  assert.equal(pair.empty, "Add at least two items to start judging.");
});

test("exports: votes.jsonl, eval-trial/v1 and elo/v1 download with the right shapes", async () => {
  const c = client();
  const { pair } = (await c.get(`${LENS}/pair`)).json;
  const v = await c.post(`${LENS}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left", note: "crisp", ms: 1500 });
  await c.post(`${LENS}/votes`, { left: v.json.next.pair.left.id, right: v.json.next.pair.right.id, outcome: "tie" });
  await c.post(`${LENS}/undo`);

  const log = await c.get("/api/lists/companies/votes.jsonl");
  assert.equal(log.headers.get("Content-Disposition"), 'attachment; filename="companies.votes.jsonl"');
  const records = log.text.trimEnd().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(records.map((r) => [r.seq, r.kind]), [[1, "vote"], [2, "vote"], [3, "retract"]]);
  assert.equal(records[2].retracts, 2);
  assert.equal(records[0].note, "crisp");

  const trial = await c.get(`${LENS}/export/eval-trial.jsonl`);
  const rows = trial.text.trimEnd().split("\n").map((l) => JSON.parse(l));
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.schema === "eval-trial/v1" && /^[0-9a-f]{12}$/.test(r.commit) && r.suite === "companies/aesthetic"));

  const deck = (await c.get(`${LENS}/export/elo.json`)).json;
  assert.equal(deck.schema, "supercortex.elo/v1");
  assert.equal(deck.votes.length, 1);
  assert.equal(deck.items.length, 11);
});

test("the app shell serves every client route; assets 404 cleanly; fonts are immutable", async () => {
  const c = client();
  for (const path of ["/app", "/judge/names/memorable", "/leaderboard/references/warmth", "/lists"]) {
    const res = await c.get(path);
    assert.equal(res.status, 200, path);
    assert.match(res.text, /<title>Verdict<\/title>/);
    assert.doesNotMatch(res.text, /fonts\.googleapis|fonts\.gstatic|<script>(?!<\/script>)/);
  }
  const font = await c.get("/fonts/instrument-serif-latin-400-normal.woff2");
  assert.equal(font.status, 200);
  assert.match(font.headers.get("Cache-Control"), /immutable/);
  assert.equal((await c.get("/missing.js")).status, 404);
  assert.equal((await c.post("/", {})).status, 405);
  const css = (await c.get("/app.css")).text;
  const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)/g)].map((m) => m[1]);
  assert.ok(urls.length > 0);
  for (const u of urls) assert.ok(u.startsWith("/") || u.startsWith("data:"), `CSS loads ${u}: only same-origin or data: URLs are allowed`);
});

test("with Access JWT verification configured, only a valid signed token names the judge", async (t) => {
  const { clearAccessCache } = await import("./access.mjs");
  clearAccessCache();
  const team = "verdict-test.cloudflareaccess.com";
  const aud = "verdict-aud-tag";
  const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1" };
  let certFetches = 0;
  const fetchImpl = async (url) => { certFetches++; assert.equal(url, `https://${team}/cdn-cgi/access/certs`); return new Response(JSON.stringify({ keys: [jwk] })); };
  const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
  const sign = async (payload, { kid = "k1" } = {}) => {
    const body = `${b64({ alg: "RS256", kid, typ: "JWT" })}.${b64(payload)}`;
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(body));
    return `${body}.${Buffer.from(sig).toString("base64url")}`;
  };
  const now = Math.floor(Date.now() / 1000);
  const good = { aud: [aud], iss: `https://${team}`, email: "Owner@Example.test", exp: now + 600, iat: now };
  const c = client({ REQUIRE_ACCESS: "true", ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, ACCESS_FETCH: fetchImpl });
  const as = async (token, extra = {}) => c.get("/api/session", { headers: { ...(token ? { "Cf-Access-Jwt-Assertion": token } : {}), ...extra } });

  const ok = await as(await sign(good));
  assert.equal(ok.status, 200);
  assert.equal(ok.json.judge, "owner@example.test");
  assert.equal((await as(null, { [ACCESS_HEADER]: "forged@evil.example" })).status, 401, "the bare email header is not enough");
  assert.equal((await as(await sign({ ...good, aud: ["someone-else"] }))).status, 401, "wrong audience");
  assert.equal((await as(await sign({ ...good, iss: "https://evil.cloudflareaccess.com" }))).status, 401, "wrong issuer");
  assert.equal((await as(await sign({ ...good, exp: now - 10 }))).status, 401, "expired");
  assert.equal((await as(await sign(good, { kid: "unknown" }))).status, 401, "unknown key");
  const token = await sign(good);
  const [h, , s] = token.split(".");
  assert.equal((await as(`${h}.${b64({ ...good, email: "mallory@evil.example" })}.${s}`)).status, 401, "tampered payload");
  assert.equal((await as("not-a-jwt")).status, 401);

  await t.test("verified Access service tokens authenticate duels and lists", async () => {
    const service = { aud: [aud], iss: good.iss, exp: good.exp, iat: now, type: "app", common_name: "test-client.access" };
    const serviceToken = await sign(service);
    const [header, , signature] = serviceToken.split(".");
    const rejected = [
      ["tampered payload", `${header}.${b64({ ...service, common_name: "other-client.access" })}.${signature}`],
      ["wrong audience", await sign({ ...service, aud: ["someone-else"] })],
      ["expired", await sign({ ...service, exp: now - 10 })],
    ];

    assert.equal((await as(serviceToken)).json.judge, "service:test-client.access");
    const serviceHeaders = { "Cf-Access-Jwt-Assertion": serviceToken, Origin: "https://evoke.example.test" };
    const initiative = { title: "Checkout layouts" };
    assert.equal((await c.post("/api/lists", initiative)).status, 401);
    assert.equal((await c.post("/api/lists", initiative, {
      headers: { ...serviceHeaders, "Cf-Access-Jwt-Assertion": token },
    })).status, 403);
    assert.equal((await c.post("/api/lists", initiative, { headers: serviceHeaders })).status, 201);
    assert.equal((await c.post("/api/lists/checkout-layouts/items", {
      allow_partial: true,
      body: "A simpler checkout form with fewer fields.",
    }, { headers: serviceHeaders })).status, 201);
    assert.equal((await c.post("/api/lists/checkout-layouts/archive", {}, { headers: serviceHeaders })).status, 200);
    assert.equal((await as(await sign({ ...service, email: good.email }))).json.judge, "owner@example.test");
    for (const path of ["/api/duels", "/api/lists"]) {
      assert.equal((await c.get(path, { headers: { "Cf-Access-Jwt-Assertion": serviceToken } })).status, 200, path);
      for (const [reason, token] of rejected) {
        assert.equal((await c.get(path, { headers: { "Cf-Access-Jwt-Assertion": token } })).status, 401, `${path}: ${reason}`);
      }
    }
  });

  assert.equal(certFetches, 1, "certs are cached between requests");
  assert.equal((await c.get("/healthz")).status, 200, "/healthz needs no identity");
});

test("taste feedback round-trips through ranking votes, undo and JSON exports", async () => {
  const c = client();
  const { pair } = (await c.get(`${LENS}/pair`)).json;
  const vote = { left: pair.left.id, right: pair.right.id, outcome: "left" };
  for (const invalid of [{ taste_note: 42 }, { taste_note: "first\nsecond" }, { taste_note: "a".repeat(281) },
    { taste_tags: '["Brand fit"]' }, { taste_tags: ["Unsupported"] }, { taste_tags: Array(7).fill("Brand fit") }]) {
    assert.equal((await c.post(`${LENS}/votes`, { ...vote, ...invalid })).status, 400);
  }
  const legacy = await c.post(`${LENS}/votes`, { ...vote, note: "Original note" });
  assert.equal(legacy.status, 201);
  assert.equal(legacy.json.vote.note, "Original note");
  assert.equal(legacy.json.vote.taste_note, undefined);
  const taste_note = "The headline names the buyer.";
  const taste_tags = ["Clearer offer", "Brand fit"];
  const saved = await c.post(`${LENS}/votes`, { ...vote, taste_note: `  ${taste_note}  `, taste_tags: [...taste_tags, "Brand fit"] });
  assert.equal(saved.status, 201);
  assert.equal(saved.json.vote.taste_note, taste_note);
  assert.deepEqual(saved.json.vote.taste_tags, taste_tags);
  const rows = c.sql("SELECT taste_note, taste_tags FROM votes ORDER BY id");
  assert.deepEqual(rows.map((r) => [r.taste_note, r.taste_tags]), [[null, null], [taste_note, JSON.stringify(taste_tags)]]);
  const log = (await c.get("/api/lists/companies/votes.jsonl")).text.trim().split("\n").map(JSON.parse);
  assert.equal(log.at(-1).taste_note, taste_note);
  assert.deepEqual(log.at(-1).taste_tags, taste_tags);
  const { votes, taste_tag_summary } = (await c.get(`${LENS}/export/elo.json`)).json;
  assert.equal(votes.at(-1).taste_note, taste_note);
  assert.deepEqual(votes.at(-1).taste_tags, taste_tags);
  assert.deepEqual(taste_tag_summary[0], { tag: "Clearer offer", total: 1, verdicts: { left: 1 } });
  assert.equal((await c.get("/api/export/taste.json")).json.votes[0].taste_note, taste_note);
  const undone = await c.post(`${LENS}/undo`);
  assert.equal(undone.json.retracted.taste_note, taste_note);
  assert.deepEqual((await c.get("/api/export/taste.json")).json.votes, []);
});
