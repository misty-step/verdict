import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultDeckLens, listDecks, rankingDeck } from "../src/decks.mjs";
import { createEnv } from "../src/dev-server.mjs";
import { listOpenDuelDecks } from "../src/duels.mjs";
import { appendRetraction, appendVote, getList, listLists } from "../src/store.mjs";

test("deck queue matches the per-list projection with a fixed SQL query count", async (t) => {
  const env = createEnv();
  const db = env.DB;
  t.after(() => db.close());
  const judge = "queue-judge";
  const now = new Date("2026-12-06T00:00:00Z");
  const at = now.toISOString();
  await db.prepare("UPDATE lists SET archived_at = ?").bind(at).run();
  const insertList = db.prepare("INSERT INTO lists (id, title, cadence, meta_json, created_at) VALUES (?, ?, ?, ?, ?)");
  const insertLens = db.prepare("INSERT INTO lenses (list_id, id, title, question, filter, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const insertItem = db.prepare("INSERT INTO items (list_id, id, title, kind, meta, retired, created_at) VALUES (?, ?, ?, 'text', ?, ?, ?)");
  const prepare = db.prepare.bind(db);
  let queries = 0;
  db.prepare = (sql) => {
    queries++;
    return prepare(sql);
  };

  for (let i = 0; i < 26; i++) {
    const listId = `queue-${i}`;
    const fallback = i % 2 === 0;
    const lensId = fallback ? "alternate" : "default";
    await db.batch([
      insertList.bind(listId, listId, i % 3 === 0 ? "forever" : "finite", fallback ? null : '{"kind":"visual","blind":true}', at),
      insertLens.bind(listId, "alternate", "Alternate", "Which alternate?", '{"group":"included"}', 0, at),
      insertLens.bind(listId, "default", fallback ? "Aesthetic" : "Default", "Which default?", null, Number(fallback), at),
      insertItem.bind(listId, "a", "One", '{"group":"included","preview":"/one.webp"}', 0, at),
      insertItem.bind(listId, "b", "Two", '{"group":"included","preview":"/two.webp"}', 0, at),
      insertItem.bind(listId, "c", "Retired", '{"group":"included"}', 1, at),
      insertItem.bind(listId, "d", "Outside filter", '{}', 0, at),
    ]);
    const vote = { listId, lensId, judge, left: "a", right: "b", outcome: "left", ms: 320, now };
    await appendVote(db, vote);
    if (i % 3 === 0) await appendRetraction(db, vote);
    await appendVote(db, { ...vote, right: "c" });
    await appendVote(db, { ...vote, lensId: fallback ? "default" : "alternate", judge: "other" });

    if (i !== 0 && i !== 25) continue;
    queries = 0;
    const actual = await listDecks(db, judge, env);
    const bulkQueries = queries;
    assert.ok(bulkQueries <= 12, `${i + 1} lists used ${bulkQueries} SQL statements`);
    assert.equal(bulkQueries, 5);

    queries = 0;
    const expected = [];
    for (const list of await listLists(db)) {
      const lens = defaultDeckLens(list.lenses);
      if (lens) expected.push(await rankingDeck(db, await getList(db, list.id), lens, judge));
    }
    const awaiting = (deck) => deck.cadence === "forever" ? deck.entries >= 2
      : deck.progress.round.target > 0 && !deck.progress.round.complete;
    expected.sort((a, b) => Number(b.initiative) - Number(a.initiative) || Number(awaiting(b)) - Number(awaiting(a)));
    const duels = await listOpenDuelDecks(db, judge, env);
    assert.equal(expected.length, i + 1);
    assert.ok(duels.length > 0);
    assert.equal(JSON.stringify(actual), JSON.stringify([...expected, ...duels]));
    t.diagnostic(`${expected.length} ranking deck(s): ${queries} → ${bulkQueries} SQL statements`);
  }
});
