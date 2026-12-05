// Decks: the flat, question-first view of everything a judge can work on. Read-only and additive: a Deck is a
// (list, lens) pair, or one blind duel, under ONE question. Nothing here writes, and every existing /api/* route is
// untouched; the cockpit's Deck Queue simply reads this projection instead of nesting lists → lenses → duels.
//
// Vote vocabulary: every vote is an immutable `left | right | tie`, cast by a `human` or `frontier` judge, with an
// optional varied factor (duels) and an optional one-line gut note (decks).
import { listDuels } from "./duels.mjs";
import { liveVotes, pairKey, progress } from "./elo.mjs";
import { isAestheticList } from "./import.mjs";
import { getList, getRecords, lensItems, listLists } from "./store.mjs";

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
  const src = kit?.hero_desktop ?? item.meta?.preview ?? item.meta?.image ?? null;
  return typeof src === "string" && src.startsWith("/") && !src.startsWith("//") ? src : null;
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Every Deck for this judge, unjudged work first. Ranking decks count the distinct pairs this judge has not yet
 * seen; a duel deck holds exactly one pair and is unjudged while it is open and this judge has not voted.
 */
export async function listDecks(db, judge, env) {
  const decks = [];
  for (const summary of await listLists(db)) {
    const ctx = await getList(db, summary.id);
    const live = liveVotes(await getRecords(db, summary.id));
    const visual = isAestheticList(ctx.list, ctx.lenses);
    for (const [lensIndex, lens] of ctx.lenses.filter((l) => !l.archived).entries()) {
      const items = lensItems(ctx, lens);
      const ids = new Set(items.map((i) => i.id));
      const votes = live.filter((v) => v.lens === lens.id && ids.has(v.left) && ids.has(v.right));
      const mine = votes.filter((v) => v.judge === judge);
      const pairs = (items.length * (items.length - 1)) / 2;
      const seen = new Set(mine.map((v) => pairKey(v.left, v.right))).size;
      // Each deck of a collection opens on a different handful of entries, so sibling decks are told apart at a glance.
      const stills = items.map(coverOf).filter(Boolean);
      const offset = stills.length > 4 ? (lensIndex * 3) % stills.length : 0;
      const covers = [...stills.slice(offset), ...stills.slice(0, offset)].slice(0, 4);
      decks.push({
        id: `${ctx.list.id}/${lens.id}`,
        kind: "ranking",
        list: ctx.list.id,
        lens: lens.id,
        title: lens.title,
        question: lens.question,
        collection: ctx.list.title,
        tags: [ctx.list.title, visual ? "visual" : "text", plural(items.length, "entry", "entries")],
        entries: items.length,
        pairs,
        unjudged: Math.max(0, pairs - seen),
        votes: votes.length,
        myVotes: mine.length,
        judges: new Set(votes.map((v) => v.judge)).size,
        progress: progress({ judgments: mine.length, activeItems: items.length, msSamples: mine.map((v) => v.ms) }),
        covers,
        href: `/app/judge/${encodeURIComponent(ctx.list.id)}/${encodeURIComponent(lens.id)}`,
      });
    }
  }
  for (const duel of await listDuels(db, judge, env)) {
    const open = duel.status === "open";
    decks.push({
      id: `duel/${duel.id}`,
      kind: "duel",
      duel: duel.id,
      title: duel.lane === "human" ? "Human duel" : "Frontier duel",
      question: duel.title,
      collection: "Blind duels",
      tags: [duel.lane === "human" ? "human" : "frontier", `varies ${duel.varied_factor.replace(/_/g, " ")}`, duel.status],
      lane: duel.lane,
      varied_factor: duel.varied_factor,
      status: duel.status,
      entries: 2,
      pairs: 1,
      unjudged: open && !duel.my_vote ? 1 : 0,
      votes: null,
      myVotes: duel.my_vote ? 1 : 0,
      covers: [],
      href: `/app/duels/${encodeURIComponent(duel.id)}`,
    });
  }
  // Unjudged first (most work waiting first), then the decks already judged; order is otherwise stable.
  return decks
    .map((deck, index) => ({ deck, index }))
    .sort((a, b) => Number(b.deck.unjudged > 0) - Number(a.deck.unjudged > 0) || a.index - b.index)
    .map(({ deck }) => deck);
}

/**
 * Vote flows for the Analyze view: one row per live deck vote (judge kind → deck → side → winning entry) plus one
 * row per settled duel vote (lane → varied factor → control/treatment/tie). Open duels never appear: still blind.
 */
export async function voteFlows(db, env) {
  const frontier = frontierJudges(env);
  const votes = [];
  for (const summary of await listLists(db)) {
    const ctx = await getList(db, summary.id);
    const titles = new Map(ctx.items.map((i) => [i.id, i.title]));
    const lenses = new Map(ctx.lenses.map((l) => [l.id, l]));
    for (const v of liveVotes(await getRecords(db, summary.id))) {
      const lens = lenses.get(v.lens);
      if (!lens || lens.archived) continue;
      const winner = v.outcome === "tie" ? null : v.outcome === "left" ? v.left : v.right;
      votes.push({
        deck: `${ctx.list.id}/${lens.id}`,
        deckTitle: `${ctx.list.title} · ${lens.title}`,
        judge: judgeKind(v.judge, frontier),
        outcome: v.outcome,
        winner: winner ? titles.get(winner) ?? winner : null,
        note: Boolean(v.note),
      });
    }
  }
  const { results } = await db.prepare(`SELECT d.lane, d.varied_factor, d.arm_a_json, d.arm_b_json, v.winner_arm
    FROM duels d JOIN duel_votes v ON v.duel_id = d.id WHERE d.status = 'settled' ORDER BY v.rowid`).all();
  const duels = results.map((row) => ({
    judge: row.lane === "human" ? "human" : "frontier",
    varied_factor: row.varied_factor,
    outcome: row.winner_arm === "a" ? "control" : row.winner_arm === "b" ? "treatment" : "tie",
  }));
  return { votes, duels };
}
