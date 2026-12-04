// node --test src/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { eloDeck, evalTrialRows, jsonl, votesJsonl } from "./export.mjs";

const reference = process.env.SUPERCORTEX_REF;
const EVAL_PIPE = reference && resolve(reference, "tools/eval-pipe/src/schema.mjs");
const ELO = reference ? resolve(reference, "tools/elo/lib.mjs")
  : process.env.EVOKE_STAGE_DIR && resolve(process.env.EVOKE_STAGE_DIR, "legacy-ref/elo/lib.mjs");

const at = (n) => `2026-12-03T10:00:${String(n).padStart(2, "0")}.000Z`;
// Global seqs (as in D1) with gaps, because other lists share the table.
const records = [
  { seq: 10, kind: "vote", lens: "craft", judge: "owner", left: "stripe", right: "linear", outcome: "left", note: "the type does the work", ms: 1840, at: at(1) },
  { seq: 14, kind: "vote", lens: "craft", judge: "owner", left: "linear", right: "stripe", outcome: "right", note: null, ms: null, at: at(2) },
  { seq: 15, kind: "retract", lens: "craft", judge: "owner", retracts: 14, at: at(3) },
  { seq: 21, kind: "vote", lens: "craft", judge: "agent", left: "warp", right: "linear", outcome: "tie", note: null, ms: 900, at: at(4) },
  { seq: 30, kind: "vote", lens: "work", judge: "owner", left: "warp", right: "stripe", outcome: "right", note: null, ms: 1200, at: at(5) },
  { seq: 31, kind: "vote", lens: "craft", judge: "owner", left: "stripe", right: "linear", outcome: "left", note: null, ms: 1500, at: at(6) },
];

test("votes.jsonl holds every judgment and undo as verdict.vote/v1, renumbered gap-free ([LOG-2])", () => {
  const lines = votesJsonl(records, { list: "companies" }).trimEnd().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.seq), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(lines[0], { schema: "verdict.vote/v1", seq: 1, at: at(1), kind: "vote", list: "companies", lens: "craft", judge: "owner", left: "stripe", right: "linear", winner: "stripe", loser: "linear", tie: false, ms: 1840, note: "the type does the work" });
  assert.deepEqual([lines[1].winner, lines[1].loser], ["stripe", "linear"], "a right-side win names the right item as winner");
  assert.deepEqual(lines[2], { schema: "verdict.vote/v1", seq: 3, at: at(3), kind: "retract", list: "companies", lens: "craft", judge: "owner", retracts: 2 });
  assert.equal(lines[3].tie, true);
  assert.equal("note" in lines[1], false, "optional fields are omitted, not null");
  assert.equal("ms" in lines[1], false);
  assert.equal(votesJsonl([], { list: "x" }), "");
});

/** eval-trial/v1's field contract (tools/eval-pipe/src/schema.mjs), restated so this test runs anywhere. */
function validateTrial(row) {
  const str = (v) => typeof v === "string" && v.trim() !== "";
  const want = {
    schema: (v) => v === "eval-trial/v1", ts: (v) => str(v) && !Number.isNaN(Date.parse(v)), repo: str, suite: str, case_id: str, commit: str, arm: str, model: str, reasoning: str,
    trial: (v) => Number.isInteger(v) && v >= 1, k: (v) => Number.isInteger(v) && v >= 1, ok: (v) => typeof v === "boolean",
    duration_ms: (v) => typeof v === "number" && v >= 0, metrics: (v) => v && typeof v === "object" && Object.values(v).every((x) => x === null || ["string", "number", "boolean"].includes(typeof x)),
  };
  const errors = Object.keys(row).filter((k) => !(k in want)).map((k) => `unknown ${k}`);
  for (const [k, ok] of Object.entries(want)) if (!ok(row[k])) errors.push(`bad ${k}`);
  return errors;
}

test("eval-trial/v1: two rows per live judgment, valid, with per-judge trial numbering ([API-3])", async (t) => {
  const rows = evalTrialRows(records, { list: "companies", lens: "craft", judge: null, commit: "0123456789ab" });
  assert.equal(rows.length, 6, "three live craft judgments (one retracted, one in another lens) → six rows");
  for (const r of rows) assert.deepEqual(validateTrial(r), [], JSON.stringify(r));
  const [w, l] = rows;
  assert.deepEqual([w.arm, w.ok, w.metrics.side, w.metrics.opponent, w.case_id, w.suite, w.model, w.duration_ms], ["stripe", true, "left", "linear", "linear~stripe", "companies/craft", "owner", 1840]);
  assert.deepEqual([l.arm, l.ok, l.metrics.side], ["linear", false, "right"]);
  const tie = rows.filter((r) => r.metrics.tie);
  assert.equal(tie.length, 2);
  assert.ok(tie.every((r) => r.ok === false && r.model === "agent"));
  const second = rows.filter((r) => r.case_id === "linear~stripe" && r.model === "owner" && r.arm === "stripe");
  assert.deepEqual(second.map((r) => r.trial), [1, 2], "the owner's second live judgment of the pair is trial 2");
  const identities = rows.map((r) => JSON.stringify([r.repo, r.suite, r.case_id, r.commit, r.arm, r.model, r.reasoning, r.trial]));
  assert.equal(new Set(identities).size, rows.length, "no duplicate trial identities");
  assert.equal(evalTrialRows(records, { list: "companies", lens: "craft", judge: "agent", commit: "x" }).length, 2);

  if (!EVAL_PIPE || !existsSync(EVAL_PIPE)) return t.diagnostic("External eval-pipe validation requires a full reference checkout");
  const { validateReport } = await import(EVAL_PIPE);
  const report = validateReport(jsonl(rows));
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.equal(report.valid, 6);
});

const listItems = ["stripe", "linear", "warp", "vercel"].map((id, i) => ({ id, title: id[0].toUpperCase() + id.slice(1), meta: { n: i }, createdAt: "2026-12-01T00:00:00.000Z" }));

test("elo/v1 decks carry the live judgments in order with ratings a constant-K replay reproduces ([API-2])", async (t) => {
  const deck = eloDeck(records, { list: "companies", lens: "craft", title: "Companies · Craft", k: 32, items: listItems, activeIds: new Set(["stripe", "linear", "vercel"]), judge: "owner", now: "2026-12-03T12:00:00.000Z" });
  assert.equal(deck.schema, "supercortex.elo/v1");
  assert.equal(deck.deck, "companies.craft");
  assert.equal(deck.k, 32);
  assert.deepEqual(deck.items.map((i) => i.id), ["stripe", "linear", "vercel"], "active items plus any item a live judgment names");
  assert.deepEqual(deck.votes.map((v) => [v.seq, v.winner, v.loser, v.tie, v.note ?? null]), [[1, "stripe", "linear", false, "the type does the work"], [2, "stripe", "linear", false, null]]);
  const stripe = deck.items.find((i) => i.id === "stripe");
  assert.deepEqual([stripe.wins, stripe.losses, stripe.matches], [2, 0, 2]);
  assert.equal(deck.updatedAt, at(6));
  assert.ok(Math.abs(stripe.rating - deck.votes[1].after.winner) < 1e-12);

  const pooled = eloDeck(records, { list: "companies", lens: "craft", title: "t", k: 32, items: listItems, activeIds: new Set(), judge: null, now: at(9) });
  assert.ok(pooled.items.some((i) => i.id === "warp"), "a judged item outside the active set still appears");

  if (!ELO || !existsSync(ELO)) return t.diagnostic("External Elo validation requires a reference checkout");
  const elo = await import(ELO);
  const path = join(mkdtempSync(join(tmpdir(), "verdict-deck-")), "deck.json");
  writeFileSync(path, JSON.stringify(pooled));
  const loaded = elo.loadDeck(path);
  const replayed = elo.replay(loaded);
  for (const it of replayed.items) {
    const stored = pooled.items.find((x) => x.id === it.id);
    assert.ok(Math.abs(it.rating - stored.rating) < 1e-9, `${it.id}: replay ${it.rating} vs stored ${stored.rating}`);
    assert.deepEqual([it.wins, it.losses, it.ties, it.matches], [stored.wins, stored.losses, stored.ties, stored.matches]);
  }
});
