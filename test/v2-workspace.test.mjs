// node --test test/v2-workspace.test.mjs — the three-noun / three-verb workspace: flat Decks with an unjudged-first
// queue, Judge / Rank / Analyze routes, the public landing's balance stage and theme cycle, and copy hygiene.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ACCESS_HEADER, CSP, handle } from "../src/app.mjs";
import { chromium } from "playwright-core";
import { createEnv, startServer } from "../src/dev-server.mjs";

const repo = resolve(fileURLToPath(import.meta.url), "..", "..");
const ORIGIN = "http://verdict.test";
const read = (f) => readFileSync(join(repo, "public", f), "utf8");

function client(vars = {}) {
  const env = createEnv({ dbPath: ":memory:", vars });
  const call = async (method, path, { body, judge } = {}) => {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (judge) headers[ACCESS_HEADER] = judge;
    const res = await handle(new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, text, json };
  };
  return { get: (p, o) => call("GET", p, o), post: (p, body = {}, o = {}) => call("POST", p, { ...o, body }) };
}

test("/api/decks flattens every list × question into one deck, counts unjudged pairs per judge, and puts open work first", async () => {
  const c = client();
  const { decks } = (await c.get("/api/decks")).json;
  const lists = (await c.get("/api/lists")).json.lists;
  const expected = lists.flatMap((l) => l.lenses.map((lens) => `${l.id}/${lens.id}`));
  assert.deepEqual(decks.filter((d) => d.kind === "list").map((d) => d.id), expected, "one deck per question, authored order");
  const twin = decks.find((d) => d.kind === "duels");
  assert.ok(twin, "twin duels are a deck of their own");
  for (const d of decks.filter((x) => x.kind === "list")) {
    assert.equal(d.pairs, (d.entries * (d.entries - 1)) / 2);
    assert.equal(d.unjudged, d.pairs);
    assert.ok(d.question.length > 10, "every deck carries its one question");
    assert.ok(!/\b(rating|elo|rank)\b/i.test(JSON.stringify(d)), "the queue is blind");
  }
  const arena = decks.find((d) => d.id === "mistystep-persuasion-2026-12-04/persuasion");
  assert.equal(arena.visual, true);
  assert.equal(decks.find((d) => d.id === "names/product-name").visual, false);

  // One vote marks exactly one pair judged, for that judge only, and a repeat of the same pair does not double count.
  const lens = "/api/lists/mistystep-persuasion-2026-12-04/lenses/persuasion";
  const { pair } = (await c.get(`${lens}/pair`)).json;
  await c.post(`${lens}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left" });
  await c.post(`${lens}/votes`, { left: pair.right.id, right: pair.left.id, outcome: "tie" });
  const after = (await c.get("/api/decks")).json.decks.find((d) => d.id === arena.id);
  assert.deepEqual([after.judged, after.unjudged, after.judgments], [1, 27, 2]);
  const other = (await c.get("/api/decks", { judge: "someone@example.test" })).json.decks.find((d) => d.id === arena.id);
  assert.equal(other.unjudged, 28, "counts are per judge");

  // A fully judged deck drops behind decks with open pairs.
  const solo = await c.post("/api/lists/import", { text: "- one\n- two", title: "Pair of two" });
  assert.equal(solo.status, 201);
  const soloLens = solo.json.lenses[0].id;
  await c.post(`/api/lists/${solo.json.listId}/lenses/${soloLens}/votes`, { left: "one", right: "two", outcome: "right" });
  const ordered = (await c.get("/api/decks")).json.decks;
  const firstDone = ordered.findIndex((d) => d.unjudged === 0);
  assert.ok(firstDone > 0);
  assert.ok(ordered.slice(firstDone).every((d) => d.unjudged === 0), "unjudged work first");
});

test("/api/decks needs an identity in production like every other private route", async () => {
  const c = client({ REQUIRE_ACCESS: "true" });
  assert.equal((await c.get("/api/decks")).status, 401);
  assert.equal((await c.get("/app/analyze")).status, 401);
});

test("the workspace shell serves Judge, Rank and Analyze routes with the strict CSP", async () => {
  const c = client();
  for (const path of ["/app", "/app/analyze", "/app/science", "/app/rank", "/app/duels", "/judge/companies/aesthetic", "/leaderboard/names/memorable", "/lists"]) {
    const res = await c.get(path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("Content-Security-Policy"), CSP, path);
    assert.match(res.text, /data-verb="judge"[\s\S]*data-verb="rank"[\s\S]*data-verb="analyze"/, "three verbs, in order");
    assert.match(res.text, /id="deck-queue-title">Deck queue</);
    assert.match(res.text, /data-theme-cycle/);
  }
  assert.equal((await c.get("/analyze.js")).status, 200);
});

test("judging keys never collide: arrows and a/b choose, no other letter chooses a side", () => {
  const js = read("app.js");
  const keymap = /const KEYMAP = \{([\s\S]*?)\};/.exec(js)[1];
  const sideKeys = [...keymap.matchAll(/(?:"([^"]+)"|(\w+)):\s*"(left|right)"/g)].map((m) => [m[1] ?? m[2], m[3]]);
  assert.deepEqual(Object.fromEntries(sideKeys), { ArrowLeft: "left", 1: "left", a: "left", A: "left", ArrowRight: "right", 2: "right", b: "right", B: "right" });
  assert.match(js, /"aria-keyshortcuts": left \? "ArrowLeft A" : "ArrowRight B"/);
  assert.match(js, /Choose Left/);
  assert.match(js, /Choose Right/);
});

test("the public landing: full-viewport canvas stage, scroll-revealing bar, 36px theme cycle, expressive footer", async () => {
  const c = client({ REQUIRE_ACCESS: "true" });
  const html = (await c.get("/")).text;
  assert.match(html, /<canvas class="hero-stage" data-balance-stage/);
  assert.match(html, /data-landing-bar/);
  assert.match(html, /<button class="theme-cycle" type="button" data-theme-cycle/);
  assert.match(html, /class="footer-word"/);
  for (const [, attrs] of html.matchAll(/<a ([^>]*href="https?:[^"]+"[^>]*)>/g)) {
    assert.match(attrs, /target="_blank"/, attrs);
    assert.match(attrs, /rel="noopener noreferrer"/, attrs);
  }
  for (const asset of ["/landing-stage.js", "/brand/verdict-emblem.svg"]) assert.equal((await c.get(asset)).status, 200, `${asset} is public`);
  assert.match(read("landing.css"), /min-height: 100svh/);
  const components = read("landing-components.css");
  assert.match(components, /\.theme-cycle \{[^}]*width: 36px; height: 36px/);
  const theme = read("landing-theme.js");
  assert.match(theme, /const order = \["system", "light", "dark"\]/);
  assert.match(read("landing-stage.js"), /prefers-reduced-motion: reduce/);
});

test("visible copy stays human: no internal jargon, no view transitions, no innerHTML", () => {
  const files = readdirSync(join(repo, "public")).filter((f) => /\.(html|js|md|txt)$/.test(f));
  for (const f of files) {
    const text = read(f);
    assert.doesNotMatch(text, /quintessence|auto-reconciler|r2 capsule|\bslop\b/i, f);
    assert.doesNotMatch(text, /\bFactory\b/, `${f}: the only Factory on screen is the company in the seed data`);
    assert.doesNotMatch(text, /startViewTransition/, f);
    if (f.endsWith(".js")) assert.doesNotMatch(text, /\.innerHTML\s*=/, f);
  }
});

test("REGRESSION: leaving Judge for Rank right after a vote never throws from the pending acknowledgement", async (t) => {
  const srv = await startServer({ port: 0 });
  let browser;
  t.after(async () => { await browser?.close(); await srv.close(); });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${srv.url}/judge/mistystep-persuasion-2026-12-04/persuasion`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelectorAll("#stage .card").length === 2);
  await page.waitForTimeout(150);
  const before = await page.$$eval("#stage .card", (els) => els.map((e) => e.dataset.item).join("~"));
  await page.keyboard.press("b");
  await page.waitForFunction((prev) => [...document.querySelectorAll("#stage .card")].map((e) => e.dataset.item).join("~") !== prev, before);
  await page.click('[data-verb="rank"]');
  await page.waitForSelector("table.board tbody tr");
  await page.waitForTimeout(2600); // longer than the acknowledgement
  assert.equal(new URL(page.url()).pathname, "/leaderboard/mistystep-persuasion-2026-12-04/persuasion");
  assert.match(await page.textContent("[data-verb='rank']"), /Rank/);
  assert.equal(await page.getAttribute("[data-verb='rank']", "aria-current"), "page");
  assert.deepEqual(errors, []);
});
