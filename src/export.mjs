// Export formats, as pure functions over log records. PRODUCT.md *The vote log* and *Interop and headless use*.
import { TASTE_TAGS } from "./taste.mjs";
import { liveVotes, replayElo } from "./elo.mjs";
import { lineageOf, withoutLineage } from "./lineage.mjs";

/**
 * `votes.jsonl` for one list: every judgment and every retraction, in order of record, as `verdict.vote/v1`.
 * `seq` is renumbered 1, 2, 3 … within the list (gap-free, [LOG-2]) and `retracts` follows the renumbering.
 */
export function votesJsonl(records, { list }) {
  const sorted = [...records].sort((a, b) => a.seq - b.seq);
  const seqOf = new Map(sorted.map((r, i) => [r.seq, i + 1]));
  const lines = sorted.map((r) => {
    const base = { schema: "verdict.vote/v1", seq: seqOf.get(r.seq), at: r.at, kind: r.kind, list, lens: r.lens, judge: r.judge };
    if (r.kind === "retract") return { ...base, retracts: seqOf.get(r.retracts) };
    const tie = r.outcome === "tie";
    const [winner, loser] = r.outcome === "right" ? [r.right, r.left] : [r.left, r.right];
    const rec = { ...base, left: r.left, right: r.right, winner, loser, tie };
    if (r.conviction) rec.conviction = r.conviction;
    if (Number.isInteger(r.ms)) rec.ms = r.ms;
    if (r.note) rec.note = r.note;
    return { ...rec, ...tasteFields(r) };
  });
  return lines.map((l) => JSON.stringify(l)).join("\n") + (lines.length ? "\n" : "");
}

/**
 * `eval-trial/v1` rows: two per live judgment, one per item, so tools/eval-pipe can compare items head to head.
 * `judge` null pools every judge. `commit` is the first 12 hex of the SHA-256 of the list's items at export.
 */
export function evalTrialRows(records, { list, lens, judge = null, commit, repo = "verdict", candidates = null }) {
  const votes = liveVotes(records).filter((v) => v.lens === lens && (judge === null || v.judge === judge));
  const trials = new Map();
  const rows = [];
  for (const v of votes) {
    const [a, b] = [v.left, v.right].sort();
    const caseId = `${a}~${b}`;
    const key = `${v.judge}\u0000${caseId}`;
    const trial = (trials.get(key) ?? 0) + 1;
    trials.set(key, trial);
    const tie = v.outcome === "tie";
    const winner = tie ? null : v.outcome === "left" ? v.left : v.right;
    for (const [arm, opponent, side] of [[v.left, v.right, "left"], [v.right, v.left, "right"]]) {
      rows.push({
        schema: "eval-trial/v1",
        ts: v.at,
        repo,
        suite: `${list}/${lens}`,
        case_id: caseId,
        commit,
        arm,
        model: v.judge,
        reasoning: "none",
        trial,
        k: 1,
        ok: !tie && winner === arm,
        duration_ms: Number.isInteger(v.ms) ? v.ms : 0,
        metrics: { lens, opponent, seq: v.seq, tie, side, ...(v.conviction ? { conviction: v.conviction } : {}), ...candidates?.get(arm) },
      });
    }
  }
  return rows;
}

export const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");

/**
 * One lens for one judge as a complete `supercortex.elo/v1` deck that tools/elo loads as-is ([API-2]). The deck's
 * ratings are a constant-K, zero-sum replay (the format's own semantics), so `replay()` reproduces them exactly.
 * Use votes.jsonl for a lossless export of conviction.
 * `items` are the list's items: every active lens item, plus any item a live judgment names.
 */
export function eloDeck(records, { list, lens, title, k = 32, items, activeIds, judge = null, now, revealLineage = true }) {
  const votes = liveVotes(records).filter((v) => v.lens === lens && (judge === null || v.judge === judge));
  const named = new Set(votes.flatMap((v) => [v.left, v.right]));
  const deckItems = items.filter((it) => activeIds.has(it.id) || named.has(it.id));
  const { ratings, trace } = replayElo(votes.map(({ conviction, ...vote }) => vote), { items: deckItems.map((it) => it.id), k });
  const deckVotes = votes.map((v, i) => {
    const t = trace[i];
    const tie = v.outcome === "tie";
    const leftWon = v.outcome !== "right";
    const [winner, loser] = leftWon ? [v.left, v.right] : [v.right, v.left];
    const before = leftWon ? { winner: t.before.left, loser: t.before.right } : { winner: t.before.right, loser: t.before.left };
    const after = leftWon ? { winner: t.after.left, loser: t.after.right } : { winner: t.after.right, loser: t.after.left };
    return { seq: i + 1, at: v.at, winner, loser, tie, k, before, after, ...(v.note ? { note: v.note } : {}), ...tasteFields(v) };
  });
  const createdAt = items.reduce((min, it) => (it.createdAt < min ? it.createdAt : min), now);
  return {
    schema: "supercortex.elo/v1",
    deck: `${list}.${lens}`.slice(0, 64),
    title,
    k,
    createdAt,
    updatedAt: votes.at(-1)?.at ?? createdAt,
    items: deckItems.map((it) => {
      const r = ratings.get(it.id);
      const meta = { ...it.meta };
      if (!revealLineage && meta.provenance) meta.provenance = withoutLineage(meta.provenance);
      return { id: it.id, title: it.title, meta, ...(revealLineage ? lineageOf(it) : {}),
        rating: r.rating, wins: r.wins, losses: r.losses, ties: r.ties, matches: r.games, addedAt: it.createdAt };
    }),
    votes: deckVotes,
    ...(votes.some((v) => v.taste_tags?.length) ? { taste_tag_summary: tasteTagSummary(votes) } : {}),
  };
}

export function tasteFields({ taste_note, taste_tags }) {
  return {
    ...(taste_note ? { taste_note } : {}),
    ...(taste_tags?.length ? { taste_tags } : {}),
  };
}

// A tag describes the whole comparison, so count the vote's verdict without guessing which candidate the chip describes.
export function tasteTagSummary(votes) {
  return TASTE_TAGS.map((tag) => {
    const verdicts = {};
    let total = 0;
    for (const vote of votes) {
      if (!vote.taste_tags?.includes(tag)) continue;
      const verdict = vote.conviction === "both_weak" ? "both_weak" : vote.outcome;
      verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
      total += 1;
    }
    return { tag, total, verdicts };
  }).sort((a, b) => b.total - a.total);
}

export function tasteExport(votes) {
  votes.sort((a, b) => b.at.localeCompare(a.at));
  return { schema: "verdict.taste/v1", votes, taste_tag_summary: tasteTagSummary(votes) };
}
