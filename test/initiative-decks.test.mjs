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

test("promotion writes are scoped to a list item and persist in rank until reset", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const send = async (path, body) => {
    const response = await handle(new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await send(lists, input)).status, 201);
  assert.equal((await send(`${deck}/items`, { candidates })).status, 201);
  const itemId = candidates[0].id;
  const path = `${deck}/items/${itemId}/promotion`;
  const rank = async () => (await send(`${lens}/rank`)).data.rows;
  assert.ok((await rank()).every((row) => row.promotion_status === null));
  for (const status of ["evolve", "ship_ready", "hold", null]) {
    assert.deepEqual(await send(path, { status }), {
      status: 200, data: { ok: true, list_id: id, item_id: itemId, status },
    });
    const rows = await rank();
    assert.equal(rows.find((row) => row.id === itemId).promotion_status, status);
    assert.ok(rows.filter((row) => row.id !== itemId).every((row) => row.promotion_status === null));
  }
  assert.equal((await send(path, { status: "ship" })).status, 400);
  assert.equal((await send(path, {})).status, 400);
  assert.equal((await send(`${deck}/items/missing/promotion`, { status: "hold" })).status, 404);
  assert.ok((await rank()).every((row) => row.promotion_status === null));
});

test("initiative ingest accepts Evoke-sized batches and its longer candidate prose", async (t) => {
  const env = createEnv({ vars: { ENVIRONMENT: "test", SKIP_PLAYABILITY_GATE: true } });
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

test("Chrome compares adaptive media and persists rank promotion without overflow", async (t) => {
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
    const page = await browser.newPage({ viewport: { width, height }, isMobile: width === 390, hasTouch: width === 390 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    page.setDefaultTimeout(10000);
    await page.goto(server.url + "/app");
    assert.ok(await page.locator("#bar").isVisible());
    const card = page.locator(`[data-deck="${id}/default"]`);
    await card.getByText("5 candidates").waitFor();
    await page.waitForFunction((selector) => [...document.querySelectorAll(selector)].filter((img) => img.naturalWidth).length === 4,
      `[data-deck="${id}/default"] .deck-covers img`);
    await noOverflow();
    await card.getByRole("link", { name: "Judge" }).click();
    await page.locator("#progress-line").filter({ hasText: /^0\/8$/ }).waitFor();
    assert.ok(await page.locator("#bar").isHidden());
    assert.ok(await page.locator("#deck-strip").isHidden());
    const fullViewport = async () => {
      await noOverflow();
      assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 2));
      assert.equal((await page.locator("#stage").boundingBox()).height, height);
    };
    await fullViewport();
    await page.waitForFunction(() => {
      const videos = [...document.querySelectorAll("#stage video")];
      return videos.length === 2 && videos.every((video) => video.currentSrc && video.readyState >= video.HAVE_METADATA && video.videoWidth > 0) &&
        videos.every((video) => video.paused) && [...document.querySelectorAll("#stage img")].every((img) => img.naturalWidth > 0);
    });
    const cards = page.locator("#stage .card");
    assert.deepEqual(await cards.evaluateAll((elements) => elements.map((card) => card.dataset.slot)), ["A", "B"]);
    for (const candidate of await cards.all()) {
      const video = candidate.locator("video[loop][controls][playsinline][preload=auto]:not([muted])");
      assert.equal(await video.count(), 1);
      assert.equal(await video.evaluate((node) => node.muted), false);
      assert.match(await video.getAttribute("src"), /^\/api\/media\?url=/);
      assert.match(await video.getAttribute("poster"), /^\/api\/media\?url=/);
    }
    const rects = await cards.evaluateAll((elements) => elements.map((card) => card.getBoundingClientRect().toJSON()));
    assert.deepEqual(rects[0], rects[1]);
    const assertActive = async (slot) => {
      assert.equal(await page.locator('#stage [data-active="true"]').getAttribute("data-slot"), slot);
      assert.equal(await page.locator(`.judge-switch [data-slot="${slot}"]`).getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator(`#stage [data-slot="${slot}"]`).evaluate((layer) => getComputedStyle(layer).opacity), "1");
      assert.equal(await page.locator('#stage [data-active="false"]').evaluate((layer) => getComputedStyle(layer).visibility), "hidden");
    };
    const contained = async () => {
      assert.ok(await page.locator('#stage [data-active="true"] .judge-visual:not([hidden])').evaluate((media) => {
        const { top, bottom, left, right } = media.getBoundingClientRect();
        return getComputedStyle(media).objectFit === "contain" && top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth;
      }));
    };
    await assertActive("A");
    await contained();
    // Mark the current nodes so even a same-URL replacement fails the identity check.
    await page.locator("#stage video").evaluateAll((videos) => videos.forEach((video) => { video.dataset.preloaded = video.currentSrc; }));
    await page.getByRole("group", { name: "Active candidate" }).getByRole("button", { name: "B", exact: true }).click();
    await assertActive("B");
    await page.keyboard.press("ArrowLeft");
    await assertActive("A");
    await page.keyboard.press("ArrowRight");
    await assertActive("B");
    await page.locator("#stage").focus();
    await page.keyboard.press("Tab");
    await assertActive("A");
    await page.keyboard.press("Space");
    await assertActive("B");
    if (width === 390) {
      const cdp = await page.context().newCDPSession(page);
      const swipe = async (x, y) => {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 200, y: 380 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      };
      await swipe(144, 386);
      await assertActive("A");
      await swipe(200, 470);
      await assertActive("A");
      assert.ok(await page.locator("#legend").isVisible());
      await cdp.detach();
    }
    assert.ok(await page.locator("#stage video").evaluateAll((videos) =>
      videos.every((video) => video.dataset.preloaded === video.currentSrc && video.videoWidth > 0)));
    await contained();

    const voteButtons = page.locator("#legend button");
    assert.deepEqual(await voteButtons.allTextContents(), ["A++", "A", "Weak", "B", "B++"]);
    assert.equal(new Set(await voteButtons.evaluateAll((elements) => elements.map((button) => button.getBoundingClientRect().y))).size, 1);
    assert.equal(await page.getByRole("button", { name: /\b(left|right)\b/i }).count(), 0);

    const more = page.getByRole("button", { name: "More actions" });
    const menu = page.locator("#judge-menu");
    await more.click();
    for (const name of ["Tie (Equal)", "Undo", "Skip", "Add Note…", "View Rank", "Zoom", "Hide UI", "? Keyboard shortcuts"]) {
      assert.ok(await menu.getByRole(name === "View Rank" ? "link" : "button", { name, exact: true }).isVisible(), name);
    }
    await menu.getByRole("button", { name: "Hide UI" }).click();
    assert.ok(await page.locator("#legend").isHidden());
    await contained();
    await page.locator("#stage").click();
    assert.ok(await page.locator("#legend").isVisible());

    await page.getByRole("button", { name: "Video", exact: true }).click();
    await page.keyboard.press("z");
    const dialog = page.locator("#lightbox");
    await dialog.waitFor();
    assert.equal(await dialog.locator("video[controls]:not([muted])").count(), 1);
    assert.ok(await dialog.getByRole("group", { name: "Walkthrough playback" }).isVisible());
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Desktop", exact: true }).click();
    await contained();
    await page.getByRole("button", { name: /Switch to Mobile/ }).click();
    await page.waitForFunction(() => [...document.querySelectorAll("#stage .card img:not([hidden])")].every(
      (img) => img.naturalWidth && img.currentSrc.includes("mobile.webp")));
    await contained();
    await fullViewport();

    for (let n = 1; n <= 2; n++) {
      const pair = await cards.evaluateAll((elements) => elements.map((node) => node.dataset.item));
      assert.equal(pair.length, 2);
      assert.ok(pair.every((item) => candidates.some((candidate) => candidate.id === item)));
      await page.keyboard.press("ArrowRight");
      await assertActive("B");
      const response = page.waitForResponse((response) => response.url().endsWith(`${lens}/votes`));
      if (n === 1) await page.getByRole("button", { name: "Clear A", exact: true }).click();
      else await page.keyboard.press("1");
      const vote = await response;
      assert.equal(vote.status(), 201);
      const { outcome, conviction, left, right } = vote.request().postDataJSON();
      assert.deepEqual({ outcome, conviction, left, right }, { outcome: "left", conviction: "clear", left: pair[0], right: pair[1] });
      await page.locator("#progress-line").filter({ hasText: `${n}/8` }).waitFor();
      await assertActive("A");
      assert.equal(new URL(page.url()).pathname, `/app/judge/${id}/default`);
    }
    await more.click();
    await menu.getByRole("link", { name: "View Rank" }).click();
    assert.ok(await page.locator("#bar").isVisible());
    await page.getByText("Live Elo").waitFor();
    assert.equal(new URL(page.url()).pathname, `/app/rank/${id}/default`);
    assert.equal(await page.locator(".board tbody tr").count(), 5);
    assert.equal(await page.locator(".rank-cost").first().innerText(), "$0.19");
    assert.match(await page.locator(".rank-provenance").first().innerText(), /anthropic · claude-fable/);
    const ratings = (await page.locator(".rating-cell .num").allTextContents()).map(Number);
    assert.ok(ratings[0] > 1500);
    assert.deepEqual(ratings, ratings.toSorted((a, b) => b - a));
    assert.equal(await page.getByRole("link", { name: "Open preview" }).count(), 5);
    const winner = page.locator(".board tbody tr").first();
    const winnerId = await winner.getAttribute("data-item");
    const winnerRow = page.locator(`[data-item="${winnerId}"]`);
    const status = winnerRow.getByRole("combobox", { name: "Promotion status", exact: false });
    await winnerRow.getByRole("status").filter({ hasText: "Round Winner · Evolve" }).waitFor();
    await status.selectOption("ship_ready");
    await winnerRow.getByRole("status").filter({ hasText: "Ship-Ready ✓" }).waitFor();
    await page.reload();
    await winnerRow.getByRole("status").filter({ hasText: "Ship-Ready ✓" }).waitFor();
    assert.equal(await status.inputValue(), "ship_ready");
    assert.equal((await post(`${deck}/items/${winnerId}/promotion`, { status: null })).status, 200);
    await noOverflow();
    await page.goto(server.url + "/app/judge/names/product-name");
    const textCandidate = page.locator('#stage [data-active="true"] .judge-text');
    await textCandidate.waitFor();
    await fullViewport();
    await assertActive("A");
    await page.keyboard.press("b");
    await assertActive("B");
    assert.ok(await textCandidate.isVisible());
    assert.deepEqual(errors, []);
    await page.close();
    for (let n = 0; n < 2; n++) assert.equal((await post(`${lens}/undo`, {})).status, 200);
  }
  assert.ok(ranged.length > 0, "Chrome streamed the walkthrough through ranged media responses");
});

test("visual live-code ingest requires passing reports even for a single candidate", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const send = async (path, body) => {
    const response = await handle(new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", "X-Verdict-Skip-Playability-Gate": "true" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const path = `${deck}/items`;
  assert.equal((await send(lists, { ...input, kind: "visual" })).status, 201);
  const proof = { passed: true, checked_at: new Date().toISOString(), images_checked: 2, broken_images: 0,
    console_errors: 0, page_errors: 0, interactive_checks_passed: 2, desktop_overflow_px: 0, mobile_overflow_px: 0 };
  const live = { ...candidates[0], candidate_kind: "live_code", liveUrl: `${host}/study-0/index.html` };
  for (const [field, value] of Object.entries({
    passed: false, checked_at: "", images_checked: -1, broken_images: 1, console_errors: 1, page_errors: 1,
    interactive_checks_passed: 0, desktop_overflow_px: 1, mobile_overflow_px: "0",
  })) {
    const result = await send(path, { candidates: [live, { ...live, id: "invalid", playability_proof: { ...proof, [field]: value } }],
      allow_partial: true, skip_playability_gate: true });
    assert.equal(result.status, 422);
    assert.equal(result.data.error, "playability_gate_failed");
    assert.equal(result.data.details.length, 2);
    assert.match(result.data.details[1].problems.join(" "), new RegExp(field));
  }
  const inferred = await send(path, { ...live, candidate_kind: undefined });
  assert.equal(inferred.data.error, "playability_gate_failed");
  assert.deepEqual((await send(deck)).data.items, []);
  assert.equal((await send(path, { ...live, playability_proof: proof })).status, 201);
  assert.equal((await send(deck)).data.items.length, 1);
});

test("legacy flagged visual decks judge any lens with two or more active candidates", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const send = async (path, body) => {
    const response = await handle(new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    assert.ok(response.ok, `${path} returned ${response.status}`);
    return response.json();
  };
  for (const size of [2, 3, 4, 5, 10]) {
    const listId = `pitch-${size}`;
    const listPath = `${lists}/${listId}`;
    const lensPath = `${listPath}/lenses/default`;
    const added = Array.from({ length: size }, (_, i) => ({
      id: `clip-${i}`, media: { video: `${host}/clip-${i}.mp4` },
    }));
    await send(lists, { ...input, id: listId });
    await env.DB.prepare("UPDATE lists SET visual_candidate_gates = 1 WHERE id = ?").bind(listId).run();
    await send(`${listPath}/items`, added[0]);
    assert.equal((await send(`${lensPath}/next`)).pair, null);
    await send(`${listPath}/items`, { candidates: added.slice(1) });
    assert.equal((await send(listPath)).items.length, size);
    const queue = (await send("/api/decks")).decks;
    assert.equal(queue.find((row) => row.list === listId).entries, size);
    assert.ok((await send(`${lensPath}/pair`)).pair);
    let next = await send(`/api/decks/${listId}/default/next`);
    const capacity = size * (size - 1) / 2;
    assert.ok(next.progress.round.target <= capacity);
    const pairs = new Set();
    while (next.pair) {
      const { left, right } = next.pair;
      assert.match(left.media.video, /^\/api\/media\?url=/);
      const key = [left.id, right.id].sort().join("/");
      assert.ok(!pairs.has(key), `pair ${key} repeated`);
      pairs.add(key);
      ({ next } = await send(`${lensPath}/votes`, { left: left.id, right: right.id, outcome: "tie" }));
    }
    assert.equal(next.exhausted, true);
    assert.equal(pairs.size, capacity);
  }
});

test("Chrome plays a legacy video-only comparison with sound and pauses clips when switching or leaving", async (t) => {
  const assets = assetsFromDir(fileURLToPath(new URL("../testdata/", import.meta.url)).replace(/\/$/, ""));
  const server = await startServer({ port: 0, vars: {
    MEDIA_FETCH: (_url, init) => assets.fetch(new Request("https://local.test/walkthrough-with-audio.mp4", { headers: init.headers })),
  } });
  let browser;
  t.after(async () => { await browser?.close(); await server.close(); });
  const post = (path, body) => fetch(server.url + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const listId = "sp-pitch-videos";
  assert.equal((await post(lists, { id: listId, title: "Pitch videos" })).status, 201);
  await server.env.DB.prepare("UPDATE lists SET visual_candidate_gates = 1 WHERE id = ?").bind(listId).run();
  assert.equal((await post(`${lists}/${listId}/items`, {
    candidates: candidates.slice(0, 3).map(({ id, media }) => ({ id, media: { video: media.video } })),
  })).status, 201);
  browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--autoplay-policy=document-user-activation-required"] });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${server.url}/app/judge/${listId}/default`);
  await page.locator("#progress-line").filter({ hasText: /^0\/3$/ }).waitFor();
  assert.equal(await page.locator("#stage img").count(), 0);
  const clip = (slot) => page.locator(`#stage [data-slot="${slot}"] video`);
  const a = clip("A");
  const b = clip("B");
  const link = page.getByRole("link", { name: "Open video in new tab", exact: true });
  const assertLink = async (slot) => {
    const id = await page.locator(`#stage [data-slot="${slot}"]`).getAttribute("data-item");
    const src = `/api/media?url=${encodeURIComponent(candidates.find((candidate) => candidate.id === id).media.video)}`;
    assert.equal(await clip(slot).getAttribute("src"), src);
    assert.equal(await link.getAttribute("href"), src);
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
    return src;
  };
  await page.waitForFunction(() => [...document.querySelectorAll("#stage video[controls]")]
    .filter((video) => video.readyState >= video.HAVE_CURRENT_DATA).length === 2);
  for (const video of [a, b]) {
    assert.deepEqual(await video.evaluate((node) => [node.controls, node.muted, node.defaultMuted, node.paused]),
      [true, false, false, true]);
  }
  await assertLink("A");
  await page.getByRole("button", { name: "Play walkthrough" }).click();
  const waitForSound = (slot) => page.waitForFunction((slot) => {
    const video = document.querySelector(`#stage [data-slot="${slot}"] video`);
    return !video.paused && !video.muted && video.volume > 0 && video.currentTime > 0 && video.webkitAudioDecodedByteCount > 0;
  }, slot);
  await waitForSound("A");
  await a.focus();
  await page.keyboard.press("Space");
  assert.equal(await a.evaluate((video) => video.paused), true);
  await a.evaluate((video) => { video.muted = true; });
  await page.keyboard.press("Space");
  await waitForSound("A");
  await a.evaluate((video) => { video.muted = true; });
  const slots = page.getByRole("group", { name: "Active candidate" });
  await slots.getByRole("button", { name: "B", exact: true }).click();
  assert.equal(await a.evaluate((video) => video.paused), true);
  await waitForSound("B");
  const bSrc = await assertLink("B");
  const opened = page.context().waitForEvent("page");
  await link.click();
  const raw = await opened;
  await raw.waitForURL(new URL(bSrc, server.url).href);
  await raw.waitForFunction(() => document.querySelector("video")?.videoWidth > 0);
  assert.equal(await raw.evaluate(() => window.opener), null);
  await raw.close();
  assert.equal(await b.evaluate((video) => video.paused), true);
  await slots.getByRole("button", { name: "A", exact: true }).click();
  await waitForSound("A");
  assert.equal(await b.evaluate((video) => video.paused), true);
  const playing = await a.elementHandle();
  await page.getByRole("link", { name: "Back to Decks" }).click();
  assert.deepEqual(await playing.evaluate((video) => [video.paused, video.isConnected]), [true, false]);
  await page.locator(`[data-deck="${listId}/default"]`).getByRole("link", { name: "Judge" }).waitFor();
});
