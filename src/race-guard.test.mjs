// node --test src/race-guard.test.mjs — proves stale in-flight vote, pair, and leaderboard responses never clobber a newly selected deck.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { startServer } from "./dev-server.mjs";
import { SEED_LISTS } from "./seed.mjs";

const COMPANY_IDS = new Set(SEED_LISTS.lists.find((l) => l.id === "companies").items.map((item) => item.id));

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

test("stale in-flight vote response from Deck A never clobbers Deck B after switching decks", async (t) => {
  const srv = await startServer({ port: 0 });
  let browser;
  t.after(async () => {
    if (browser) await browser.close();
    await srv.close();
  });
  browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--no-first-run", "--no-default-browser-check"] });

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const namesList = await (await fetch(`${srv.url}/api/lists/names`)).json();
  const nameIds = new Set(namesList.items.map((i) => i.id));
  const namesQuestion = "Which is better?";

  // Hold the vote response for Deck A (companies) until after Deck B (names) is active.
  const voteStarted = deferred();
  const releaseVote = deferred();
  let voteStatus = null;

  await page.route("**/api/lists/companies/lenses/aesthetic/votes", async (route) => {
    const response = await route.fetch();
    voteStatus = response.status();
    voteStarted.resolve();
    await releaseVote.promise;
    await route.fulfill({ response });
  });

  await page.goto(`${srv.url}/app/judge/companies/aesthetic`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelectorAll("#stage .card").length === 2);

  const beforeIds = await page.$$eval("#stage .card", (els) => els.map((e) => e.dataset.item));
  assert.ok(beforeIds.every((id) => COMPANY_IDS.has(id)), `initial cards are companies: ${beforeIds}`);

  // Cast a vote on Deck A (companies) — response is held in-flight.
  await page.getByRole("button", { name: /Clear A/ }).click();
  await voteStarted.promise;
  assert.equal(voteStatus, 201, "Deck A vote succeeded on the server with HTTP 201");

  // Immediately switch to List B (names) while List A's vote response is still pending.
  await page.getByRole("link", { name: "Back to Decks" }).click();
  await page.locator('.deck-card[data-deck="names/product-name"] .deck-link').click();
  await page.waitForFunction(() => location.pathname === "/app/judge/names/product-name");
  await page.waitForFunction(
    (validIds) => {
      const cards = [...document.querySelectorAll("#stage .card")];
      return cards.length === 2 && cards.every((c) => validIds.includes(c.dataset.item));
    },
    [...nameIds],
  );
  await page.waitForTimeout(160);

  const listBCardsBeforeRelease = await page.$$eval("#stage .card", (els) => els.map((e) => e.dataset.item));
  assert.ok(listBCardsBeforeRelease.every((id) => nameIds.has(id)), `List B cards loaded: ${listBCardsBeforeRelease}`);

  // Now release List A's stale HTTP 201 vote response (which carries List A's next pair).
  releaseVote.resolve();
  await page.waitForTimeout(300);

  // List B's URL, question, and comparison cards must NOT be clobbered by List A's stale response.
  assert.equal(new URL(page.url()).pathname, "/app/judge/names/product-name");
  assert.equal(await page.textContent("#question"), namesQuestion);
  const listBCardsAfterRelease = await page.$$eval("#stage .card", (els) => els.map((e) => e.dataset.item));
  assert.deepEqual(listBCardsAfterRelease, listBCardsBeforeRelease, "stale List A vote response did not replace List B cards");
  assert.ok(listBCardsAfterRelease.every((id) => nameIds.has(id) && !COMPANY_IDS.has(id)));

  // List B must still accept votes cleanly (inFlight/locked not stuck by List A).
  await page.getByRole("button", { name: /Clear A/ }).click();
  await page.waitForFunction(
    (prevKey) => {
      const cards = [...document.querySelectorAll("#stage .card")];
      return cards.length === 2 && cards.map((c) => c.dataset.item).join("~") !== prevKey;
    },
    listBCardsAfterRelease.join("~"),
  );
  const nextNamesCards = await page.$$eval("#stage .card", (els) => els.map((e) => e.dataset.item));
  assert.ok(nextNamesCards.every((id) => nameIds.has(id)), `voting on List B advances cleanly: ${nextNamesCards}`);
  assert.deepEqual(errors, []);
});

test("stale in-flight pair and rank fetches never clobber a newly selected view", async (t) => {
  const srv = await startServer({ port: 0 });
  let browser;
  t.after(async () => {
    if (browser) await browser.close();
    await srv.close();
  });
  browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--no-first-run", "--no-default-browser-check"] });

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const refsList = await (await fetch(`${srv.url}/api/lists/references`)).json();
  const refIds = new Set(refsList.items.map((i) => i.id));

  // 1. Stale pair fetch race
  const pairStarted = deferred();
  const releasePair = deferred();
  await page.route("**/api/lists/companies/lenses/work/pair", async (route) => {
    const response = await route.fetch();
    pairStarted.resolve();
    await releasePair.promise;
    await route.fulfill({ response });
  });

  await page.goto(`${srv.url}/app/judge/companies/aesthetic`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelectorAll("#stage .card").length === 2);

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByLabel("Judging lens").selectOption("work");
  await pairStarted.promise;

  await page.getByRole("link", { name: "Back to Decks" }).click();
  await page.locator('.deck-card[data-deck="references/editorial"] .deck-link').click();
  await page.waitForFunction(() => location.pathname === "/app/judge/references/editorial");
  await page.waitForFunction(
    (validIds) => {
      const cards = [...document.querySelectorAll("#stage .card")];
      return cards.length === 2 && cards.every((c) => validIds.includes(c.dataset.item));
    },
    [...refIds],
  );
  const refCardsBefore = await page.$$eval("#stage .card", (els) => els.map((e) => e.dataset.item));

  releasePair.resolve();
  await page.waitForTimeout(250);

  assert.equal(new URL(page.url()).pathname, "/app/judge/references/editorial");
  const refCardsAfter = await page.$$eval("#stage .card", (els) => els.map((e) => e.dataset.item));
  assert.deepEqual(refCardsAfter, refCardsBefore, "stale companies/work pair did not clobber references/editorial");

  // 2. Stale leaderboard fetch race
  const boardStarted = deferred();
  const releaseBoard = deferred();
  await page.route("**/api/lists/companies/lenses/aesthetic/rank*", async (route) => {
    const response = await route.fetch();
    boardStarted.resolve();
    await releaseBoard.promise;
    await route.fulfill({ response });
  });

  await page.goto(`${srv.url}/app/rank/companies/aesthetic`, { waitUntil: "domcontentloaded" });
  await boardStarted.promise;

  await page.click('[data-deck-tab="names/product-name"]');
  await page.waitForFunction(() => location.pathname === "/app/rank/names/product-name");
  await page.waitForFunction(() => /Misty Step naming atlas/.test(document.querySelector("table.board caption")?.textContent ?? ""));

  releaseBoard.resolve();
  await page.waitForTimeout(250);

  assert.equal(new URL(page.url()).pathname, "/app/rank/names/product-name");
  assert.match(await page.textContent("table.board caption"), /Misty Step naming atlas/);
  assert.deepEqual(errors, []);
});
