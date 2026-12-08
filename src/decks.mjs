import { proxiedMedia, visualPreview } from "./media.mjs";
// The Deck Queue projects one default lens per list and every open blind duel.
import { tasteExport, tasteFields } from "./export.mjs";
import { listOpenDuelDecks } from "./duels.mjs";
import { isBothWeak, leaderboard, liveVotes, judgedPairs, pairCapacity, progress, roundProgress } from "./elo.mjs";
import { isAestheticList } from "./import.mjs";
import { canRevealLineage, generationBreakdown, lineageOf, usesLineage } from "./lineage.mjs";
import { getList, getRecords, visualReadiness, lensItems, listDeckInputs, listLists, tasteFromRow } from "./store.mjs";

/** A judge is `frontier` when it is a Frontier seat or a service identity, else `human`. */
export const judgeKind = (judge, frontierJudges = {}) =>
  typeof judge === "string" && (judge.startsWith("service:") || Object.hasOwn(frontierJudges, judge)) ? "frontier" : "human";

function frontierJudges(env) {
  try {
    const parsed = JSON.parse(env?.FRONTIER_JUDGES ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

/** The best same-origin still for an entry: its captured desktop hero, else its preview image. */
const coverOf = (item) => {
  const kit = item.meta?.brand_kit;
  const media = item.meta?.media;
  const cover = [media?.desktop, media?.desktop_dark, media?.images?.[0], media?.mobile].map(proxiedMedia).find(Boolean);
  if (cover) return cover;
  const preview = visualPreview(media?.preview_url);
  if (preview?.kind === "image") return preview.src;
  const src = kit?.hero_desktop ?? item.meta?.preview ?? item.meta?.image ?? null;
  return typeof src === "string" && src.startsWith("/") && !src.startsWith("//") ? src : null;
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const DEFAULT_QUESTION = "Which is better?";
const awaitingRound = (deck) => deck.kind === "duel" ? Boolean(deck.unjudged)
  : deck.ready_to_judge === false ? false
    : deck.cadence === "forever" ? deck.entries >= 2
    : deck.unjudged > 0 && !deck.progress.round.complete;

export const defaultDeckLens = (lenses) => lenses.find((lens) => lens.id === "default") ?? lenses[0];

export const finitePairHistory = (records, judge, lens, ids) => records.filter((v) =>
  v.kind === "vote" && v.judge === judge && v.lens === lens && ids.has(v.left) && ids.has(v.right));

export function deckProgress(cadence, items, votes, history = votes) {
  const finite = cadence !== "forever";
  const view = progress({ finite, judgments: finite ? judgedPairs(votes).size : votes.length, activeItems: items.length, msSamples: votes.map((v) => v.ms) });
  view.round = roundProgress({ items, votes, finite });
  if (finite && items.length >= 2 && judgedPairs(history).size === pairCapacity(items.length)) {
    Object.assign(view, { remaining: 0, minutes: 0, settled: true, text: "All unique pairs judged." });
  }
  if (!finite) {
    view.cadence = cadence;
    view.round.complete = false;
  }
  return view;
}

export async function rankingDeck(db, ctx, lens, judge) {
  return projectRankingDeck(ctx, lens, judge, await getRecords(db, ctx.list.id, lens.id));
}

function projectRankingDeck(ctx, lens, judge, records) {
  const items = lensItems(ctx, lens);
  const ids = new Set(items.map((i) => i.id));
  const votes = liveVotes(records)
    .filter((v) => ids.has(v.left) && ids.has(v.right));
  const mine = votes.filter((v) => v.judge === judge);
  const pairs = pairCapacity(items.length);
  const history = ctx.list.cadence === "forever" ? mine : finitePairHistory(records, judge, lens.id, ids);
  const seen = judgedPairs(history).size;
  const visual = isAestheticList(ctx.list, ctx.lenses);
  const prog = deckProgress(ctx.list.cadence, [...ids], mine, history);
  return {
    id: `${ctx.list.id}/${lens.id}`,
    kind: "ranking",
    cadence: ctx.list.cadence,
    list: ctx.list.id,
    lens: lens.id,
    title: ctx.list.meta ? ctx.list.title : lens.title,
    question: ctx.list.meta ? lens.question : DEFAULT_QUESTION,
    initiative: Boolean(ctx.list.meta),
    blind: Boolean(ctx.list.meta?.blind),
    collection: ctx.list.title,
    tags: [visual ? "Visual" : "Text", plural(items.length, "entry", "entries")],
    entries: items.length,
    ...visualReadiness(ctx),
    pairs,
    unjudged: Math.max(0, pairs - seen),
    votes: votes.length,
    myVotes: mine.length,
    judges: new Set(votes.map((v) => v.judge)).size,
    progress: prog,
    covers: items.map(coverOf).filter(Boolean).slice(0, 4),
    rank_href: `/app/rank/${encodeURIComponent(ctx.list.id)}/${encodeURIComponent(lens.id)}`,
    href: `/app/judge/${encodeURIComponent(ctx.list.id)}/${encodeURIComponent(lens.id)}`,
  };
}

export async function listDecks(db, judge, env) {
  const [inputs, duels] = await Promise.all([listDeckInputs(db), listOpenDuelDecks(db, judge, env)]);
  const decks = [];
  for (const { ctx, recordsForLens } of inputs) {
    const lens = defaultDeckLens(ctx.lenses.filter((lens) => !lens.archived));
    if (!lens) continue;
    decks.push(projectRankingDeck(ctx, lens, judge, recordsForLens(lens.id)));
  }
  const byAwaiting = (a, b) => Number(awaitingRound(b)) - Number(awaitingRound(a));
  return [...decks.sort((a, b) => Number(b.initiative) - Number(a.initiative) || byAwaiting(a, b)), ...duels.sort(byAwaiting)];
}

/**
 * Vote flows for the Analyze view: one row per live deck vote (judge kind → deck → side → winning entry) plus one
 * row per settled duel vote (lane → varied factor → control/treatment/tie). Open duels never appear: still blind.
 */
export async function voteFlows(db, env, judge) {
  const frontier = frontierJudges(env);
  const votes = [];
  const tasteVotes = [];
  const lineage = [];
  for (const summary of await listLists(db)) {
    const ctx = await getList(db, summary.id);
    const titles = new Map(ctx.items.map((i) => [i.id, i.title]));
    const lenses = new Map(ctx.lenses.map((l) => [l.id, l]));
    const records = await getRecords(db, summary.id);
    const live = liveVotes(records);
    for (const v of live) {
      const lens = lenses.get(v.lens);
      if (!lens || lens.archived) continue;
      const winner = v.outcome === "tie" ? null : v.outcome === "left" ? v.left : v.right;
      if (v.taste_note || v.taste_tags?.length) {
        tasteVotes.push({
          list: ctx.list.id, lens: lens.id, title: `${ctx.list.title} · ${lens.title}`,
          left: v.left, right: v.right, outcome: v.outcome, conviction: v.conviction,
          at: v.at, ...tasteFields(v),
        });
      }
      votes.push({
        deck: `${ctx.list.id}/${lens.id}`,
        deckTitle: `${ctx.list.title} · ${lens.title}`,
        judge: judgeKind(v.judge, frontier),
        outcome: v.outcome,
        ...(isBothWeak(v) ? { conviction: "both_weak" } : {}),
        winner: winner ? titles.get(winner) ?? winner : null,
        note: Boolean(v.note),
      });
    }
    if (ctx.items.some(usesLineage)) {
      const liveByLens = Map.groupBy(live, (vote) => vote.lens);
      const recordsByLens = Map.groupBy(records, (record) => record.lens);
      for (const lens of ctx.lenses.filter((lens) => !lens.archived)) {
        if (!canRevealLineage(ctx.list, liveByLens.get(lens.id) ?? [], judge)) continue;
        const items = lensItems(ctx, lens);
        if (!items.some(usesLineage)) continue;
        const byId = new Map(items.map((item) => [item.id, item]));
        const board = leaderboard(recordsByLens.get(lens.id) ?? [], { items, lens: lens.id });
        const candidates = board.rows.map(({ id, title, rating, wins, games }) => {
          const item = byId.get(id);
          return { id, title: item.meta?.provenance?.label || title, rating, wins, games, ...lineageOf(item) };
        });
        lineage.push({ deck: `${ctx.list.id}/${lens.id}`, title: ctx.list.meta ? ctx.list.title : `${ctx.list.title} · ${lens.title}`,
          rank_href: `/app/rank/${encodeURIComponent(ctx.list.id)}/${encodeURIComponent(lens.id)}`,
          candidates, generation_breakdown: generationBreakdown(candidates) });
      }
    }
  }
  const { results } = await db.prepare(`SELECT d.lane, d.varied_factor, v.winner_arm, v.conviction
    FROM duels d JOIN duel_votes v ON v.duel_id = d.id WHERE d.status = 'settled' ORDER BY v.rowid`).all();
  const duels = results.map((row) => ({
    judge: row.lane === "human" ? "human" : "frontier",
    varied_factor: row.varied_factor,
    outcome: row.winner_arm === "a" ? "control" : row.winner_arm === "b" ? "treatment" : "tie",
    ...(isBothWeak(row) ? { conviction: "both_weak" } : {}),
  }));
  // A judge can see their own open-duel feedback, with only the original blind side attached.
  const tasteRows = await db.prepare(`SELECT d.id, d.title, d.status, v.winner_slot, v.winner_arm, v.conviction,
      v.created_at, v.taste_note, v.taste_tags
    FROM duels d JOIN duel_votes v ON v.duel_id = d.id
    WHERE (d.status = 'settled' OR v.judge_id = ?) AND (v.taste_note IS NOT NULL OR v.taste_tags IS NOT NULL)`)
    .bind(judge ?? null).all();
  for (const row of tasteRows.results) {
    const outcome = row.winner_slot === "tie" ? "tie"
      : row.status === "settled" ? (row.winner_arm === "a" ? "control" : "treatment")
      : (row.winner_slot === "A" ? "left" : "right");
    tasteVotes.push({ duel: row.id, title: row.title, at: row.created_at, outcome,
      conviction: row.conviction, ...tasteFromRow(row) });
  }
  return { votes, duels, taste: tasteExport(tasteVotes), lineage };
}
