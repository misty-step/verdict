---
surface: https://verdict.mistystep.io/app
covers: [migrations, src/store.mjs, src/app.mjs, src/elo.mjs]
checks:
  - node --test src/app.test.mjs src/race-guard.test.mjs src/elo.test.mjs
---
# Preserve every vote and retraction

## Journey

A judge can correct a mistake without losing the underlying record.

## Contracts

- The authoritative D1 logs append immutable vote rows. Preserve commit sequence and UTC timestamps, list, lens, judge, shown left/right IDs, outcome, optional elapsed milliseconds, optional legacy one-line note up to 500 characters, conviction and taste fields. Older votes without conviction replay at full weight. Both Weak uses the tie storage slot with explicit conviction and remains a separate outcome in views.
- A retraction identifies an earlier unretracted vote by the same judge in the same list and lens. Undo appends one retraction for that judge’s latest live vote, and the response restores the exact pair and note. No retracted vote participates in derived views. Concurrent appends commit independently with unique order and no interleaving or partial JSON record.
- Export keeps both original and retraction records. Legacy file interchange uses one JSON value per line, UTC times, stable sequence and earlier same-scope retraction references. A file reader skips and reports a torn trailing line once and starts a fresh line before the next record, continuing after the last complete sequence. A verifier identifies the first invalid sequence without exposing notes. These file rules apply to interoperability. D1 transactionality governs live storage.
