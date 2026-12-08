// node --test src/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  BASE_RATING, K_INITIAL, K_SETTLED, confidenceBand, expectedScore, kFor, latestLiveVote, leaderboard, liveVotes, makeRng,
  pairKey, progress, replayElo, roundProgress, selectForeverPair, selectPair, standardErrors,
} from "./elo.mjs";

const SUPERCORTEX_ELO = process.env.SUPERCORTEX_REF
  ? resolve(process.env.SUPERCORTEX_REF, "tools/elo/lib.mjs")
  : process.env.EVOKE_STAGE_DIR && resolve(process.env.EVOKE_STAGE_DIR, "legacy-ref/elo/lib.mjs");

let seq = 0;
const vote = (left, right, outcome, extra = {}) => ({ seq: ++seq, kind: "vote", lens: "craft", judge: "owner", left, right, outcome, at: `2026-12-03T00:00:${String(seq % 60).padStart(2, "0")}.000Z`, ...extra });
const retract = (target, extra = {}) => ({ seq: ++seq, kind: "retract", lens: "craft", judge: "owner", retracts: target.seq, ...extra });
const items = (n) => Array.from({ length: n }, (_, i) => ({ id: `i${String(i).padStart(3, "0")}`, title: `Item ${i}` }));

test("expected scores are symmetric and a tie between equals moves nothing", () => {
  assert.equal(expectedScore(1500, 1500), 0.5);
  assert.ok(Math.abs(expectedScore(1600, 1400) + expectedScore(1400, 1600) - 1) < 1e-15);
  const { ratings } = replayElo([vote("a", "b", "tie")]);
  assert.equal(ratings.get("a").rating, BASE_RATING);
  assert.equal(ratings.get("b").rating, BASE_RATING);
  assert.equal(ratings.get("a").ties, 1);
});

test("clear and historical null use full K, edges use half K on either side", () => {
  for (const [outcome, direction] of [["left", 1], ["right", -1]]) {
    for (const [conviction, move] of [[null, 16], ["clear", 16], ["edge", 8]]) {
      const { ratings } = replayElo([vote("a", "b", outcome, { conviction })]);
      assert.equal(ratings.get("a").rating, 1500 + direction * move);
      assert.equal(ratings.get("b").rating, 1500 - direction * move);
    }
  }
});

test("Both Weak lowers each rating against the quality floor even at unequal ratings", () => {
  const log = [vote("a", "b", "left"), vote("a", "b", "tie", { conviction: "both_weak" }), vote("a", "b", "both_weak")];
  const { ratings, trace } = replayElo(log);
  for (const step of trace.slice(1)) {
    for (const side of ["left", "right"]) {
      assert.equal(step.after[side], step.before[side] - 16 * expectedScore(step.before[side], BASE_RATING));
      assert.ok(step.after[side] < step.before[side]);
    }
  }
  for (const row of ratings.values()) assert.deepEqual([row.bothWeak, row.ties, row.games], [2, 0, 3]);
});

test("rounds use ceil(1.5 × entries) and report confidence separately from completion", () => {
  const ids = items(8).map((i) => i.id);
  const log = ids.map((id, i) => vote(id, ids[(i + 1) % ids.length], "tie"));
  log.push(vote(ids[0], ids[2], "left"));
  assert.equal(roundProgress({ items: ids, votes: log.slice(0, 5) }).label, "Ranking taking shape");
  assert.equal(roundProgress({ items: ids, votes: log }).label, "Rankings stabilizing");
  log.push(...[3, 4, 5].map((i) => vote(ids[0], ids[i], "tie")));
  assert.deepEqual(roundProgress({ items: ids, votes: log }), {
    judged: 12, target: 12, complete: true, converged: false, label: "Rankings still provisional",
  });
  const clearLead = Array.from({ length: 200 }, () => vote("a", "b", "left"));
  assert.equal(roundProgress({ items: ["a", "b"], votes: clearLead }).label, "Rankings converged");
  assert.equal(roundProgress({ items: ["a", "b", "c"], votes: clearLead }).converged, false);
  assert.equal(roundProgress({ items: ["a", "b", "c"], votes: [] }).target, 3);
  assert.equal(roundProgress({ items: ["a"], votes: [] }).complete, false);
});

test("K is 32 for an item's first 10 games, then 16", () => {
  assert.equal(kFor(0), K_INITIAL);
  assert.equal(kFor(9), K_INITIAL);
  assert.equal(kFor(10), K_SETTLED);
  assert.equal(kFor(10, { k: 24 }), 24);
  // Ten draws keep a at 1500; game 11 is a win at even odds, so a gains K_SETTLED / 2 and a fresh c loses K_INITIAL / 2.
  const log = Array.from({ length: 10 }, () => vote("a", "b", "tie"));
  log.push(vote("a", "c", "left"));
  const { ratings, trace } = replayElo(log);
  assert.equal(trace.at(-1).k.left, 16);
  assert.equal(trace.at(-1).k.right, 32);
  assert.equal(ratings.get("a").rating, 1500 + 8);
  assert.equal(ratings.get("c").rating, 1500 - 16);
});

test("replay is a pure function of the log: same votes, same ratings, every time", () => {
  const rng = makeRng("det");
  const ids = items(12).map((i) => i.id);
  const log = Array.from({ length: 300 }, () => {
    const a = ids[Math.floor(rng() * ids.length)];
    let b = ids[Math.floor(rng() * ids.length)];
    if (b === a) b = ids[(ids.indexOf(a) + 1) % ids.length];
    return vote(a, b, ["left", "right", "tie"][Math.floor(rng() * 3)]);
  });
  const one = JSON.stringify([...replayElo(log).ratings]);
  const two = JSON.stringify([...replayElo(structuredClone(log)).ratings]);
  assert.equal(one, two);
  const board = (l) => JSON.stringify(leaderboard(l, { items: items(12), lens: "craft" }));
  assert.equal(board(log), board([...log].reverse()), "records are replayed in seq order whatever order they arrive in");
});

test("a retraction removes exactly one vote by the same judge in the same lens", () => {
  const v1 = vote("a", "b", "left");
  const v2 = vote("b", "c", "right");
  const r2 = retract(v2);
  assert.deepEqual(liveVotes([v1, v2, r2]).map((v) => v.seq), [v1.seq]);
  // Ignored: another judge's retraction, a retraction in another lens, and a second retraction of the same vote.
  const foreign = retract(v1, { judge: "agent" });
  const otherLens = retract(v1, { lens: "work" });
  assert.deepEqual(liveVotes([v1, v2, foreign, otherLens]).map((v) => v.seq), [v1.seq, v2.seq]);
  const again = retract(v2);
  assert.deepEqual(liveVotes([v1, v2, r2, again]).map((v) => v.seq), [v1.seq]);
});

test("undo walks back one live vote at a time, per judge and lens", () => {
  const v1 = vote("a", "b", "left");
  const v2 = vote("a", "c", "tie", { note: "close" });
  const agent = vote("b", "c", "left", { judge: "agent" });
  let log = [v1, v2, agent];
  assert.equal(latestLiveVote(log, { judge: "owner", lens: "craft" }).seq, v2.seq);
  log = [...log, retract(v2)];
  assert.equal(latestLiveVote(log, { judge: "owner", lens: "craft" }).seq, v1.seq);
  log = [...log, retract(v1)];
  assert.equal(latestLiveVote(log, { judge: "owner", lens: "craft" }), null);
  assert.equal(latestLiveVote(log, { judge: "agent", lens: "craft" }).seq, agent.seq);
});

test("the leaderboard is byte-identical for the same log and excludes retracted votes", () => {
  const list = items(4);
  const [a, b] = [list[0].id, list[1].id];
  const v1 = vote(a, b, "left", { note: "sharper" });
  const v2 = vote(a, b, "right");
  const log = [v1, v2, retract(v2)];
  const first = JSON.stringify(leaderboard(log, { items: list, lens: "craft" }));
  assert.equal(JSON.stringify(leaderboard(structuredClone(log), { items: list, lens: "craft" })), first);
  const board = leaderboard(log, { items: list, lens: "craft" });
  assert.equal(board.judgments, 1);
  assert.equal(board.rows[0].id, a);
  assert.deepEqual([board.rows[0].wins, board.rows[0].losses, board.rows[0].ties], [1, 0, 0]);
  assert.deepEqual(board.rows[0].notes, ["sharper"]);
  assert.equal(board.rows[0].rank, 1);
  assert.equal(board.rows.at(-1).rank, 4);
  assert.ok(board.rows.every((r) => r.low < r.rating && r.rating < r.high));
});

test("lenses and judges are isolated: a judgment under one never moves another", () => {
  const list = items(3);
  const log = [vote("i000", "i001", "left"), vote("i000", "i001", "right", { lens: "work" }), vote("i001", "i002", "left", { judge: "agent" })];
  const craftOwner = leaderboard(log, { items: list, lens: "craft", judge: "owner" });
  assert.equal(craftOwner.judgments, 1);
  assert.equal(craftOwner.rows[0].id, "i000");
  const work = leaderboard(log, { items: list, lens: "work", judge: "owner" });
  assert.equal(work.rows[0].id, "i001");
  assert.equal(leaderboard(log, { items: list, lens: "craft", judge: null }).judgments, 2);
  assert.equal(leaderboard(log, { items: list, lens: "craft", judge: "agent" }).judgments, 1);
});

test("standard error shrinks with judgments and drives the confidence band", () => {
  const log = [];
  for (let i = 0; i < 30; i++) log.push(vote("a", "b", i % 3 ? "left" : "right"));
  const ses = [1, 5, 30].map((n) => {
    const slice = log.slice(0, n);
    return standardErrors(slice, replayElo(slice).ratings).get("a");
  });
  assert.ok(ses[0] > ses[1] && ses[1] > ses[2], `${ses}`);
  assert.equal(confidenceBand(2, 300), "uncalibrated");
  assert.equal(confidenceBand(5, 150), "settling");
  assert.equal(confidenceBand(14, 90), "settled");
  const board = leaderboard(log, { items: [{ id: "a", title: "A" }, { id: "b", title: "B" }, { id: "c", title: "C" }], lens: "craft" });
  assert.equal(board.rows.find((r) => r.id === "c").band, "uncalibrated");
  assert.equal(board.rows.find((r) => r.id === "a").band, "settled");
});

// ---- Pairing ----

/** Drive the selector like the app does: pick, judge with a hidden order, repeat. */
function simulate({ n, steps, seed = "sim", strength = (id) => Number(id.slice(1)), judge = null }) {
  const ids = items(n).map((i) => i.id);
  const log = [];
  const shown = [];
  for (let s = 0; s < Math.min(steps, n * (n - 1) / 2); s++) {
    const pair = selectPair({ items: ids, votes: log, seed: `${seed}|${s}` });
    shown.push(pair);
    const p = expectedScore(strength(pair.left) * 40, strength(pair.right) * 40);
    const r = makeRng(`${seed}|judge|${s}`)();
    log.push(vote(pair.left, pair.right, judge ? judge(pair, r) : r < p ? "left" : "right"));
  }
  return { ids, log, shown };
}

test("the same log, lens and seed give the same pair", () => {
  const { ids, log } = simulate({ n: 20, steps: 40 });
  const a = selectPair({ items: ids, votes: log, seed: "x" });
  const b = selectPair({ items: [...ids], votes: structuredClone(log), seed: "x" });
  assert.deepEqual(a, b);
  const seeds = new Set(Array.from({ length: 30 }, (_, i) => JSON.stringify(selectPair({ items: ids, votes: log, seed: `s${i}` }))));
  assert.ok(seeds.size > 1, "different seeds explore different pairs");
});

test("coverage first: every item is judged once before any is judged three times", () => {
  for (const n of [5, 9, 20, 51]) {
    const { ids, shown } = simulate({ n, steps: n * 2, seed: `cov${n}` });
    const seen = new Map();
    let firstFullCoverage = -1;
    shown.forEach((p, step) => {
      for (const id of [p.left, p.right]) seen.set(id, (seen.get(id) ?? 0) + 1);
      if (firstFullCoverage < 0 && ids.every((id) => seen.get(id))) firstFullCoverage = step;
      if (firstFullCoverage < 0) assert.ok(Math.max(...seen.values()) < 3, `n=${n}: an item reached 3 before full coverage at step ${step}`);
    });
    assert.ok(firstFullCoverage >= 0, `n=${n}: never covered every item`);
  }
});

for (const n of [2, 3, 4, 5, 6, 12]) {
  test(`finite selection exhausts all ${n}-item pairs exactly once`, () => {
    const total = n * (n - 1) / 2;
    for (let seed = 0; seed < 10; seed++) {
      const { ids, log, shown } = simulate({ n, steps: total, seed });
      assert.equal(new Set(shown.map(({ left, right }) => pairKey(left, right))).size, total);
      assert.ok(shown.every(({ left, right, priorMeetings }) => left !== right && priorMeetings === 0));
      assert.equal(selectPair({ items: ids, votes: log, seed }), null);
      const last = log.at(-1);
      const remaining = selectPair({ items: ids, votes: log.slice(0, -1), seed, recent: [[last.right, last.left]] });
      assert.equal(pairKey(remaining.left, remaining.right), pairKey(last.left, last.right));
    }
  });
}

test("finite selection rests items when an unjudged alternative exists", () => {
  const { shown } = simulate({ n: 12, steps: 30, seed: "rest" });
  for (let i = 2; i < shown.length; i++) {
    for (const id of [shown[i].left, shown[i].right]) {
      assert.ok(!shown.slice(i - 2, i).every(({ left, right }) => left === id || right === id));
    }
  }
  for (const items of [[], ["solo"]]) assert.equal(selectPair({ items, votes: [], seed: 1 }), null);
});

test("sides are randomized, so position bias can be measured", () => {
  const { shown } = simulate({ n: 30, steps: 400, seed: "sides" });
  const anchorLeft = shown.filter((p) => p.anchor === p.left).length;
  assert.ok(anchorLeft > 150 && anchorLeft < 250, `anchor shown left ${anchorLeft}/400 times`);
});

test("with equal coverage, the opponent is the close call, not the blowout", () => {
  // a and b tie three times (both stay at 1500); far beats low three times (~1546 vs ~1454). Every opponent has three
  // games and x has met none of them, so only the rating gap separates them: x (1500) must meet a or b.
  const log = [];
  for (let i = 0; i < 3; i++) log.push(vote("a", "b", "tie"));
  for (let i = 0; i < 3; i++) log.push(vote("far", "low", "left"));
  for (let s = 0; s < 20; s++) {
    const pair = selectPair({ items: ["x", "a", "b", "far", "low"], votes: log, seed: `close${s}`, recent: [] });
    assert.equal(pair.anchor, "x");
    const opponent = pair.left === "x" ? pair.right : pair.left;
    assert.ok(["a", "b"].includes(opponent), `seed ${s}: x met ${opponent}`);
  }
});

test("a skipped pair (passed as the most recent) is not served again", () => {
  const ids = items(6).map((i) => i.id);
  const first = selectPair({ items: ids, votes: [], seed: "skip" });
  const next = selectPair({ items: ids, votes: [], seed: "skip|1", recent: [[first.left, first.right]] });
  assert.notEqual(pairKey(next.left, next.right), pairKey(first.left, first.right));
});

test("adaptive pairing recovers a hidden order at about 12 judgments per item", () => {
  const n = 30;
  const { ids, log } = simulate({ n, steps: 6 * n, seed: "recover" });
  const board = leaderboard(log, { items: ids.map((id) => ({ id, title: id })), lens: "craft" });
  const rank = new Map(board.rows.map((r) => [r.id, r.rank]));
  const truth = [...ids].sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)));
  const d2 = truth.reduce((s, id, i) => s + (rank.get(id) - (i + 1)) ** 2, 0);
  const rho = 1 - (6 * d2) / (n * (n * n - 1));
  assert.ok(rho >= 0.9, `Spearman rho ${rho.toFixed(3)} < 0.9`);
});

test("choosing the next pair takes under 50 ms on 200 items and 5,000 judgments", () => {
  const ids = items(200).map((i) => i.id);
  const rng = makeRng("perf");
  const log = Array.from({ length: 5000 }, () => {
    const a = Math.floor(rng() * 200);
    const b = (a + 1 + Math.floor(rng() * 199)) % 200;
    return vote(ids[a], ids[b], rng() < 0.5 ? "left" : "right");
  });
  selectPair({ items: ids, votes: log, seed: "warm" });
  const t0 = performance.now();
  for (let i = 0; i < 10; i++) selectPair({ items: ids, votes: log, seed: `p${i}` });
  const per = (performance.now() - t0) / 10;
  assert.ok(per < 50, `${per.toFixed(1)} ms per pair`);
  const t1 = performance.now();
  leaderboard(log, { items: items(200), lens: "craft" });
  assert.ok(performance.now() - t1 < 200, "leaderboard over 200 ms");
});

test("finite coverage progress is capped at pair capacity", () => {
  assert.equal(progress({ judgments: 0, activeItems: 10 }).text, "0.0 judgments per item · about 2 minutes to a settled order");
  const mid = progress({ judgments: 30, activeItems: 10, msSamples: [2000, 2000, 2000] });
  assert.equal(mid.perItem, 6);
  assert.equal(mid.mark, 9);
  assert.equal(mid.remaining, 15);
  assert.equal(mid.text, "6.0 judgments per item · about a minute to a settled order");
  assert.equal(progress({ judgments: 45, activeItems: 10 }).text, "All unique pairs judged.");
  assert.equal(progress({ judgments: 60, activeItems: 10, finite: false }).text, "Settled. More judgments sharpen the edges.");
  assert.equal(progress({ judgments: 0, activeItems: 1 }).text, "");
});

test("constant-K replay matches supercortex.elo/v1 replay() to within 1e-9", async (t) => {
  // The reference algorithm, restated: zero-sum, winner-perspective update with the deck's k.
  const reference = (log, k) => {
    const r = new Map();
    const get = (id) => r.get(id) ?? 1500;
    for (const v of log) {
      const [w, l] = v.outcome === "right" ? [v.right, v.left] : [v.left, v.right];
      const delta = k * ((v.outcome === "tie" ? 0.5 : 1) - expectedScore(get(w), get(l)));
      r.set(w, get(w) + delta);
      r.set(l, get(l) - delta);
    }
    return r;
  };
  const { log } = simulate({ n: 15, steps: 200, seed: "parity", judge: (p, r) => (r < 0.15 ? "tie" : r < 0.6 ? "left" : "right") });
  const ours = replayElo(log, { k: 32 }).ratings;
  for (const [id, rating] of reference(log, 32)) assert.ok(Math.abs(ours.get(id).rating - rating) < 1e-9, id);

  if (!SUPERCORTEX_ELO || !existsSync(SUPERCORTEX_ELO)) return t.diagnostic("External Elo parity requires a reference checkout");
  const elo = await import(SUPERCORTEX_ELO);
  const ids = [...new Set(log.flatMap((v) => [v.left, v.right]))];
  const deck = { schema: "supercortex.elo/v1", deck: "parity", title: "parity", k: 32, createdAt: "", updatedAt: "", items: ids.map((id) => ({ id, title: id, meta: {}, rating: 1500, wins: 0, losses: 0, ties: 0, matches: 0, addedAt: "2026-12-03T00:00:00.000Z" })), votes: [] };
  for (const v of log) {
    const [winner, loser] = v.outcome === "right" ? [v.right, v.left] : [v.left, v.right];
    elo.applyVote(deck, { winner, loser, tie: v.outcome === "tie", now: new Date("2026-12-03T00:00:00Z") });
  }
  for (const it of elo.replay(deck).items) assert.ok(Math.abs(ours.get(it.id).rating - it.rating) < 1e-9, it.id);
});

test("Forever pairing sweeps every pair before revisiting and prioritizes low-match additions", () => {
  const ids = ["a", "b", "c", "d"];
  const votes = [];
  const seen = new Set();
  for (let index = 0; index < 6; index++) {
    const { left, right, revisiting } = selectForeverPair({ items: ids, votes, seed: index });
    const key = pairKey(left, right);
    assert.equal(revisiting, false);
    assert.ok(!seen.has(key));
    seen.add(key);
    votes.push(vote(left, right, "tie"));
  }
  for (let index = 0; index < 30; index++) {
    const { left, right, revisiting } = selectForeverPair({ items: ids, votes, seed: index });
    assert.equal(revisiting, true);
    assert.notEqual(pairKey(left, right), pairKey(votes.at(-1).left, votes.at(-1).right));
    votes.push(vote(left, right, "tie"));
  }
  const expanded = [...ids, "fresh-one", "fresh-two"];
  const pick = selectForeverPair({ items: expanded, votes, seed: "two new references" });
  assert.equal(pairKey(pick.left, pick.right), pairKey("fresh-one", "fresh-two"));
  assert.equal(pick.revisiting, false);
});

test("Forever revisits favor close Elo when comparisons are equally frequent", () => {
  const ids = ["a", "b", "c"];
  const votes = [vote("a", "b", "left"), vote("a", "c", "left"), vote("b", "c", "tie")];
  const pick = selectForeverPair({ items: ids, votes, seed: 1, previous: ["a", "b"] });
  assert.equal(pairKey(pick.left, pick.right), pairKey("b", "c"));
  assert.equal(pick.revisiting, true);
});

test("Forever revisits avoid recent repeats and break equal-information ties by oldest comparison", () => {
  const ids = ["a", "b", "c"];
  const votes = [vote("b", "c", "tie"), vote("a", "c", "tie"), vote("a", "b", "tie")];
  const pick = () => selectForeverPair({ items: ids, votes, seed: "recency" });
  assert.equal(pairKey(pick().left, pick().right), pairKey("b", "c"));
  votes.push(vote("a", "b", "tie"));
  assert.equal(pairKey(pick().left, pick().right), pairKey("b", "c"));
});

test("Forever pairing needs two active candidates and permits a repeat for exactly two", () => {
  const votes = [vote("a", "b", "tie")];
  assert.equal(selectForeverPair({ items: ["a"], votes, seed: 1 }), null);
  const pick = selectForeverPair({ items: ["a", "b"], votes, seed: 1 });
  assert.equal(pairKey(pick.left, pick.right), pairKey("a", "b"));
  assert.equal(pick.revisiting, true);
});
