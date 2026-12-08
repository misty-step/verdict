---
surface: https://verdict.mistystep.io/app
covers: [public/app-rank.js, public/app-analyze.js, src/app.mjs, src/codename.mjs, src/decks.mjs, src/elo.mjs, src/export.mjs, src/lineage.mjs, src/store.mjs, migrations]
checks:
  - node --test src/app.test.mjs src/elo.test.mjs src/export.test.mjs test/candidate-lineage.test.mjs test/codenames.test.mjs
---
# Read and export a ranking

Rank shows where the entries stand and how much evidence supports the order. Analyze shows how choices and taste feedback flow across the deck.

## Journey

1. Judge a few pairs and open Rank to see Elo, uncertainty, judgment counts, and entry dossiers.
2. Open Analyze for vote flows, taste tags, and notes. On an evolutionary deck, inspect the generation breakdown.
3. Download a vote log, an Elo deck, or evaluation trial rows for further analysis.

## Contracts

- D1 enforces append-only votes. Undo appends a retraction and restores the original sides and note. Live views replay Elo from unretracted votes in log order. Clear wins use full weight and edge wins use half weight. Both Weak applies a half-weight loss to each candidate against a virtual 1500 opponent.
- Rankings default to the current judge and lens. The leaderboard API can pool judges. Convergence requires at least three judgments for every entry and a leader whose 95% interval clears every other entry's.
- The `verdict.vote/v1` JSONL log includes votes and retractions. `supercortex.elo/v1` uses compatible legacy replay. `eval-trial/v1` emits two rows per live judgment.
- Evolutionary candidates have a positive `generation` (default 1), optional `parent_id`, and optional `origin` of `survivor`, `mutation`, or `wildcard`. Candidate creation accepts these fields directly or under `lineage` or `provenance`.
- On a blind lens, Rank, Analyze and export reveal lineage once the requesting judge has a live vote in that lens. Rank and Analyze show generation and origin tags and an available parent label on decks that use lineage. Analyze groups average Elo and wins per appearance by generation and origin.
- Each Rank row carries the candidate's codename, its Live Code or Visual Concept kind, and Open Live when a live page is available, beside Elo and the promotion control. A blind entry with no revealed name is headed by its codename. Until the requesting judge has a live vote in a blind lens, Rank withholds a preview link that names its builder.

- Rank uses a shared interval axis, a selected-entry dossier with media, notes and counts, and persistent per-list-entry promotion status of evolve, ship_ready, hold or cleared. Status changes preserve vote history. Show retractions distinctly in item history.
- Judge scope defaults to the requesting identity. Explicit named or pooled reads do not grant lineage reveal. A judge picker appears when multiple judges exist. An optional retired-item history view preserves last ratings.
