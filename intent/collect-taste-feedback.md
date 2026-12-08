---
surface: https://verdict.mistystep.io/app
covers: [src/taste.mjs, src/export.mjs, src/decks.mjs, public/app.js, public/app-analyze.js]
checks:
  - node --test src/app.test.mjs test/duels.test.mjs
---
# Attach and analyze optional taste feedback

## Journey

A judge can record what influenced a verdict and review their recurring reasons.

## Contracts

- Taste notes are optional, trimmed, single-line and at most 280 characters. The session endpoint supplies Clearer offer, Too wordy, Better motion, Stronger hierarchy, Better footer, Brand fit. Reject unknown tags and overlong arrays; deduplicate in canonical order.
- Attach feedback to the exact pending pair when the verdict commits. Cancel discards staged feedback. Undo restores it for a list. A retracted vote contributes no derived taste feedback. Open duel feedback stays scoped to its judge until settlement.
- Analyze renders deck vote flows, taste tags by verdict and recent notes. Export visible data via /api/export/taste.json. Retain taste fields in lossless vote logs and Elo interchange.
