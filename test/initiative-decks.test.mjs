import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { handle } from "../src/app.mjs";
import { assetsFromDir, createEnv, startServer } from "../src/dev-server.mjs";

const lists = "/api/lists";
const id = "quieter-checkout";
const deck = `${lists}/${id}`;
const lens = `${deck}/lenses/default`;
const title = "Quieter checkout";
const input = { title, question: "Which checkout feels calmer?", description: "Compare checkout layouts." };
const origin = "https://verdict.example.test";
const host = "https://artifacts.mistystep.io/a";
const shots = ["factory", "peregrine", "palantir", "flexport", "chai-discovery"];
const candidates = shots.map((shot, i) => ({
  id: `option-${i}`,
  title: `A layout study ${i}`,
  media: {
    desktop: `${host}/study-${i}/desktop.webp`,
    mobile: `${host}/study-${i}/mobile.webp`,
    video: `${host}/study-${i}/motion.mp4`,
  },
  provenance: {
    label: `Builder ${i}`, engine: "anthropic", model: "claude-fable",
    cost_usd: 0.19, run_id: `private-run-${i}`,
    preview_url: `https://preview.example.test/claude-${i}`,
    artifact_url: `${host}/claude-${i}`,
  },
}));

test("initiative API validates ingest, keeps Elo votes scoped and reveals provenance in rank", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  async function send(path, body, extraHeaders) {
    const response = await handle(new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", Origin: origin, ...extraHeaders },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    return { status: response.status, data: await response.json() };
  }
  for (const bad of ["Build comparison", "", "a--b"]) {
    assert.equal((await send(lists, { title: bad })).status, 422);
  }
  assert.equal((await send(lists, input, { Origin: "https://other.example.test" })).status, 403);
  const created = await send(lists, input);
  assert.equal(created.status, 201);
  assert.equal(created.data.list.id, id);
  assert.deepEqual(created.data.list.meta, { kind: "visual", blind: true, description: input.description });
  assert.equal(created.data.lens.title, input.question);
  assert.equal(created.data.href, `/app/judge/${id}/default`);
  assert.equal(created.data.rank_href, `/app/rank/${id}/default`);

  const good = candidates[0];
  const rejected = [
    { ...good, title: "build result" },
    { ...good, body: '{"exitCode":0}' },
    { ...good, body: '{"status":"ok"}' },
    { ...good, body: 'log {"type":"exit"}' },
    { ...good, media: {} },
    { ...good, media: {}, body: '{"padding":"long prose"}' },
    { ...good, media: { desktop: "https://example.test/shot.webp" } },
    { ...good, media: { desktop: `${host}/study/claude.webp` } },
    { ...good, media: { desktop: `${host}/study/%2563odex.webp` } },
    { ...good, media: { desktop: `${host}/study/linen.webp` } },
    { ...good, body: "Built with private-run-0." },
    { ...good, media: { preview_url: good.provenance.preview_url } },
  ];
  for (const candidate of rejected) {
    assert.equal((await send(`${deck}/items`, { candidates: [candidates[1], candidate] })).status, 422, JSON.stringify(candidate));
  }
  assert.equal((await send(deck)).data.items.length, 0);
  const added = await send(`${deck}/items`, { candidates });
  assert.equal(added.status, 201);
  assert.equal(added.data.count, 5);
  assert.equal((await send(`${deck}/items`, good)).status, 201);
  assert.equal((await send(deck)).data.items.length, 5);
  assert.ok((await send(deck)).data.items.every((item) => !item.meta && item.title === "Visual candidate"));

  const queue = (await send("/api/decks")).data.decks;
  const summary = queue.find((row) => row.list === id);
  assert.ok(queue.indexOf(summary) < queue.findIndex((row) => row.kind === "duel"));
  assert.equal(summary.covers.length, 4);
  assert.ok(summary.blind && summary.covers.every((src) => src.startsWith("/api/media?url=")));

  const checkPair = (pair) => {
    for (const card of [pair.left, pair.right]) {
      const expected = candidates.find((candidate) => candidate.id === card.id);
      assert.ok(expected);
      assert.equal(card.title, "Visual candidate");
      assert.equal(card.media.desktop, `/api/media?url=${encodeURIComponent(expected.media.desktop)}`);
      assert.doesNotMatch(JSON.stringify(card), /provenance|anthropic|claude|cost_usd|run_id|"url":/);
    }
  };
  let { pair } = (await send(`${lens}/next`)).data;
  for (let vote = 0; vote < 2; vote++) {
    checkPair(pair);
    const result = await send(`${lens}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left", conviction: "clear" });
    assert.equal(result.status, 201);
    assert.equal(result.data.next.progress.round.judged, vote + 1);
    pair = result.data.next.pair;
  }
  checkPair(pair);
  assert.equal((await send(`${lens}/votes`, { left: pair.left.id, right: "anthropic", outcome: "left" })).status, 400);
  const undo = await send(`${lens}/undo`, {});
  checkPair(undo.data.restored);
  const retry = await send(lists, { ...input, id, blind: false });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.list.meta.blind, true);
  const { rows } = (await send(`${lens}/rank`)).data;
  assert.equal(rows.length, 5);
  assert.ok(rows[0].rating > 1500);
  assert.equal(rows[0].wins, 1);
  assert.equal(rows[0].matches, 1);
  assert.deepEqual(rows[0].provenance, candidates.find((candidate) => candidate.id === rows[0].id).provenance);
  assert.ok(rows[0].media.desktop.startsWith("/api/media?url="));
  assert.deepEqual(await send(`${deck}/archive`, {}), { status: 200, data: { archived: true, id } });
  assert.ok(!(await send(lists)).data.lists.some((list) => list.id === id));
  assert.ok(!(await send("/api/decks")).data.decks.some((row) => row.list === id));
  assert.equal((await send(`${lens}/next`)).status, 409);
  assert.equal((await send(`${lens}/rank`)).data.rows[0].wins, 1);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM votes WHERE list_id = ?").get(id).n, 3);
});

test("initiative ingest accepts Evoke-sized batches and its longer candidate prose", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const post = (path, body) => handle(new Request(origin + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), env);
  assert.equal((await post(lists, input)).status, 201);
  for (const size of [5, 10, 30]) {
    const batch = Array.from({ length: size }, (_, i) => ({
      id: `layout-${i}`, title: "Visual candidate",
      body: "The form uses three sections and a prominent action. ".repeat(30),
      media: { desktop: `https://evoke.mistystep.io/v1/blobs/layout-${i}.png`, preview_url: `${host}/study-${i}/preview.html` },
    }));
    const response = await post(`${deck}/items`, { candidates: batch });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.count, size);
    assert.equal(result.items.length, size);
    assert.equal(result.items[0].body.length, 600);
  }
  const response = await handle(new Request(origin + `${lens}/rank`), env);
  assert.equal((await response.json()).rows.length, 30);
});

test("Chrome judges two initiative pairs and opens the revealed ranking without overflow", async (t) => {
  const assets = assetsFromDir(fileURLToPath(new URL("../public", import.meta.url)).replace(/\/$/, ""));
  const ranged = [];
  const server = await startServer({ port: 0, vars: {
    MEDIA_FETCH: async (url, init) => {
      const [, index, name] = /study-(\d)\/(.+)$/.exec(url);
      const path = name === "motion.mp4" ? "/brand-kits/factory/motion.mp4"
        : `/brand-kits/${shots[index]}/hero-${name}`;
      const response = await assets.fetch(new Request("https://local.test" + path, { headers: init.headers }));
      if (name === "motion.mp4" && response.status === 206) ranged.push(response.status);
      return response;
    },
  } });
  let browser;
  t.after(async () => { await browser?.close(); await server.close(); });
  const post = (path, body) => fetch(server.url + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await post(lists, input)).status, 201);
  assert.equal((await post(`${deck}/items`, { candidates })).status, 201);
  browser = await chromium.launch({ channel: "chrome", headless: true });
  t.diagnostic(`Chrome ${browser.version()}`);
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    page.setDefaultTimeout(10000);
    await page.goto(server.url + "/app");
    const card = page.locator(`[data-deck="${id}/default"]`);
    await card.getByText("5 candidates").waitFor();
    await page.waitForFunction((selector) => [...document.querySelectorAll(selector)].filter((img) => img.naturalWidth).length === 4,
      `[data-deck="${id}/default"] .deck-covers img`);
    await noOverflow();
    await card.getByRole("link", { name: "Judge" }).click();
    await page.getByText("Round 1 · 0 / 8 pairs").waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-image img")].filter((img) => img.naturalWidth).length === 2);
    assert.equal(await page.locator(".taste-tag, .taste-tags, .tag-pill").count(), 0);
    await noOverflow();
    await page.getByRole("button", { name: "Mobile" }).click();
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-image img")].filter((img) =>
      img.naturalWidth && img.currentSrc.includes("mobile.webp")).length === 2);
    await page.keyboard.press("z");
    await page.getByRole("dialog").waitFor();
    await noOverflow();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.keyboard.press("d");
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-image img")].filter((img) =>
      img.naturalWidth && img.currentSrc.includes("desktop.webp")).length === 2);
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-video")].filter((video) => video.readyState >= 2).length === 2);
    await page.keyboard.press("p");
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-video")].filter((video) => !video.paused).length === 2);
    await page.keyboard.press("p");
    for (let n = 1; n <= 2; n++) {
      const pair = await page.locator("#stage [data-item]").evaluateAll((cards) => cards.map((node) => node.dataset.item));
      assert.equal(pair.length, 2);
      assert.ok(pair.every((item) => candidates.some((candidate) => candidate.id === item)));
      await page.getByRole("button", { name: "Clear Left", exact: true }).click();
      await page.getByText(`Round 1 · ${n} / 8 pairs`).waitFor();
      assert.equal(new URL(page.url()).pathname, `/app/judge/${id}/default`);
    }
    await page.getByRole("link", { name: "View Rank" }).click();
    await page.getByText("Live Elo").waitFor();
    assert.equal(new URL(page.url()).pathname, `/app/rank/${id}/default`);
    assert.equal(await page.locator(".board tbody tr").count(), 5);
    assert.equal(await page.locator(".rank-cost").first().innerText(), "$0.19");
    assert.match(await page.locator(".rank-provenance").first().innerText(), /anthropic · claude-fable/);
    const ratings = (await page.locator(".rating-cell .num").allTextContents()).map(Number);
    assert.ok(ratings[0] > 1500);
    assert.deepEqual(ratings, ratings.toSorted((a, b) => b - a));
    assert.equal(await page.getByRole("link", { name: "Open preview" }).count(), 5);
    await noOverflow();
    assert.deepEqual(errors, []);
    await page.close();
    for (let n = 0; n < 2; n++) assert.equal((await post(`${lens}/undo`, {})).status, 200);
  }
  assert.ok(ranged.length > 0, "Chrome streamed the walkthrough through ranged media responses");
});
