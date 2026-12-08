// Verdict's rating and pairing engine. Pure, zero-dependency ESM: no I/O, no clock, no ambient randomness.
// Everything here is a view computed from the append-only vote log.
//
// A log record (as read from the `votes` table, in seq order):
//   { seq, kind: "vote",    lens, judge, left, right, outcome: "left"|"right"|"tie", note?, ms?, at }
//   { seq, kind: "retract", lens, judge, retracts: <seq of the vote it cancels>, at }

export const BASE_RATING = 1500;
const WEAK_WEIGHT = 0.5;
/** Verdict's Elo schedule: K = 32 while an item is new, 16 once it has played 10 live games. */
export const K_INITIAL = 32;
export const K_SETTLED = 16;
export const K_THRESHOLD = 10;
/** The settled-order mark: judgments per item (2 × judgments / active items). */
export const SETTLED_MARK = 12;
/** Standard-error cut-offs (Elo points) for the confidence band. */
export const SE_SETTLED = 100;
export const MIN_GAMES_CALIBRATED = 3;

const LN10_OVER_400 = Math.LN10 / 400;

/** Expected score of A against B on the logistic Elo curve (base 10, scale 400). */
export const expectedScore = (ra, rb) => 1 / (1 + 10 ** ((rb - ra) / 400));

/** A's score for a judgment: 1 for a win, 0.5 for a tie, 0 for a loss. */
export function scoreFor(outcome) {
  if (outcome === "left") return 1;
  if (outcome === "right") return 0;
  if (outcome === "tie") return 0.5;
  throw new TypeError(`unknown outcome ${JSON.stringify(outcome)}`);
}

export const isBothWeak = (vote) => vote.conviction === "both_weak" || vote.outcome === "both_weak";
export const convictionWeight = (conviction) => conviction === "edge" ? 0.5 : conviction === "both_weak" ? WEAK_WEIGHT : 1;

/** Validate conviction after normalizing a Both Weak judgment to the existing tie slot. */
export function validConviction(conviction, tied) {
  return conviction == null || conviction === "clear" ||
    (tied ? conviction === "both_weak" : conviction === "edge");
}

export const pairCapacity = (count) => count * (count - 1) / 2;
export const judgedPairs = (votes) => new Set(votes.map(({ left, right }) => pairKey(left, right)));

export const pairKey = (a, b) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

/**
 * Live judgments: votes that no retraction cancels, in seq order. A retraction only counts when it names an
 * earlier vote by the same judge in the same lens that is not already retracted; anything else
 * is ignored rather than trusted.
 */
export function liveVotes(records) {
  const sorted = [...records].sort((a, b) => a.seq - b.seq);
  const votes = new Map();
  const retracted = new Set();
  for (const r of sorted) {
    if (r.kind === "vote") votes.set(r.seq, r);
    else if (r.kind === "retract") {
      const target = votes.get(r.retracts);
      if (target && !retracted.has(r.retracts) && target.judge === r.judge && target.lens === r.lens) retracted.add(r.retracts);
    }
  }
  return sorted.filter((r) => r.kind === "vote" && !retracted.has(r.seq));
}

/** The latest live vote by `judge` in `lens`: what undo retracts next. */
export function latestLiveVote(records, { judge, lens }) {
  const live = liveVotes(records).filter((v) => v.judge === judge && v.lens === lens);
  return live.at(-1) ?? null;
}

/** K for an item about to play its (games + 1)th game. `k` overrides the schedule with a constant K. */
export function kFor(games, { k } = {}) {
  if (k !== undefined) return k;
  return games < K_THRESHOLD ? K_INITIAL : K_SETTLED;
}

function freshState(id) {
  return { id, rating: BASE_RATING, wins: 0, losses: 0, ties: 0, bothWeak: 0, games: 0 };
}

/**
 * Replay live votes in seq order. Each side uses its scheduled K unless a constant K is supplied.
 * Both Weak records two half-K losses against the quality floor. Items new to the log start at 1500.
 */
export function replayElo(votes, { items = [], k } = {}) {
  const state = new Map(items.map((id) => [id, freshState(id)]));
  const get = (id) => {
    if (!state.has(id)) state.set(id, freshState(id));
    return state.get(id);
  };
  const trace = [];
  for (const v of votes) {
    const a = get(v.left);
    const b = get(v.right);
    const weak = isBothWeak(v);
    const sa = weak ? 0 : scoreFor(v.outcome);
    const ea = expectedScore(a.rating, b.rating);
    const weight = weak ? WEAK_WEIGHT : convictionWeight(v.conviction);
    const ka = kFor(a.games, { k }) * weight;
    const kb = kFor(b.games, { k }) * weight;
    const before = { left: a.rating, right: b.rating };
    if (weak) {
      a.rating -= ka * expectedScore(a.rating, BASE_RATING);
      b.rating -= kb * expectedScore(b.rating, BASE_RATING);
      a.bothWeak += 1;
      b.bothWeak += 1;
    } else {
      a.rating += ka * (sa - ea);
      b.rating -= kb * (sa - ea);
      if (sa === 1) { a.wins += 1; b.losses += 1; }
      else if (sa === 0) { b.wins += 1; a.losses += 1; }
      else { a.ties += 1; b.ties += 1; }
    }
    a.games += 1;
    b.games += 1;
    trace.push({ seq: v.seq, before, after: { left: a.rating, right: b.rating }, k: { left: ka, right: kb } });
  }
  return { ratings: state, trace };
}

/**
 * Standard error of each rating (Elo points) from the Fisher information of the logistic model at the replayed
 * ratings, with a weak prior of one virtual tie against an average item so a one-game item is never "certain".
 */
export function standardErrors(votes, ratings) {
  const info = new Map([...ratings.keys()].map((id) => [id, 0.25]));
  for (const v of votes) {
    const weak = isBothWeak(v);
    const weight = weak ? WEAK_WEIGHT : convictionWeight(v.conviction);
    for (const [id, opponent] of [[v.left, v.right], [v.right, v.left]]) {
      const p = expectedScore(ratings.get(id).rating, weak ? BASE_RATING : ratings.get(opponent).rating);
      info.set(id, info.get(id) + weight * p * (1 - p));
    }
  }
  return new Map([...info].map(([id, i]) => [id, 1 / (LN10_OVER_400 * Math.sqrt(i))]));
}

/** uncalibrated: under 3 games. settled: standard error at most 100 points. settling: in between. */
export function confidenceBand(games, se) {
  if (games < MIN_GAMES_CALIBRATED) return "uncalibrated";
  return se <= SE_SETTLED ? "settled" : "settling";
}

const round1 = (x) => Math.round(x * 10) / 10;

/**
 * The Elo leaderboard for one lens and one judge filter (same inputs, byte-identical JSON).
 * `items` are the active, lens-matching items: [{ id, title, ... }]. Votes naming other items are skipped.
 */
export function leaderboard(records, { items, lens, judge = null }) {
  const ids = new Set(items.map((i) => i.id));
  const votes = liveVotes(records).filter((v) => v.lens === lens && (judge === null || v.judge === judge) && ids.has(v.left) && ids.has(v.right));
  const { ratings } = replayElo(votes, { items: items.map((i) => i.id) });
  const se = standardErrors(votes, ratings);
  const notes = new Map();
  for (const v of votes) {
    if (!v.note) continue;
    for (const id of [v.left, v.right]) {
      if (!notes.has(id)) notes.set(id, []);
      notes.get(id).push({ seq: v.seq, note: v.note });
    }
  }
  const rows = items.map((item) => {
    const r = ratings.get(item.id);
    const e = se.get(item.id);
    return {
      id: item.id,
      title: item.title,
      rating: round1(r.rating),
      se: round1(e),
      low: round1(r.rating - 1.96 * e),
      high: round1(r.rating + 1.96 * e),
      band: confidenceBand(r.games, e),
      wins: r.wins,
      losses: r.losses,
      ties: r.ties,
      bothWeak: r.bothWeak,
      games: r.games,
      notes: [...new Set((notes.get(item.id) ?? []).map((n) => n.note).reverse())].slice(0, 3),
      _exact: r.rating,
    };
  });
  rows.sort((a, b) => b._exact - a._exact || b.games - a.games || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    model: "elo",
    lens,
    judge: judge ?? "all",
    judgments: votes.length,
    rows: rows.map(({ _exact, ...row }, i) => ({ rank: i + 1, ...row })),
  };
}

/** A short judging round with a separate signal for confidence in the lead. */
export function roundProgress({ items, votes, finite = true }) {
  const judged = finite ? judgedPairs(votes).size : votes.length;
  const capacity = finite ? pairCapacity(items.length) : Infinity;
  const target = items.length < 2 ? 0 : Math.min(capacity, Math.ceil(items.length * 1.5));
  const { ratings } = replayElo(votes, { items });
  const rows = [...ratings.values()].sort((a, b) => b.rating - a.rating);
  const [first, second] = rows;
  const errors = standardErrors(votes, ratings);
  const upper = (r) => r.rating + 1.96 * errors.get(r.id);
  const calibrated = rows.every((r) => r.games >= MIN_GAMES_CALIBRATED);
  const covered = rows.filter((r) => r.games >= 2).length;
  const converged = Boolean(second && calibrated &&
    first.rating - 1.96 * errors.get(first.id) > Math.max(...rows.slice(1).map(upper)));
  const complete = target > 0 && (judged >= target || converged);
  let label = "Ranking taking shape";
  if (converged) label = "Rankings converged";
  else if (complete) label = "Rankings still provisional";
  else if (second && judged >= Math.ceil(target * 0.75) && covered >= Math.ceil(items.length / 2)
    && first.rating - second.rating >= K_SETTLED / 2) label = "Rankings stabilizing";
  return { judged, target, complete, converged, label };
}

// ---- Pairing ----

/** Seeded PRNG: FNV-1a over the seed string, then mulberry32. Same seed, same stream, on every machine. */
export function makeRng(seed) {
  let h = 2166136261 >>> 0;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The next pair for one judge under one lens: the pair whose answer teaches the most.
 *
 * 1. Anchor: the eligible item with the fewest live judgments (under-sampled, highest uncertainty first).
 * 2. Opponent: lowest cost among unjudged pairs = 10 × opponent judgments + |Δelo| / 10, the benchmarked
 *    reference selector from supercortex tools/elo, so close calls between uncertain items win.
 * 3. Sides: random.
 *
 * `votes` are this judge's live votes in this lens, in seq order. `history` includes retracted judgments.
 * `recent` lists the pairs most recently shown,
 * newest first (normally derived from `votes`; a skipped pair is prepended by the caller). Pairing rules
 * prevent an item from facing itself or revisiting a judged pair. Prefer to skip the last shown pair and
 * rest items shown twice consecutively when at least four are active.
 */
export function selectPair({ items, votes, seed, recent, history = votes }) {
  const ids = [...new Set(items)];
  if (ids.length < 2) return null;
  const rng = makeRng(seed);
  const jitter = new Map(ids.map((id) => [id, rng()]));
  const active = new Set(ids);
  const counted = votes.filter((v) => active.has(v.left) && active.has(v.right));
  const { ratings } = replayElo(counted, { items: ids });
  const met = judgedPairs(history.filter((v) => active.has(v.left) && active.has(v.right)));
  if (met.size === pairCapacity(ids.length)) return null;

  const shown = (recent ?? counted.slice(-2).reverse().map((v) => [v.left, v.right])).filter(Boolean);
  const lastKey = shown[0] ? pairKey(shown[0][0], shown[0][1]) : null;
  const tired = new Set();
  if (ids.length >= 4 && shown.length >= 2) {
    for (const id of shown[0]) if (shown[1].includes(id)) tired.add(id);
  }
  const forbidPair = ids.length > 2 && lastKey !== null;

  const choose = (allowTired, allowSkipped) => {
    const pool = ids.filter((id) => allowTired || !tired.has(id));
    if (pool.length < 2) return null;
    const anchors = [...pool].sort((a, b) => ratings.get(a).games - ratings.get(b).games || jitter.get(a) - jitter.get(b));
    for (const anchor of anchors) {
      let best = null;
      for (const id of pool) {
        if (id === anchor) continue;
        const key = pairKey(anchor, id);
        if (met.has(key) || (!allowSkipped && forbidPair && key === lastKey)) continue;
        const cost = 10 * ratings.get(id).games + Math.abs(ratings.get(id).rating - ratings.get(anchor).rating) / 10 + jitter.get(id) * 1e-3;
        if (!best || cost < best.cost) best = { id, cost };
      }
      if (best) return { anchor, opponent: best.id };
    }
    return null;
  };
  // Rest items and honor skips while unjudged alternatives remain.
  const pick = choose(false, false) ?? choose(true, false) ?? choose(true, true);
  const [left, right] = rng() < 0.5 ? [pick.anchor, pick.opponent] : [pick.opponent, pick.anchor];
  return { left, right, anchor: pick.anchor, priorMeetings: 0 };
}

/** Sweep unseen pairs before revisiting close comparisons with a discount for recent repeats. */
export function selectForeverPair({ items, votes, seed, previous }) {
  const ids = [...new Set(items)];
  if (ids.length < 2) return null;
  const active = new Set(ids);
  const counted = votes.filter((v) => active.has(v.left) && active.has(v.right));
  const { ratings } = replayElo(counted, { items: ids });
  const sweepSize = ids.length * (ids.length - 1) / 2;
  const recentStart = counted.length - sweepSize;
  const history = new Map();
  counted.forEach((v, index) => {
    const key = pairKey(v.left, v.right);
    const meetings = history.get(key) ?? { recent: 0 };
    if (index >= recentStart) meetings.recent++;
    meetings.last = index;
    history.set(key, meetings);
  });

  const latest = votes.at(-1);
  const previousKey = previous ? pairKey(...previous) : latest && pairKey(latest.left, latest.right);
  const rng = makeRng(seed);
  let unseen = null;
  let revisit = null;
  for (const [index, left] of ids.entries()) {
    const a = ratings.get(left);
    for (let j = index + 1; j < ids.length; j++) {
      const right = ids[j];
      const key = pairKey(left, right);
      if (ids.length >= 3 && key === previousKey) continue;

      const b = ratings.get(right);
      const meeting = history.get(key);
      const jitter = rng();
      if (!meeting) {
        const fewest = Math.min(a.games, b.games);
        const total = a.games + b.games;
        if (!unseen || (fewest - unseen.fewest || total - unseen.total || jitter - unseen.jitter) < 0) {
          unseen = { left, right, fewest, total, jitter };
        }
      } else {
        const p = expectedScore(0, Math.abs(a.rating - b.rating));
        const information = p * (1 - p) / (1 + meeting.recent);
        if (!revisit || (revisit.information - information || meeting.last - revisit.last || jitter - revisit.jitter) < 0) {
          revisit = { left, right, information, last: meeting.last, jitter };
        }
      }
    }
  }

  const { left, right } = unseen ?? revisit;
  const sides = rng() < 0.5 ? { left, right } : { left: right, right: left };
  return { ...sides, revisiting: history.size === sweepSize };
}

/**
 * Progress toward a settled order, as information and never a score: judgments per item against the mark of 12,
 * and a plain estimate of the time left at the judge's own median pace.
 */
export function progress({ judgments, activeItems, msSamples = [], finite = true }) {
  const perItem = activeItems > 0 ? (2 * judgments) / activeItems : 0;
  const target = Math.min(Math.ceil((SETTLED_MARK * activeItems) / 2), finite ? pairCapacity(activeItems) : Infinity);
  const needed = Math.max(0, target - judgments);
  const samples = msSamples.filter((ms) => Number.isFinite(ms) && ms > 0).slice(-50).sort((a, b) => a - b);
  const paceMs = samples.length >= 3 ? samples[Math.floor(samples.length / 2)] : 2500;
  const minutes = Math.ceil((needed * paceMs) / 60000);
  const settled = activeItems >= 2 && needed === 0;
  const perItemText = `${perItem.toFixed(1)} judgments per item`;
  let text;
  if (activeItems < 2) text = "";
  else if (finite && judgments === pairCapacity(activeItems)) text = "All unique pairs judged.";
  else if (settled) text = "Settled. More judgments sharpen the edges.";
  else if (minutes <= 1) text = `${perItemText} · about a minute to a settled order`;
  else text = `${perItemText} · about ${minutes} minutes to a settled order`;
  return { judgments, activeItems, perItem: round1(perItem), mark: activeItems ? 2 * target / activeItems : SETTLED_MARK, remaining: needed, minutes, settled, text };
}
