import { replayElo, standardErrors } from "../elo.mjs";

const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const round = (n) => Math.round(n * 10) / 10;

/** Replay the committed append order at constant K=32, independently by lane and factor. */
export function duelLeaderboard(votes) {
  const boards = new Map();
  for (const vote of [...votes].sort((a, b) => a.seq - b.seq)) {
    const key = JSON.stringify([vote.lane, vote.varied_factor]);
    if (!boards.has(key)) boards.set(key, { lane: vote.lane, varied_factor: vote.varied_factor, votes: [] });
    boards.get(key).votes.push(vote);
  }

  return [...boards].sort(([a], [b]) => compareText(a, b)).map(([, board]) => {
    const { lane, varied_factor, votes } = board;
    const { ratings } = replayElo(votes, { k: 32 });
    const error = standardErrors(votes, ratings);
    const rows = [...ratings.values()]
      .sort((a, b) => b.rating - a.rating || b.games - a.games || compareText(a.id, b.id))
      .map(({ id, rating, wins, losses, ties, games, bothWeak }, index) => ({
        rank: index + 1, value: id, rating: round(rating), wins, losses, ties, matches: games, se: round(error.get(id)),
        ...(bothWeak ? { bothWeak } : {}),
      }));
    return { lane, varied_factor, rows };
  });
}
