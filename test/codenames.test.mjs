import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { handle, isLivePageUrl } from "../src/app.mjs";
import { ADJECTIVES, CODENAME_SPACE, NOUNS, codenameFor, codenamesForDeck } from "../src/codename.mjs";
import { assetsFromDir, createEnv, startServer } from "../src/dev-server.mjs";
import { scanProvenance } from "../src/science/blind.mjs";

const builders = ["linen", "juice", "tryjuice", "chatgpt", "agy", "evoke", "cursor", "copilot", "arm", "gen", "generation"];

test("codename word lists are 64 × 64 distinct words with no model, vendor, engine or generation term", () => {
  assert.equal(ADJECTIVES.length, 64);
  assert.equal(NOUNS.length, 64);
  assert.equal(new Set([...ADJECTIVES, ...NOUNS]).size, 128);
  assert.equal(CODENAME_SPACE, 4096);
  for (const word of [...ADJECTIVES, ...NOUNS]) {
    assert.match(word, /^[A-Z][a-z]{2,7}$/, word);
    assert.deepEqual(scanProvenance(word, builders), [], word);
  }
});

test("codenames are deterministic, unique within a deck, and resolve collisions without moving other names", () => {
  const ids = Array.from({ length: 400 }, (_, i) => `item-${i}`);
  const names = codenamesForDeck("deck", ids);
  assert.equal(names.size, 400);
  assert.equal(new Set(names.values()).size, 400);
  assert.deepEqual([...codenamesForDeck("deck", [...ids].reverse())].sort(), [...names].sort());
  for (const name of names.values()) assert.match(name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);

  // item-4 and item-73 hash to the same slot in this deck. The first id in sort order keeps the name; the other probes on.
  assert.equal(codenameFor("deck", "item-4"), codenameFor("deck", "item-73"));
  assert.equal(names.get("item-4"), codenameFor("deck", "item-4"));
  assert.notEqual(names.get("item-73"), names.get("item-4"));
  assert.deepEqual(codenamesForDeck("deck", ["item-73", "item-4"]), new Map([["item-4", names.get("item-4")], ["item-73", names.get("item-73")]]));
  const uncontested = ids.filter((id) => names.get(id) === codenameFor("deck", id));
  assert.ok(uncontested.length > 350);

  // The deck id is part of the hash, so the same candidate id reads differently in another deck.
  const other = codenamesForDeck("another-deck", ids);
  assert.ok(ids.filter((id) => other.get(id) === names.get(id)).length < 5);

  // A deck larger than the name space still gets unique, speakable names.
  const huge = codenamesForDeck("deck", Array.from({ length: CODENAME_SPACE + 40 }, (_, i) => `c${i}`));
  assert.equal(new Set(huge.values()).size, CODENAME_SPACE + 40);
});

test("codenames carry nothing from the candidate's id, model, arm or generation", () => {
  const ids = ["claude-fable-arm-a-gen2", "gpt-5-arm-b-gen3", "gemini-arm-c", "codex-survivor", "linen-wildcard"];
  for (const name of codenamesForDeck("openai-vs-anthropic-gen2", ids).values()) {
    assert.deepEqual(scanProvenance(name, [...builders, ...ids, "Gen 2", "Gen 3", "survivor", "wildcard"]), [], name);
    assert.doesNotMatch(name, /\d/);
  }
});

const origin = "https://verdict.example.test";
const host = "https://artifacts.mistystep.io/a";
const deck = "/api/lists/landing-gen2";
const lens = `${deck}/lenses/default`;

/** A blind deck whose items were stored before blind ingest existed: no meta.blind, provenance alongside. */
async function legacyDeck(t, env = createEnv()) {
  if (t) t.after(() => env.DB.close());
  const send = async (path, body) => {
    const response = await handle(new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    assert.ok(response.ok, `${path} ${response.status}`);
    return response.json();
  };
  await send("/api/lists", { kind: "text", title: "Landing gen2", question: "Which landing page earns the click?" });
  const stored = {
    "arm-a": { media: { desktop: `${host}/landing-gen2/arm-a/desktop.png`, preview_url: `${host}/landing-gen2/arm-a/index.html` },
      provenance: { engine: "anthropic", model: "claude-fable", label: "Builder One" } },
    "arm-b": { media: { desktop: `${host}/landing-gen2/arm-b/desktop.png`, preview_url: "https://landing-b.example.test/" },
      provenance: { engine: "openai", model: "gpt-5", label: "Builder Two" } },
    "arm-c": { media: { desktop: `${host}/landing-gen2/arm-c/desktop.png`, preview_url: "https://claude-fable.example.test/landing" },
      provenance: { engine: "anthropic", model: "claude-fable", label: "Builder Three" } },
    "arm-d": { media: { desktop: `${host}/landing-gen2/arm-d/desktop.png`, preview_url: "https://builder-one.example.test/landing" } },
    "arm-e": { media: { desktop: `${host}/landing-gen2/arm-e/desktop.png` } },
    "arm-f": { media: { desktop: `${host}/landing-gen2/arm-f/desktop.png`, preview_url: `${host}/landing-gen2/arm-f/hero.png` } },
    "arm-g": { media: { desktop: `${host}/landing-gen2/arm-g/desktop.png` }, candidate_kind: "live_code" },
  };
  const insert = env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, position, meta, created_at)
    VALUES ('landing-gen2', ?, ?, 'image', '', ?, ?, '2026-12-01T00:00:00.000Z')`);
  let position = 0;
  for (const [id, meta] of Object.entries(stored)) await insert.bind(id, `Landing ${id}`, position++, JSON.stringify(meta)).run();
  return { send, stored };
}

const expected = {
  "arm-a": ["live_code", `${host}/landing-gen2/arm-a/index.html`],
  "arm-b": ["live_code", "https://landing-b.example.test/"],
  // Live code whose address names a model or a declared builder: labelled, but not openable while blind.
  "arm-c": ["live_code", undefined],
  "arm-d": ["live_code", undefined],
  "arm-e": ["visual_concept", undefined],
  // A preview that is only a screenshot is a visual concept, not a page to open.
  "arm-f": ["visual_concept", `/api/media?url=${encodeURIComponent(`${host}/landing-gen2/arm-f/hero.png`)}`],
  "arm-g": ["live_code", undefined],
};

test("blind next, vote, undo and list responses expose codename, candidate_kind and a provenance-safe preview_url", async (t) => {
  const { send } = await legacyDeck(t);
  const names = codenamesForDeck("landing-gen2", Object.keys(expected));
  const seen = new Set();
  const check = (card) => {
    seen.add(card.id);
    assert.equal(card.title, "Visual candidate");
    assert.equal(card.codename, names.get(card.id));
    assert.deepEqual([card.candidate_kind, card.media.preview_url], expected[card.id], card.id);
    assert.doesNotMatch(JSON.stringify(card), /provenance|anthropic|openai|claude|gpt|Builder|builder-one/);
  };
  const list = await send(deck);
  assert.equal(list.items.length, 7);
  list.items.forEach(check);
  assert.equal(seen.size, 7);
  assert.ok(list.items.every((item) => !item.meta));

  let { pair } = await send(`${lens}/next`);
  for (let i = 0; i < 6 && pair; i++) {
    check(pair.left);
    check(pair.right);
    assert.notEqual(pair.left.codename, pair.right.codename);
    ({ next: { pair } } = await send(`${lens}/votes`, { left: pair.left.id, right: pair.right.id, outcome: "left", conviction: "clear" }));
  }
  const undo = await send(`${lens}/undo`, {});
  check(undo.restored.left);
  check(undo.restored.right);
  check((await send("/api/decks/landing-gen2/default/next")).pair.left);
});

test("rank rows expose codename and candidate_kind, and withhold a leaking preview_url until the judge has voted", async (t) => {
  const { send, stored } = await legacyDeck(t);
  const names = codenamesForDeck("landing-gen2", Object.keys(expected));
  const before = (await send(`${lens}/rank`)).rows;
  assert.equal(before.length, 7);
  for (const row of before) {
    assert.equal(row.codename, names.get(row.id));
    assert.deepEqual([row.candidate_kind, row.media.preview_url], expected[row.id], row.id);
    assert.doesNotMatch(JSON.stringify(row.media), /claude|builder-one/);
  }
  await send(`${lens}/votes`, { left: "arm-a", right: "arm-b", outcome: "left", conviction: "clear" });
  const after = Object.fromEntries((await send(`${lens}/rank`)).rows.map((row) => [row.id, row]));
  for (const id of Object.keys(expected)) {
    assert.equal(after[id].codename, names.get(id));
    assert.equal(after[id].candidate_kind, expected[id][0]);
  }
  // Provenance is revealed to a judge with a live vote, and so is the full link.
  assert.equal(after["arm-c"].media.preview_url, stored["arm-c"].media.preview_url);
  assert.equal(after["arm-d"].media.preview_url, stored["arm-d"].media.preview_url);
  assert.equal(after["arm-a"].provenance.model, "claude-fable");
});

test("a builder declared by a later import withholds an earlier blind candidate's preview_url", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const call = async (path, body) => {
    const response = await handle(new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    assert.ok(response.ok, `${path} ${response.status}`);
    return response.json();
  };
  const leak = "https://juniper-studio.example.test/app";
  const base = "/api/lists/cross-import";
  await call("/api/lists", { kind: "text", title: "Cross import", blind: true });
  const first = await call(`${base}/items`, { candidates: [{ id: "cand-a", title: "First study",
    media: { desktop: `${host}/cross-import/cand-a.png`, preview_url: leak } }] });
  assert.equal(first.items[0].meta.blind, true);
  // Nothing in the deck names the builder yet, so the link is openable.
  assert.equal((await call(base)).items.find((item) => item.id === "cand-a").media.preview_url, leak);
  await call(`${base}/items`, { candidates: [{ id: "cand-b", title: "Second study",
    media: { desktop: `${host}/cross-import/cand-b.png` }, provenance: { builder: "Juniper Studio" } }] });

  const { pair } = await call(`${base}/lenses/default/next`);
  const a = [pair.left, pair.right].find((card) => card.id === "cand-a");
  assert.equal(a.candidate_kind, "live_code");
  assert.equal(a.media.preview_url, undefined);
  assert.doesNotMatch(JSON.stringify(pair), /juniper/i);
  const row = (await call(`${base}/lenses/default/rank`)).rows.find((r) => r.id === "cand-a");
  assert.equal(row.media.preview_url, undefined);
  assert.doesNotMatch(JSON.stringify(row.media), /juniper/i);
});

test("a withheld preview_url is not rendered as a still, a video or a pre-vote provenance link", async (t) => {
  const env = createEnv();
  const { send } = await legacyDeck(t, env);
  const still = `${host}/landing-gen2/arm-h/claude-still.png`;
  const clip = `${host}/landing-gen2/arm-i/gpt-5/clip.mp4`;
  const insert = env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, position, meta, created_at)
    VALUES ('landing-gen2', ?, ?, 'image', '', ?, ?, '2026-12-01T00:00:00.000Z')`);
  await insert.bind("arm-h", "Landing arm-h", 7, JSON.stringify({ media: { desktop: `${host}/landing-gen2/arm-h/desktop.png`, preview_url: still },
    provenance: { label: "Builder Eight", preview_url: still } })).run();
  await insert.bind("arm-i", "Landing arm-i", 8, JSON.stringify({ media: { desktop: `${host}/landing-gen2/arm-i/desktop.png`, preview_url: clip },
    provenance: { preview_url: clip } })).run();
  const withheld = (card) => {
    assert.equal(card.candidate_kind, "visual_concept", card.id);
    assert.equal(card.media.preview_url, undefined, card.id);
    assert.equal(card.media.images, undefined, card.id);
    assert.equal(card.media.video, undefined, card.id);
    assert.doesNotMatch(JSON.stringify(card.media), /claude|gpt/i, card.id);
  };
  const { items } = await send(deck);
  for (const id of ["arm-h", "arm-i"]) withheld(items.find((item) => item.id === id));
  const before = Object.fromEntries((await send(`${lens}/rank`)).rows.map((row) => [row.id, row]));
  for (const id of ["arm-h", "arm-i"]) {
    withheld(before[id]);
    assert.equal(before[id].provenance?.preview_url, undefined, id);
  }
  assert.equal(before["arm-h"].provenance.label, "Builder Eight");
  assert.equal(before["arm-i"].provenance, undefined);

  // Once the judge has voted the dossier is revealed in full.
  await send(`${lens}/votes`, { left: "arm-a", right: "arm-b", outcome: "left", conviction: "clear" });
  const after = Object.fromEntries((await send(`${lens}/rank`)).rows.map((row) => [row.id, row]));
  assert.deepEqual(after["arm-h"].media.images, [`/api/media?url=${encodeURIComponent(still)}`]);
  assert.equal(after["arm-i"].media.video, `/api/media?url=${encodeURIComponent(clip)}`);
  assert.equal(after["arm-h"].provenance.preview_url, still);
});

test("a legacy blind candidate whose only media is a withheld preview_url still ranks before the judge votes", async (t) => {
  const env = createEnv();
  const { send } = await legacyDeck(t, env);
  const leak = "https://claude-fable.example.test/solo";
  await env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, position, meta, created_at)
    VALUES ('landing-gen2', 'arm-j', 'Landing arm-j', 'image', '', 9, ?, '2026-12-01T00:00:00.000Z')`)
    .bind(JSON.stringify({ media: { preview_url: leak }, provenance: { label: "Builder Ten", preview_url: leak } })).run();
  // The row has no media at all once the link is withheld; the response is still a 200.
  const response = await handle(new Request(`${origin}${lens}/rank`), env);
  assert.equal(response.status, 200);
  const row = (await response.json()).rows.find((r) => r.id === "arm-j");
  assert.deepEqual(row.media, {});
  assert.equal(row.candidate_kind, "live_code");
  assert.deepEqual(row.provenance, { label: "Builder Ten" });
  assert.doesNotMatch(JSON.stringify(row), /claude/i);

  await send(`${lens}/votes`, { left: "arm-a", right: "arm-b", outcome: "left", conviction: "clear" });
  const after = (await send(`${lens}/rank`)).rows.find((r) => r.id === "arm-j");
  assert.equal(after.media.preview_url, leak);
  assert.equal(after.provenance.preview_url, leak);
});

test("pre-vote rank withholds a builder-bearing row.url and provenance.artifact_url", async (t) => {
  const env = createEnv();
  const { send } = await legacyDeck(t, env);
  const leak = `${host}/landing-gen2/arm-k/claude-page.html`;
  const clean = `${host}/landing-gen2/arm-l/page.html`;
  const insert = env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, url, position, meta, created_at)
    VALUES ('landing-gen2', ?, ?, 'image', '', ?, ?, ?, '2026-12-01T00:00:00.000Z')`);
  await insert.bind("arm-k", "Landing arm-k", leak, 10, JSON.stringify({ media: { desktop: `${host}/landing-gen2/arm-k/desktop.png` },
    provenance: { label: "Builder Eleven", artifact_url: leak, url: leak, href: leak, preview_url: leak, source: leak } })).run();
  await insert.bind("arm-l", "Landing arm-l", clean, 11, JSON.stringify({ media: { desktop: `${host}/landing-gen2/arm-l/desktop.png` },
    provenance: { artifact_url: clean } })).run();
  const before = Object.fromEntries((await send(`${lens}/rank`)).rows.map((row) => [row.id, row]));
  assert.equal("url" in before["arm-k"], false);
  assert.deepEqual(before["arm-k"].provenance, { label: "Builder Eleven" });
  assert.doesNotMatch(JSON.stringify(before["arm-k"]), /claude/i);
  // An address that names no builder is still shown before the vote.
  assert.equal(before["arm-l"].url, clean);
  assert.deepEqual(before["arm-l"].provenance, { artifact_url: clean });

  // Once the judge has voted the address and its provenance copy are revealed.
  await send(`${lens}/votes`, { left: "arm-a", right: "arm-b", outcome: "left", conviction: "clear" });
  const after = (await send(`${lens}/rank`)).rows.find((row) => row.id === "arm-k");
  assert.equal(after.url, leak);
  assert.equal(after.provenance.artifact_url, leak);
});

test("pre-vote rank strips a builder-bearing address nested anywhere inside provenance", async (t) => {
  const env = createEnv();
  const { send } = await legacyDeck(t, env);
  const leak = "https://artifacts.mistystep.io/a/showcase/claude-study.html";
  const clean = `${host}/landing-gen2/arm-n/page.html`;
  const insert = env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, position, meta, created_at)
    VALUES ('landing-gen2', ?, ?, 'image', '', ?, ?, '2026-12-01T00:00:00.000Z')`);
  await insert.bind("arm-m", "Landing arm-m", 12, JSON.stringify({ media: { desktop: `${host}/landing-gen2/arm-m/desktop.png` },
    provenance: { label: "Builder Twelve", attachments: { preview_url: leak },
      history: [{ note: "first pass", href: leak }, [leak], { deep: { mirrors: [leak, clean], source: leak } }] } })).run();
  await insert.bind("arm-n", "Landing arm-n", 13, JSON.stringify({ media: { desktop: `${host}/landing-gen2/arm-n/desktop.png` },
    provenance: { attachments: { preview_url: leak } } })).run();
  const before = Object.fromEntries((await send(`${lens}/rank`)).rows.map((row) => [row.id, row]));
  assert.equal(before["arm-m"].provenance.attachments, undefined);
  assert.deepEqual(before["arm-m"].provenance,
    { label: "Builder Twelve", history: [{ note: "first pass" }, { deep: { mirrors: [clean] } }] });
  assert.doesNotMatch(JSON.stringify(before["arm-m"]), /claude|showcase/i);
  // Provenance that held nothing but the nested address is left off the row entirely.
  assert.equal("provenance" in before["arm-n"], false);
  assert.doesNotMatch(JSON.stringify(before["arm-n"]), /claude|showcase/i);

  // Once the judge has voted the nested address is revealed untouched.
  await send(`${lens}/votes`, { left: "arm-a", right: "arm-b", outcome: "left", conviction: "clear" });
  const after = Object.fromEntries((await send(`${lens}/rank`)).rows.map((row) => [row.id, row]));
  assert.equal(after["arm-m"].provenance.attachments.preview_url, leak);
  assert.equal(after["arm-n"].provenance.attachments.preview_url, leak);
});

test("a builder declared only inside nested provenance withholds a matching preview_url from next and pre-vote rank", async (t) => {
  const env = createEnv();
  const { send } = await legacyDeck(t, env);
  // A two-candidate blind deck, so next always deals both.
  await send("/api/lists", { kind: "text", title: "Nested builders", question: "Which page earns the click?" });
  const nested = "/api/lists/nested-builders/lenses/default";
  const leak = "https://artifacts.mistystep.io/a/sample/orchid-press.html";
  const second = "https://artifacts.mistystep.io/a/sample/tidewater-studio.html";
  const insert = env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, url, position, meta, created_at)
    VALUES ('nested-builders', ?, ?, 'image', '', ?, ?, ?, '2026-12-01T00:00:00.000Z')`);
  // Each builder is named only below the top level of provenance: inside an object, and inside an array of objects.
  await insert.bind("arm-p", "Landing arm-p", leak, 0, JSON.stringify({
    media: { desktop: `${host}/nested-builders/arm-p/desktop.png`, preview_url: leak },
    provenance: { production: { engine: "Orchid Press" }, attachments: { preview_url: leak }, mirrors: [leak] } })).run();
  await insert.bind("arm-q", "Landing arm-q", null, 1, JSON.stringify({
    media: { desktop: `${host}/nested-builders/arm-q/desktop.png`, preview_url: second },
    provenance: { runs: [{ builders: ["Tidewater Studio"] }] } })).run();

  const { pair } = await send(`${nested}/next`);
  assert.deepEqual([pair.left.id, pair.right.id].sort(), ["arm-p", "arm-q"]);
  for (const card of [pair.left, pair.right]) {
    assert.equal(card.candidate_kind, "live_code");
    assert.equal(card.media.preview_url, undefined);
    assert.equal(card.media.desktop.includes("desktop.png"), true);
  }
  assert.doesNotMatch(JSON.stringify(pair), /orchid-press|tidewater-studio|Orchid Press|Tidewater Studio/i);

  // Rank before this judge votes: the preview, the row address and every provenance copy of it stay withheld.
  const before = Object.fromEntries((await send(`${nested}/rank`)).rows.map((row) => [row.id, row]));
  assert.equal(before["arm-p"].media.preview_url, undefined);
  assert.equal("url" in before["arm-p"], false);
  assert.deepEqual(before["arm-p"].provenance, { production: { engine: "Orchid Press" } });
  assert.equal(before["arm-q"].media.preview_url, undefined);
  assert.doesNotMatch(JSON.stringify(before), /orchid-press\.html|tidewater-studio\.html/i);

  // Once the judge has voted the page and its provenance copies are revealed.
  await send(`${nested}/votes`, { left: "arm-p", right: "arm-q", outcome: "left", conviction: "clear" });
  const after = Object.fromEntries((await send(`${nested}/rank`)).rows.map((row) => [row.id, row]));
  assert.equal(after["arm-p"].media.preview_url, leak);
  assert.equal(after["arm-p"].url, leak);
  assert.equal(after["arm-p"].provenance.attachments.preview_url, leak);
  assert.equal(after["arm-q"].media.preview_url, second);
});

test("a candidate or deck id that is part of a declared builder does not mask that builder in a blind link", async (t) => {
  const env = createEnv();
  const { send } = await legacyDeck(t, env);
  // The deck id "orchid" and the candidate id "press" are both pieces of the declared builder "Orchid Press".
  await send("/api/lists", { kind: "text", title: "Orchid", question: "Which page earns the click?" });
  const base = "/api/lists/orchid/lenses/default";
  const leak = "https://artifacts.mistystep.io/a/sample/orchid-press.html";
  const clean = `${host}/sample/press/index.html`;
  const insert = env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, url, position, meta, created_at)
    VALUES ('orchid', ?, ?, 'image', '', ?, ?, ?, '2026-12-01T00:00:00.000Z')`);
  await insert.bind("press", "Landing press", leak, 0, JSON.stringify({
    media: { desktop: `${host}/sample/one/desktop.png`, preview_url: leak },
    provenance: { production: { engine: "Orchid Press" }, attachments: { preview_url: leak } } })).run();
  await insert.bind("other", "Landing other", null, 1, JSON.stringify({
    media: { desktop: `${host}/sample/two/desktop.png`, preview_url: clean } })).run();

  const { pair } = await send(`${base}/next`);
  const cards = Object.fromEntries([pair.left, pair.right].map((card) => [card.id, card]));
  assert.deepEqual(Object.keys(cards).sort(), ["other", "press"]);
  assert.equal(cards.press.candidate_kind, "live_code");
  assert.equal(cards.press.media.preview_url, undefined);
  assert.doesNotMatch(JSON.stringify(pair), /orchid-press|Orchid Press/i);
  // An address that only carries the candidate's own id, and no whole builder name, is still openable.
  assert.equal(cards.other.media.preview_url, clean);

  const before = Object.fromEntries((await send(`${base}/rank`)).rows.map((row) => [row.id, row]));
  assert.equal(before.press.media.preview_url, undefined);
  assert.equal("url" in before.press, false);
  assert.deepEqual(before.press.provenance, { production: { engine: "Orchid Press" } });
  assert.doesNotMatch(JSON.stringify(before), /orchid-press\.html/i);
  assert.equal(before.other.media.preview_url, clean);

  // Once the judge has voted the page is revealed.
  await send(`${base}/votes`, { left: "press", right: "other", outcome: "left", conviction: "clear" });
  const after = (await send(`${base}/rank`)).rows.find((row) => row.id === "press");
  assert.equal(after.media.preview_url, leak);
  assert.equal(after.url, leak);
});

test("a two-character declared builder such as v0 withholds a preview_url that names it from next and pre-vote rank", async (t) => {
  const env = createEnv();
  const { send } = await legacyDeck(t, env);
  await send("/api/lists", { kind: "text", title: "Short builders", question: "Which page earns the click?" });
  const base = "/api/lists/short-builders/lenses/default";
  const leak = "https://artifacts.mistystep.io/a/sample/v0/sp205.html";
  // "v0" only counts as a whole segment: inside a longer word or number it is not the builder.
  const clean = "https://artifacts.mistystep.io/a/sample/nav0/rev01/sp206.html";
  const insert = env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, position, meta, created_at)
    VALUES ('short-builders', ?, ?, 'image', '', ?, ?, '2026-12-01T00:00:00.000Z')`);
  await insert.bind("sp205", "Landing sp205", 0, JSON.stringify({
    media: { desktop: `${host}/short-builders/sp205/desktop.png`, preview_url: leak },
    provenance: { engine: "v0" } })).run();
  await insert.bind("sp206", "Landing sp206", 1, JSON.stringify({
    media: { desktop: `${host}/short-builders/sp206/desktop.png`, preview_url: clean } })).run();

  const { pair } = await send(`${base}/next`);
  const cards = Object.fromEntries([pair.left, pair.right].map((card) => [card.id, card]));
  assert.deepEqual(Object.keys(cards).sort(), ["sp205", "sp206"]);
  assert.equal(cards.sp205.candidate_kind, "live_code");
  assert.equal(cards.sp205.media.preview_url, undefined);
  assert.doesNotMatch(JSON.stringify(pair), /\/v0\//);
  assert.equal(cards.sp206.media.preview_url, clean);

  const before = Object.fromEntries((await send(`${base}/rank`)).rows.map((row) => [row.id, row]));
  assert.equal(before.sp205.media.preview_url, undefined);
  assert.doesNotMatch(JSON.stringify(before), /\/v0\//);
  assert.equal(before.sp206.media.preview_url, clean);

  // Once the judge has voted the page is revealed.
  await send(`${base}/votes`, { left: "sp205", right: "sp206", outcome: "left", conviction: "clear" });
  const after = (await send(`${base}/rank`)).rows.find((row) => row.id === "sp205");
  assert.equal(after.media.preview_url, leak);
});

test("an explicitly stored generation 1 withholds a preview_url that names it from next and pre-vote rank", async (t) => {
  const env = createEnv();
  const { send } = await legacyDeck(t, env);
  await send("/api/lists", { kind: "text", title: "First generation", question: "Which page earns the click?" });
  const base = "/api/lists/first-generation/lenses/default";
  const leak = "https://artifacts.mistystep.io/a/gen-1/sp205.html";
  const clean = "https://artifacts.mistystep.io/a/sample/sp206.html";
  const insert = env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, position, meta, created_at, generation)
    VALUES ('first-generation', ?, ?, 'image', '', ?, ?, '2026-12-01T00:00:00.000Z', ?)`);
  await insert.bind("sp205", "Landing sp205", 0, JSON.stringify({
    media: { desktop: `${host}/first-generation/sp205/desktop.png`, preview_url: leak } }), 1).run();
  await insert.bind("sp206", "Landing sp206", 1, JSON.stringify({
    media: { desktop: `${host}/first-generation/sp206/desktop.png`, preview_url: clean } }), null).run();

  const { pair } = await send(`${base}/next`);
  const cards = Object.fromEntries([pair.left, pair.right].map((card) => [card.id, card]));
  assert.deepEqual(Object.keys(cards).sort(), ["sp205", "sp206"]);
  assert.equal(cards.sp205.media.preview_url, undefined);
  assert.doesNotMatch(JSON.stringify(pair), /gen-1/);
  assert.equal(cards.sp206.media.preview_url, clean);

  const before = Object.fromEntries((await send(`${base}/rank`)).rows.map((row) => [row.id, row]));
  assert.equal(before.sp205.media.preview_url, undefined);
  assert.doesNotMatch(JSON.stringify(before), /gen-1/);
  assert.equal(before.sp206.media.preview_url, clean);
});

test("a builder declared as an address withholds a preview_url on its host from next and pre-vote rank", async (t) => {
  const env = createEnv();
  const { send } = await legacyDeck(t, env);
  await send("/api/lists", { kind: "text", title: "Hosted builders", question: "Which page earns the click?" });
  const base = "/api/lists/hosted-builders/lenses/default";
  const leak = "https://studio.example.test/sp205.html";
  const clean = "https://artifacts.mistystep.io/a/sample/sp206.html";
  const insert = env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, position, meta, created_at)
    VALUES ('hosted-builders', ?, ?, 'image', '', ?, ?, '2026-12-01T00:00:00.000Z')`);
  await insert.bind("sp205", "Landing sp205", 0, JSON.stringify({
    media: { desktop: `${host}/hosted-builders/sp205/desktop.png`, preview_url: leak },
    provenance: { engine: "https://studio.example.test" } })).run();
  // A candidate's own artifact address is where the work lives, not who built it: it declares no host.
  await insert.bind("sp206", "Landing sp206", 1, JSON.stringify({
    media: { desktop: `${host}/hosted-builders/sp206/desktop.png`, preview_url: clean },
    provenance: { artifact_url: clean, nested: { preview_url: clean }, mirrors: [clean],
      attachments: { preview_url: "https://pages.example.test/sp206.html" } } })).run();

  const { pair } = await send(`${base}/next`);
  const cards = Object.fromEntries([pair.left, pair.right].map((card) => [card.id, card]));
  assert.deepEqual(Object.keys(cards).sort(), ["sp205", "sp206"]);
  assert.equal(cards.sp205.candidate_kind, "live_code");
  assert.equal(cards.sp205.media.preview_url, undefined);
  assert.doesNotMatch(JSON.stringify(pair), /studio\.example\.test/);
  assert.equal(cards.sp206.media.preview_url, clean);

  const before = Object.fromEntries((await send(`${base}/rank`)).rows.map((row) => [row.id, row]));
  assert.equal(before.sp205.media.preview_url, undefined);
  assert.doesNotMatch(JSON.stringify(before), /studio\.example\.test/);
  assert.equal(before.sp206.media.preview_url, clean);

  // Once the judge has voted the page is revealed.
  await send(`${base}/votes`, { left: "sp205", right: "sp206", outcome: "left", conviction: "clear" });
  const after = (await send(`${base}/rank`)).rows.find((row) => row.id === "sp205");
  assert.equal(after.media.preview_url, leak);
});

test("a declared builder term needs two characters and matches only between word boundaries", () => {
  const link = { artifactLink: true };
  assert.deepEqual(scanProvenance("https://artifacts.mistystep.io/a/sample/v0/sp205.html", ["v0"], link), ["declared"]);
  assert.deepEqual(scanProvenance("Built with V0.", ["v0"]), ["declared"]);
  for (const text of ["https://cdn.example.test/nav0/index", "https://cdn.example.test/v01/index", "https://cdn.example.test/rev0/index"]) {
    assert.deepEqual(scanProvenance(text, ["v0"], link), [], text);
  }
  // A single character is too little to name a builder.
  assert.deepEqual(scanProvenance("https://cdn.example.test/a/v/index", ["v", "a"], link), []);
});

test("previews with less common image, video and audio extensions are visual concepts", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const post = (path, body) => handle(new Request(origin + path, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body),
  }), env);
  assert.equal((await post("/api/lists", { kind: "text", title: "Static kinds", blind: false })).status, 201);
  const previews = { cover: "/cover.bmp", trailer: "/trailer.m4v", scan: "/scan.TIFF?v=2", theme: "/theme.mp3" };
  assert.equal((await post("/api/lists/static-kinds/items", { candidates: [
    ...Object.entries(previews).map(([id, path]) => ({ id, title: `Study ${id}`,
      media: { desktop: `${host}/static/${id}.png`, preview_url: `https://cdn.example.test${path}` } })),
    { id: "page", title: "Study page", media: { desktop: `${host}/static/page.png`, preview_url: "https://cdn.example.test/cover.bmp/viewer" } },
  ] })).status, 201);
  const kinds = { cover: "visual_concept", trailer: "visual_concept", scan: "visual_concept", theme: "visual_concept", page: "live_code" };
  const { items } = await (await handle(new Request(`${origin}/api/lists/static-kinds`), env)).json();
  assert.deepEqual(Object.fromEntries(items.map((item) => [item.id, item.candidate_kind])), kinds);
  const { rows } = await (await handle(new Request(`${origin}/api/lists/static-kinds/lenses/default/rank`), env)).json();
  assert.deepEqual(Object.fromEntries(rows.map((row) => [row.id, row.candidate_kind])), kinds);
});

test("only an extensionless or web-document preview is live code; any other file extension is a visual concept", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const post = (path, body) => handle(new Request(origin + path, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body),
  }), env);
  assert.equal((await post("/api/lists", { kind: "text", title: "Page kinds", blind: false })).status, 201);
  const cdn = "https://cdn.example.test";
  const candidate = (id, preview_url, extra) => ({ id, title: `Study ${id}`, media: { desktop: `${host}/page-kinds/${id}.png`, preview_url }, ...extra });
  assert.equal((await post("/api/lists/page-kinds/items", { candidates: [
    candidate("heif", `${cdn}/shot.heif`),
    candidate("mpeg", `${cdn}/clip.MPEG?v=2#t=1`),
    candidate("pdf", `${cdn}/deck/brief.pdf`),
    candidate("zip", `${cdn}/bundle.zip`),
    candidate("html", `${cdn}/sp205.html`),
    candidate("root", `${cdn}/`),
    candidate("path", `${cdn}/app/demo`),
    candidate("declared-live", `${cdn}/build.pdf`, { candidate_kind: "live_code" }),
    candidate("declared-concept", `${cdn}/app/concept`, { candidate_kind: "visual_concept" }),
  ] })).status, 201);
  const kinds = {
    heif: "visual_concept", mpeg: "visual_concept", pdf: "visual_concept", zip: "visual_concept",
    html: "live_code", root: "live_code", path: "live_code",
    "declared-live": "live_code", "declared-concept": "visual_concept",
  };
  const { items } = await (await handle(new Request(`${origin}/api/lists/page-kinds`), env)).json();
  assert.deepEqual(Object.fromEntries(items.map((item) => [item.id, item.candidate_kind])), kinds);
  const { rows } = await (await handle(new Request(`${origin}/api/lists/page-kinds/lenses/default/rank`), env)).json();
  assert.deepEqual(Object.fromEntries(rows.map((row) => [row.id, row.candidate_kind])), kinds);

  for (const path of ["/", "/app", "/demo/v2", "/preview", "/sp205.html", "/index.HTM", "/doc.xhtml", "/still.png/viewer", "/app?file=a.png"]) {
    assert.equal(isLivePageUrl(cdn + path), true, path);
  }
  for (const ext of ["png", "jpg", "bmp", "heif", "heic", "mp4", "m4v", "mpeg", "mpg", "webm", "pdf", "zip"]) {
    assert.equal(isLivePageUrl(`${cdn}/file.${ext}`), false, ext);
    assert.equal(isLivePageUrl(`${cdn}/a/FILE.${ext.toUpperCase()}?v=2#top`), false, ext);
  }
  for (const raw of [undefined, null, "", "/app/demo", "ftp://cdn.example.test/app", "javascript:alert(1)", "not a url"]) {
    assert.equal(isLivePageUrl(raw), false, String(raw));
  }
});

test("a percent-encoded file extension is decoded before a preview is classified, so an encoded still is a visual concept", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const post = (path, body) => handle(new Request(origin + path, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body),
  }), env);
  assert.equal((await post("/api/lists", { kind: "text", title: "Encoded kinds", blind: false })).status, 201);
  const cdn = "https://cdn.example.test";
  const candidate = (id, preview_url) => ({ id, title: `Study ${id}`, media: { desktop: `${host}/encoded-kinds/${id}.png`, preview_url } });
  assert.equal((await post("/api/lists/encoded-kinds/items", { candidates: [
    candidate("single", `${cdn}/brand-kits/factory/hero-desktop%2Ewebp`),
    candidate("double", `${cdn}/brand-kits/factory/hero-desktop%252Ewebp`),
    candidate("page", `${cdn}/brand-kits/factory/index%2Ehtml`),
  ] })).status, 201);
  const kinds = { single: "visual_concept", double: "visual_concept", page: "live_code" };
  const { items } = await (await handle(new Request(`${origin}/api/lists/encoded-kinds`), env)).json();
  assert.deepEqual(Object.fromEntries(items.map((item) => [item.id, item.candidate_kind])), kinds);
  const { rows } = await (await handle(new Request(`${origin}/api/lists/encoded-kinds/lenses/default/rank`), env)).json();
  assert.deepEqual(Object.fromEntries(rows.map((row) => [row.id, row.candidate_kind])), kinds);

  for (const path of ["/hero-desktop%2Ewebp", "/hero-desktop%2ewebp", "/hero-desktop%252Ewebp", "/a/hero-desktop%25252Ewebp?v=2#top", "/app%2Fhero.png"]) {
    assert.equal(isLivePageUrl(cdn + path), false, path);
  }
  for (const path of ["/index%2Ehtml", "/app%20demo", "/still.png%2Fviewer", "/100%"]) {
    assert.equal(isLivePageUrl(cdn + path), true, path);
  }
  // Malformed encoding and encoding nested past eight passes are never live code.
  assert.equal(isLivePageUrl(`${cdn}/app%E0%A4%A`), false);
  assert.equal(isLivePageUrl(`${cdn}/app%${"25".repeat(8)}2Ehtml`), false);
  assert.equal(isLivePageUrl(`${cdn}/app%${"25".repeat(7)}2Ehtml`), true);
});

test("a builder-bearing address stored as a still or a video is withheld from blind next and pre-vote rank", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const call = async (path, body) => {
    const response = await handle(new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    assert.ok(response.ok, `${path} ${response.status}`);
    return response.json();
  };
  await call("/api/lists", { kind: "text", title: "Stored media" });
  const base = `${host}/stored-media`;
  const still = `${base}/still-one/claude-still.png`;
  const clip = `${base}/clip-one/gpt-5/clip.mp4`;
  const clean = `${base}/still-one/second.png`;
  const proxied = (src) => `/api/media?url=${encodeURIComponent(src)}`;
  const stored = {
    "still-one": { media: { desktop: `${base}/still-one/desktop.png`, mobile: `${base}/still-one/claude-mobile.png`,
      images: [still, clean], preview_url: still } },
    "clip-one": { media: { desktop: `${base}/clip-one/desktop.png`, desktop_dark: `${base}/clip-one/gpt-5/dark.png`,
      video: clip, preview_url: clip }, provenance: { engine: "openai", model: "gpt-5" } },
  };
  const insert = env.DB.prepare(`INSERT INTO items (list_id, id, title, kind, body, position, meta, created_at)
    VALUES ('stored-media', ?, ?, 'image', '', ?, ?, '2026-12-01T00:00:00.000Z')`);
  let position = 0;
  for (const [id, meta] of Object.entries(stored)) await insert.bind(id, `Study ${id}`, position++, JSON.stringify(meta)).run();

  const withheld = (cards) => {
    const { "still-one": a, "clip-one": b } = Object.fromEntries(cards.map((card) => [card.id, card]));
    // Only the addresses that name no builder are left.
    assert.deepEqual(a.media, { desktop: proxied(`${base}/still-one/desktop.png`), images: [proxied(clean)] });
    assert.deepEqual(b.media, { desktop: proxied(`${base}/clip-one/desktop.png`) });
    assert.doesNotMatch(JSON.stringify([a.media, b.media]), /claude|gpt/i);
  };
  const lensPath = "/api/lists/stored-media/lenses/default";
  const { pair } = await call(`${lensPath}/next`);
  withheld([pair.left, pair.right]);
  withheld((await call("/api/lists/stored-media")).items);
  withheld((await call(`${lensPath}/rank`)).rows);

  // Once the judge has voted the stored media is shown in full.
  await call(`${lensPath}/votes`, { left: "still-one", right: "clip-one", outcome: "left", conviction: "clear" });
  const after = Object.fromEntries((await call(`${lensPath}/rank`)).rows.map((row) => [row.id, row.media]));
  assert.deepEqual(after["still-one"].images, [proxied(still), proxied(clean)]);
  assert.equal(after["still-one"].mobile, proxied(`${base}/still-one/claude-mobile.png`));
  assert.equal(after["still-one"].preview_url, proxied(still));
  assert.equal(after["clip-one"].video, proxied(clip));
  assert.equal(after["clip-one"].desktop_dark, proxied(`${base}/clip-one/gpt-5/dark.png`));
});

test("image and video previews hosted elsewhere are visual concepts, and a declared visual_concept is never live code", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const post = (path, body) => handle(new Request(origin + path, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body),
  }), env);
  assert.equal((await post("/api/lists", { kind: "text", title: "Media kinds", blind: false })).status, 201);
  const candidate = (id, preview_url, extra) => ({ id, title: `Study ${id}`, media: { desktop: `${host}/kinds/${id}.png`, preview_url }, ...extra });
  assert.equal((await post("/api/lists/media-kinds/items", { candidates: [
    candidate("still", "https://cdn.example.test/still.png"),
    candidate("clip", "https://cdn.example.test/clip.mp4"),
    candidate("query", "https://cdn.example.test/still.JPG?v=2#top"),
    candidate("page", "https://cdn.example.test/still.png/viewer"),
    candidate("concept", "https://concept.example.test/", { candidate_kind: "visual_concept" }),
  ] })).status, 201);
  const { items } = await (await handle(new Request(`${origin}/api/lists/media-kinds`), env)).json();
  assert.deepEqual(Object.fromEntries(items.map((item) => [item.id, item.candidate_kind])), {
    still: "visual_concept", clip: "visual_concept", query: "visual_concept", page: "live_code", concept: "visual_concept",
  });
  const rows = (await (await handle(new Request(`${origin}/api/lists/media-kinds/lenses/default/rank`), env)).json()).rows;
  assert.deepEqual(Object.fromEntries(rows.map((row) => [row.id, row.candidate_kind])), {
    still: "visual_concept", clip: "visual_concept", query: "visual_concept", page: "live_code", concept: "visual_concept",
  });
});

test("open decks carry codenames too, and initiative ingest validates candidate_kind", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  const post = (path, body) => handle(new Request(origin + path, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body),
  }), env);
  assert.equal((await post("/api/lists", { kind: "text", title: "Checkout studies", blind: false })).status, 201);
  const candidate = (id, extra) => ({ id, title: `Study ${id}`, media: { desktop: `${host}/checkout/${id}.png` }, ...extra });
  assert.equal((await post("/api/lists/checkout-studies/items", { candidates: [candidate("one", { candidate_kind: "prototype" })] })).status, 422);
  assert.equal((await post("/api/lists/checkout-studies/items", { candidates: [
    candidate("one", { candidate_kind: "live_code" }),
    candidate("two", { media: { desktop: `${host}/checkout/two.png`, preview_url: "https://two.example.test/" } }),
    candidate("three"),
  ] })).status, 201);
  const { pair } = await (await handle(new Request(`${origin}/api/lists/checkout-studies/lenses/default/next`), env)).json();
  const { items } = await (await handle(new Request(`${origin}/api/lists/checkout-studies`), env)).json();
  const names = codenamesForDeck("checkout-studies", ["one", "two", "three"]);
  assert.equal(pair.left.codename, names.get(pair.left.id));
  assert.deepEqual(Object.fromEntries(items.map((item) => [item.id, [item.title, item.codename, item.candidate_kind]])), {
    one: ["Study one", names.get("one"), "live_code"],
    two: ["Study two", names.get("two"), "live_code"],
    three: ["Study three", names.get("three"), "visual_concept"],
  });
});

test("Chrome shows codenames, kind badges and Open Live in Judge and Rank without overflow", async (t) => {
  const assets = assetsFromDir(fileURLToPath(new URL("../public", import.meta.url)).replace(/\/$/, ""));
  const server = await startServer({ port: 0, vars: {
    MEDIA_FETCH: (url, init) => assets.fetch(new Request("https://local.test/brand-kits/factory/hero-desktop.webp", { headers: init.headers })),
  } });
  let browser;
  t.after(async () => { await browser?.close(); await server.close(); });
  await legacyDeck(null, server.env);
  const names = codenamesForDeck("landing-gen2", Object.keys(expected));
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: width === 390, hasTouch: width === 390 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    page.setDefaultTimeout(10000);

    await page.goto(`${server.url}/app/judge/landing-gen2/default`);
    const identity = page.getByRole("group", { name: "Candidate on screen" });
    await identity.waitFor();
    const shown = async (slot) => {
      const id = await page.locator(`#stage [data-slot="${slot}"]`).getAttribute("data-item");
      const [kind, link] = expected[id];
      assert.equal((await identity.locator(".judge-identity-name").textContent()), `${slot} · ${names.get(id)}`);
      assert.equal(await identity.locator(".kind-badge").textContent(), kind === "live_code" ? "Live Code" : "Visual Concept");
      assert.equal(await identity.locator(".kind-badge").evaluate((badge) => getComputedStyle(badge).textTransform), "none");
      assert.equal(await identity.evaluate((row) => row.children.length === row.childNodes.length && row.children.length), kind === "live_code" && link ? 3 : 2);
      const open = identity.getByRole("link", { name: /^Open Live/ });
      const live = kind === "live_code" && link ? link : null;
      assert.equal(await open.count(), live ? 1 : 0, id);
      if (live) {
        assert.equal(await open.getAttribute("href"), live);
        assert.equal(await open.getAttribute("target"), "_blank");
        assert.equal(await open.getAttribute("rel"), "noopener noreferrer");
        assert.match(await open.textContent(), /^Open Live ↗/);
      }
      const tab = page.locator(`.judge-switch [data-slot="${slot}"]`);
      assert.equal(await tab.textContent(), `${slot} · ${names.get(id)}`);
      assert.equal(await tab.locator(".judge-switch-name").isVisible(), width >= 900);
      // The identity row sits clear of the top controls and of the candidate media.
      const row = await identity.boundingBox();
      const media = await page.locator('#stage [data-active="true"] .judge-visual:not([hidden])').boundingBox();
      const top = await page.locator(".judge-overlay").boundingBox();
      assert.ok(row.y >= top.y + top.height && row.y + row.height <= media.y + 1 && row.x >= 0 && row.x + row.width <= width);
    };
    // Vote through pairs until a Live Code candidate with an openable page and a Visual Concept have both been on screen.
    const seen = new Set();
    for (let i = 0; i < 8 && !(seen.has("live") && seen.has("concept")); i++) {
      for (const slot of ["A", "B"]) {
        await page.locator(`.judge-switch [data-slot="${slot}"]`).click();
        await shown(slot);
        const id = await page.locator(`#stage [data-slot="${slot}"]`).getAttribute("data-item");
        seen.add(expected[id][0] === "live_code" && expected[id][1] ? "live" : expected[id][0] === "visual_concept" ? "concept" : "withheld");
      }
      await noOverflow();
      const before = await page.locator("#progress-line").textContent();
      await page.keyboard.press("1");
      await page.waitForFunction((text) => document.querySelector("#progress-line")?.textContent !== text, before);
      if (await page.getByRole("button", { name: "Keep judging" }).count()) await page.getByRole("button", { name: "Keep judging" }).click();
    }
    assert.ok(seen.has("live") && seen.has("concept"));

    await page.goto(`${server.url}/app/rank/landing-gen2/default`);
    await page.locator("tr[data-item]").first().waitFor();
    assert.equal(await page.locator("tr[data-item]").count(), 7);
    for (const [id, [kind]] of Object.entries(expected)) {
      const row = page.locator(`tr[data-item="${id}"]`);
      assert.equal(await row.locator(".rank-codename").textContent(), names.get(id));
      assert.equal(await row.locator(".kind-badge").textContent(), kind === "live_code" ? "Live Code" : "Visual Concept");
      // This judge has voted, so every stored live page opens from Rank.
      const open = row.getByRole("link", { name: /^Open Live/ });
      assert.equal(await open.count(), ["arm-a", "arm-b", "arm-c", "arm-d"].includes(id) ? 1 : 0, id);
      if (await open.count()) assert.deepEqual([await open.getAttribute("target"), await open.getAttribute("rel")], ["_blank", "noopener noreferrer"]);
      assert.equal(await row.locator(".promotion-control select").count(), 1);
    }
    await noOverflow();
    if (process.env.VERDICT_SHOTS) await page.screenshot({ path: `${process.env.VERDICT_SHOTS}/rank-${width}.png`, fullPage: true });
    assert.deepEqual(errors, []);
    await page.close();
  }
});
