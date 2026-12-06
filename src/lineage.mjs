const ORIGINS = ["survivor", "mutation", "wildcard"];
const FIELDS = ["generation", "parent_id", "origin"];

export class LineageError extends Error {}

export function readLineage(candidate) {
  const sources = [candidate, candidate.lineage, candidate.provenance, candidate.provenance?.lineage]
    .filter((source) => source && typeof source === "object" && !Array.isArray(source));
  const values = Object.fromEntries(FIELDS.map((field) => [field, sources.find((source) => Object.hasOwn(source, field))?.[field]]));
  if (Object.values(values).every((value) => value === undefined)) return null;
  const { generation = 1, parent_id = null, origin = null } = values;
  if (!Number.isSafeInteger(generation) || generation < 1) throw new LineageError("generation must be a positive integer.");
  if (parent_id !== null && (typeof parent_id !== "string" || !/^[^\s\u0000-\u001f]{1,128}$/.test(parent_id))) {
    throw new LineageError("parent_id must be a candidate ID or null.");
  }
  if (origin !== null && !ORIGINS.includes(origin)) throw new LineageError("origin must be survivor, mutation, wildcard, or null.");
  return { generation, parent_id, origin };
}

export const lineageOf = (item) => ({ generation: item.generation ?? 1, parent_id: item.parent_id ?? null, origin: item.origin ?? null });

export const usesLineage = (item) => item.generation > 1 || ORIGINS.includes(item.origin);

export function withoutLineage(provenance) {
  if (!provenance || typeof provenance !== "object" || Array.isArray(provenance)) return provenance;
  const { generation, parent_id, origin, lineage, ...rest } = provenance;
  return Object.keys(rest).length ? rest : null;
}

// Blind lenses reveal on results surfaces after the requesting judge has a live vote in that lens.
export const canRevealLineage = (list, votes, judge) => list.meta?.blind !== true || votes.some((vote) => vote.judge === judge);

export function generationBreakdown(rows) {
  const summarize = (candidates) => {
    const total = candidates.reduce((sum, row) => ({
      elo: sum.elo + row.rating, wins: sum.wins + row.wins, games: sum.games + row.games,
    }), { elo: 0, wins: 0, games: 0 });
    return {
      candidates: candidates.length,
      average_elo: Math.round(10 * total.elo / candidates.length) / 10,
      win_rate: total.games ? total.wins / total.games : null,
    };
  };
  const generations = Map.groupBy(rows, (row) => row.generation);
  const origins = Map.groupBy(rows, (row) => row.origin);
  return {
    by_generation: [...generations.keys()].sort((a, b) => a - b).map((generation) => ({ generation, ...summarize(generations.get(generation)) })),
    by_origin: ORIGINS.filter((origin) => origins.has(origin)).map((origin) => ({ origin, ...summarize(origins.get(origin)) })),
  };
}
