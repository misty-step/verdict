import assert from "node:assert/strict";
import { test } from "node:test";
import { ACCESS_HEADER, handle } from "../src/app.mjs";
import { createEnv } from "../src/dev-server.mjs";

const deck = "/api/lists/layout-studies";
const lens = `${deck}/lenses/default`;
const fields = ["generation", "parent_id", "origin"];
const lineageOf = (item) => Object.fromEntries(fields.filter((key) => Object.hasOwn(item, key)).map((key) => [key, item[key]]));
const byId = (items) => Object.fromEntries(items.map((item) => [item.id, lineageOf(item)]));
const assertBlind = (value) => assert.doesNotMatch(JSON.stringify(value), /"(?:generation|parent_id|origin|lineage)":|"(?:survivor|mutation|wildcard)"/);

const entry = (id, rest = {}) => ({ id, title: "A layout study", body: "A quieter composition with generous spacing.", ...rest });
const candidates = [
  entry("overmind-c01"),
  entry("option-b", { generation: 2, parent_id: "overmind-c01", origin: "survivor" }),
  entry("option-c", { provenance: { generation: 2, parent_id: "overmind-c01", origin: "mutation", label: "Composition C" } }),
  entry("option-d", { lineage: { generation: 2, parent_id: null, origin: "wildcard" } }),
];
const expected = {
  "overmind-c01": { generation: 1, parent_id: null, origin: null },
  "option-b": { generation: 2, parent_id: "overmind-c01", origin: "survivor" },
  "option-c": { generation: 2, parent_id: "overmind-c01", origin: "mutation" },
  "option-d": { generation: 2, parent_id: null, origin: "wildcard" },
};

async function setup(t, { blind = true } = {}) {
  const env = createEnv();
  t.after(() => env.DB.close());
  async function send(path, { body, judge = "reader", status = body === undefined ? 200 : 201 } = {}) {
    const response = await handle(new Request(`https://verdict.example.test${path}`, {
      method: body === undefined ? "GET" : "POST", headers: { "Content-Type": "application/json", [ACCESS_HEADER]: judge },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    const text = await response.text();
    assert.equal(response.status, status, `${path}: ${text}`);
    return response.headers.get("Content-Type")?.includes("application/json") ? JSON.parse(text) : text;
  }
  await send("/api/lists", { body: { title: "Layout studies", kind: "text", blind } });
  return send;
}

test("candidate lineage accepts each input shape, validates fields and defaults legacy rows to Gen 1", async (t) => {
  const send = await setup(t, { blind: false });
  for (const [invalid, field] of [
    [{ generation: 0 }, "generation"], [{ generation: -2 }, "generation"], [{ generation: 1.5 }, "generation"],
    [{ generation: "2" }, "generation"], [{ generation: null }, "generation"],
    [{ provenance: { origin: "champion" } }, "origin"], [{ lineage: { parent_id: 7 } }, "parent_id"],
    [{ parent_id: " " }, "parent_id"],
  ]) {
    const result = await send(`${deck}/items`, { body: { candidates: [candidates[0], entry("invalid", invalid)] }, status: 422 });
    assert.match(result.error, new RegExp(field));
  }
  assert.deepEqual((await send(deck)).items, [], "a rejected batch writes no candidates");
  const added = await send(`${deck}/items`, { body: { candidates } });
  assert.deepEqual(byId(added.items), expected);
  assert.deepEqual(added.items.find((item) => item.id === "option-c").meta.provenance, { label: "Composition C" });
  assert.deepEqual(byId((await send(`${lens}/leaderboard`)).rows), expected);
  const legacy = await send("/api/lists/names/lenses/product-name/rank");
  assert.ok(legacy.rows.length);
  assert.ok(legacy.rows.every((row) => row.generation === 1 && row.parent_id === null && row.origin === null));
  assert.ok(!Object.hasOwn(legacy, "generation_breakdown"));
});

test("blind pair, vote, undo, and open duel projections always omit lineage", async (t) => {
  const send = await setup(t);
  for (const body of ["Gen 2 study with generous spacing.", "A survivor with generous spacing.", "Reuses overmind-c01 with generous spacing."]) {
    const result = await send(`${deck}/items`, { body: { ...candidates[1], body }, status: 422 });
    assert.match(result.error, /omit provenance/);
  }
  await send(`${deck}/items`, { body: { candidates } });
  for (const path of [deck, `${lens}/next`, `${lens}/pair`, "/api/decks/layout-studies/default/next"]) {
    assertBlind(await send(path));
  }
  const { next } = await send(`${lens}/votes`, { body: { left: "option-b", right: "option-c", outcome: "left" } });
  assert.ok(next.pair);
  assertBlind(next);
  assertBlind(await send(`${lens}/next`));
  const undo = await send(`${lens}/undo`, { body: {}, status: 200 });
  assert.ok(undo.restored.left && undo.restored.right);
  assertBlind(undo);

  const arm = (layout) => ({ builder_family: "human", factors: { layout, generation: "2", parent_id: "overmind-c01", origin: "survivor" },
    payload: { title: "A layout study", body: "A quieter composition with generous spacing." } });
  const duel = await send("/api/duels", { body: { title: "Compare two layouts", varied_factor: "layout",
    arm_a_manifest: arm("narrow"), arm_b_manifest: arm("wide") } });
  assertBlind(duel);
  assertBlind(await send(`/api/duels/${duel.id}`));
  assertBlind(await send("/api/duels"));
});

test("Rank, Analyze and exports reveal exact lineage after a live vote by the requesting judge", async (t) => {
  const send = await setup(t);
  await send(`${deck}/items`, { body: { candidates } });
  const rank = `${lens}/rank?judge=all`;
  const elo = `${lens}/export/elo.json?judge=all`;
  const evalTrials = `${lens}/export/eval-trial.jsonl?judge=all`;
  const breakdown = {
    by_generation: [
      { generation: 1, candidates: 1, average_elo: 1484, win_rate: 0 },
      { generation: 2, candidates: 3, average_elo: 1505.3, win_rate: 2 / 3 },
    ],
    by_origin: [
      { origin: "survivor", candidates: 1, average_elo: 1516, win_rate: 1 },
      { origin: "mutation", candidates: 1, average_elo: 1516, win_rate: 1 },
      { origin: "wildcard", candidates: 1, average_elo: 1484, win_rate: 0 },
    ],
  };
  assertBlind(await send(rank));
  assertBlind(await send(elo));
  assert.deepEqual((await send("/api/flows")).lineage, []);
  for (const [left, right] of [["option-b", "overmind-c01"], ["option-c", "option-d"]]) {
    await send(`${lens}/votes`, { body: { left, right, outcome: "left", conviction: "clear" } });
  }
  for (const path of [rank, `${lens}/leaderboard?judge=all`]) {
    const result = await send(path);
    assert.deepEqual(byId(result.rows), expected);
    assert.deepEqual(result.generation_breakdown, breakdown);
  }
  const { lineage } = await send("/api/flows");
  assert.equal(lineage.length, 1);
  assert.equal(lineage[0].deck, "layout-studies/default");
  assert.deepEqual(byId(lineage[0].candidates), expected);
  assert.deepEqual(lineage[0].generation_breakdown, breakdown);
  assert.deepEqual(byId((await send(elo)).items), expected);
  const trials = (await send(evalTrials)).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(Object.fromEntries(trials.map(({ arm, metrics }) => [arm, lineageOf(metrics)])), expected);

  const judge = "other-reader";
  assertBlind(await send(rank, { judge }));
  assertBlind(await send(elo, { judge }));
  assert.doesNotMatch(await send(evalTrials, { judge }), /"(?:generation|parent_id|origin)":/);
  assert.deepEqual((await send("/api/flows", { judge })).lineage, []);
  for (let i = 0; i < 2; i++) await send(`${lens}/undo`, { body: {}, status: 200 });
  assertBlind(await send(rank));
  assert.deepEqual((await send("/api/flows")).lineage, []);
});

test("Elo JSON import round-trips lineage and a sync that omits it preserves it", async (t) => {
  const send = await setup(t, { blind: false });
  await send(`${deck}/items`, { body: { candidates } });
  const exported = await send(`${lens}/export/elo.json`);
  const importList = (items) => send("/api/lists/import", { body: { list: "copy", title: "Layout copy", text: JSON.stringify({ items }) } });
  await importList(exported.items);
  const path = "/api/lists/copy/lenses/overall/leaderboard";
  assert.deepEqual(byId((await send(path)).rows), expected);
  await importList([{ id: "option-c", title: "Updated study" }]);
  assert.deepEqual(byId((await send(path)).rows), expected);
});
