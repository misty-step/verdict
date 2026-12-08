---
surface: https://verdict.mistystep.io/app
covers: [src/export.mjs, src/app.mjs, src/import.mjs, public/llms.txt]
checks:
  - node --test src/export.test.mjs src/app.test.mjs
---
# Exchange replayable judgments with headless tools

## Journey

An agent can import, pair, vote, undo, rank and export through authenticated HTTP under its own judge identity.

## Contracts

- Use /api/lists/import for preview and sync, /api/decks and /api/decks/:id/next for queue and pairs, and /api/lists/:list/lenses/:lens/{pair,votes,undo,leaderboard,rank} for lens operations. Writes are same-origin JSON. Responses use JSON values and errors, and exports deliver their native JSON or NDJSON. The local server binds loopback unless the caller explicitly requests another host. The equivalent legacy CLI interchange uses one JSON result on stdout, a JSON error on stderr and codes 0 success, 1 runtime, 2 usage.
- `/api/lists/:list/votes.jsonl` emits `verdict.vote/v1` with gap-free export sequence, remapped retraction references, actual displayed sides, UTC times, winner/loser/tie and optional note, elapsed time, conviction and taste fields. Ratings live in derived views.
- `export/elo.json` emits `supercortex.elo/v1` with deck key list.lens, title, K, timestamps, every eligible or live-vote-referenced item, and votes renumbered in sequence with winner, loser, tie, K, before/after ratings and optional note. Items include ID, title, metadata, addedAt, rating, wins/losses/ties/matches. Constant-K replay must match external Elo within 1e-9. Both Weak projects to an ordinary tie. Legacy deck import preserves IDs, K, vote order, times and notes; use winner as left and loser as right, default judge import and no timing. Exclude these synthetic sides from bias measurements. Round-trip acceptance also covers legacy deck ingestion.
- `export/eval-trial.jsonl` emits two `eval-trial/v1` rows per live vote with timestamp, repo (default verdict), suite list/lens, sorted pair IDs joined by ~, 12-hex items snapshot hash, arm ID, judge as model, reasoning none, trial counter per judge and pair, k=1, and duration_ms default 0. Both rows of a tie have ok=false. Otherwise only the winner has ok=true. Metrics include lens, opponent, seq, tie, side and allowed conviction/lineage. External eval-pipe validates every row, including imported and agent votes.
