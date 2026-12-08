import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { handle } from "../src/app.mjs";
import { D1Database } from "../src/d1-sqlite.mjs";
import { createEnv, startServer } from "../src/dev-server.mjs";
import { pairKey } from "../src/elo.mjs";

const title = "Timeless hero references";
const id = "hero-reference";
const list = `/api/lists/${id}`;
const lens = `${list}/lenses/default`;
const deck = `/api/decks/${encodeURIComponent(`${id}/default`)}`;
const origin = "https://verdict.example.test";
const candidates = (...ids) => ({ candidates: ids.map((id) => ({
  id, title: `Hero study ${id}`, body: "A restrained composition with deliberate spacing.",
})) });

function client(t) {
  const env = createEnv();
  t.after(() => env.DB.close());
  return async (path, method = "GET", body, headers = {}) => {
    const response = await handle(new Request(origin + path, {
      method,
      headers: { "Content-Type": "application/json", Origin: origin, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    return { status: response.status, data: await response.json() };
  };
}

test("cadence migration defaults existing decks to finite and preserves their vote log", async (t) => {
  const db = new D1Database();
  t.after(() => db.close());
  const migrations = new URL("../migrations/", import.meta.url);
  const files = readdirSync(migrations).sort();
  const cadence = files.indexOf("0016_deck_cadence.sql");
  assert.ok(cadence > 0);
  for (const file of files.slice(0, cadence)) await db.exec(readFileSync(new URL(file, migrations), "utf8"));
  // The companies deck and its aesthetic lens already exist before migration 0016.
  await db.prepare(`INSERT INTO votes (list_id, lens_id, judge, kind, left_id, right_id, outcome, created_at)
    VALUES ('companies', 'aesthetic', 'local-judge', 'vote', 'flexport', 'peregrine', 'tie', '2026-12-01T00:00:00Z')`).run();
  const votes = db.prepare("SELECT * FROM votes WHERE list_id = 'companies'");
  const before = (await votes.all()).results;
  await db.exec(readFileSync(new URL(files[cadence], migrations), "utf8"));
  assert.deepEqual((await db.prepare("SELECT DISTINCT cadence FROM lists").all()).results, [{ cadence: "finite" }]);
  assert.equal(before.length, 1);
  assert.deepEqual((await votes.all()).results, before);
  const response = await handle(new Request(origin + "/api/decks/companies/aesthetic/next"), { DB: db });
  const next = await response.json();
  assert.equal(response.status, 200);
  assert.equal(next.cadence, "finite");
  assert.equal(next.progress.round.judged, 1);
});

test("deck cadence is validated, defaults to finite, and can be patched without changing deck identity", async (t) => {
  const send = client(t);
  for (const cadence of ["", "Forever", "forever ", null, 0, true, [], {}]) {
    assert.equal((await send("/api/decks", "POST", { id, title, cadence })).status, 400);
  }
  const created = await send("/api/decks", "POST", { id, title, cadence: "forever" });
  assert.equal(created.status, 201);
  assert.equal(created.data.id, `${id}/default`);
  assert.equal(created.data.cadence, "forever");
  assert.deepEqual((await send(deck)).data, created.data);
  assert.deepEqual((await send(`/api/decks/${id}`)).data, created.data);
  assert.ok((await send("/api/decks")).data.decks.every((row) => ["finite", "forever"].includes(row.cadence)));
  const duels = (await send("/api/duels")).data.duels;
  assert.ok(duels.length && duels.every((duel) => duel.cadence === "finite"));
  assert.equal((await send(deck, "PATCH", { cadence: "FOREVER" })).status, 400);
  assert.equal((await send(deck, "PATCH", { cadence: null })).status, 400);
  assert.equal((await send(deck, "PATCH", { cadence: "finite" }, { Origin: "https://other.example.test" })).status, 403);
  assert.equal((await send(deck, "PATCH", {})).data.cadence, "forever");
  assert.equal((await send(deck, "PATCH", { cadence: "finite" })).data.cadence, "finite");
  assert.equal((await send(deck)).data.cadence, "finite");
  assert.equal((await send("/api/decks", "POST", { title: "Footer sprint" })).data.cadence, "finite");
});

test("Forever next continues past the sweep and switches back to unseen pairs when a reference arrives", async (t) => {
  const send = client(t);
  await send("/api/decks", "POST", { id, title, cadence: "forever" });
  const nextPath = `${deck}/next`;
  const empty = (await send(nextPath)).data;
  assert.equal(empty.pair, null);
  assert.equal(empty.candidate_count, 0);
  assert.equal(empty.revisiting, false);
  assert.equal((await send(`${list}/items`, "POST", candidates("a", "b", "c"))).status, 201);

  const seen = new Set();
  let previous;
  let next = (await send(nextPath)).data;
  for (let index = 0; index < 12; index++) {
    assert.equal(next.cadence, "forever");
    assert.equal(next.total_votes, index);
    assert.equal(next.candidate_count, 3);
    assert.equal(next.revisiting, index >= 3);
    assert.equal(next.progress.round.complete, false);
    const { left, right } = next.pair;
    const key = pairKey(left.id, right.id);
    assert.notEqual(key, previous);
    if (index < 3) assert.ok(!seen.has(key));
    seen.add(key);
    previous = key;
    const recorded = await send(`${lens}/votes`, "POST", { left: left.id, right: right.id, outcome: "tie" });
    assert.equal(recorded.status, 201);
    next = (await send(nextPath)).data;
    assert.deepEqual(recorded.data.next.pair, next.pair);
  }

  assert.equal((await send(`${list}/items`, "POST", candidates("fresh"))).status, 201);
  const added = (await send(nextPath)).data;
  assert.equal(added.candidate_count, 4);
  assert.equal(added.total_votes, 12);
  assert.equal(added.revisiting, false);
  assert.ok([added.pair.left.id, added.pair.right.id].includes("fresh"));
  const skipped = (await send(`${nextPath}?skip=${added.pair.right.id}~${added.pair.left.id}`)).data;
  assert.notEqual(pairKey(skipped.pair.left.id, skipped.pair.right.id), pairKey(added.pair.left.id, added.pair.right.id));
  const undone = await send(`${lens}/undo`, "POST", {});
  assert.equal(undone.data.progress.cadence, "forever");
  assert.equal((await send(nextPath)).data.total_votes, 11);
});

for (const n of [3, 4, 5, 6]) {
  test(`finite next exhausts all ${n}-item pairs across lens and deck routes`, async (t) => {
    const send = client(t);
    await send("/api/lists", "POST", { id, title, kind: "text" });
    assert.equal((await send(`${list}/items`, "POST", candidates(...Array.from({ length: n }, (_, i) => `entry-${i}`)))).status, 201);
    const total = n * (n - 1) / 2;
    const target = Math.min(total, Math.ceil(n * 1.5));
    const seen = new Set();
    for (let index = 0; index <= total; index++) {
      const { status, data: next } = await send(`${deck}/next`);
      assert.equal(status, 200);
      assert.deepEqual(next, (await send(`${lens}/pair`)).data);
      assert.equal(next.cadence, "finite");
      assert.equal(next.progress.round.target, target);
      assert.equal(next.progress.round.complete, index >= target);
      assert.equal(next.progress.round.judged, index);
      assert.equal(next.progress.pairs.remaining, total - index);
      assert.equal(next.progress.settled, index === total);
      assert.equal(next.exhausted, index === total);
      assert.equal(Object.hasOwn(next, "revisiting"), false);
      if (index === total) {
        assert.equal(next.pair, null);
        assert.equal(next.empty, "All unique pairs judged.");
      } else {
        const { left, right } = next.pair;
        const key = pairKey(left.id, right.id);
        assert.ok(!seen.has(key), "unordered pair must be new");
        seen.add(key);
        const { status, data } = await send(`${lens}/votes`, "POST", { left: right.id, right: left.id, outcome: "tie" });
        assert.equal(status, 201);
        assert.deepEqual(data.next.pair, (await send(`${lens}/next`)).data.pair);
      }
    }
    assert.equal(seen.size, total);
    const otherJudge = (await send(`${lens}/next`, "GET", undefined, { "Cf-Access-Authenticated-User-Email": "other-judge" })).data;
    assert.equal(otherJudge.progress.round.judged, 0);
    assert.ok(otherJudge.pair);
    const undo = await send(`${lens}/undo`, "POST", {});
    const next = (await send(`${lens}/next`)).data;
    assert.equal(next.exhausted, true);
    assert.equal(next.pair, null);
    assert.equal(next.progress.round.judged, total - 1);
    assert.ok(seen.has(pairKey(undo.data.restored.left.id, undo.data.restored.right.id)));
  });
}

test("Chrome shows the Forever badge and keeps mobile judging full-viewport past a finite round", async (t) => {
  const server = await startServer({ port: 0 });
  let browser;
  t.after(async () => { await browser?.close(); await server.close(); });
  const post = (path, body) => fetch(server.url + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await post("/api/decks", { id, title, cadence: "forever" })).status, 201);
  assert.equal((await post(`${list}/items`, candidates("a", "b", "c"))).status, 201);
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(10000);
  await page.goto(server.url + "/app");
  const card = page.locator(`[data-deck="${id}/default"]`);
  await card.getByText("Forever", { exact: true }).waitFor();
  await card.getByRole("link", { name: "Judge" }).click();
  const progress = page.locator("#progress-line");
  await progress.filter({ hasText: /^0 votes · ∞$/ }).waitFor();
  for (let count = 1; count <= 6; count++) {
    const faces = page.locator("#stage .card");
    const previous = (await faces.evaluateAll((layers) => layers.map((layer) => layer.dataset.item))).sort();
    await page.getByRole("group", { name: "Active candidate" }).getByRole("button", { name: "B", exact: true }).click();
    assert.equal(await page.locator('#stage [data-active="true"]').getAttribute("data-slot"), "B");
    await page.locator("#legend button").first().click();
    await progress.filter({ hasText: `${count} ${count === 1 ? "vote" : "votes"} · ∞` }).waitFor();
    assert.notDeepEqual((await faces.evaluateAll((layers) => layers.map((layer) => layer.dataset.item))).sort(), previous);
    assert.ok(await page.locator("#legend").isVisible());
    assert.equal((await page.locator("#stage").boundingBox()).height, 844);
    assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth,
      document.documentElement.scrollHeight - innerHeight]), [0, 0]);
  }
});
