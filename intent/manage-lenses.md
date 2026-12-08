---
surface: https://verdict.mistystep.io/app
covers: [src/app.mjs, src/store.mjs, src/decks.mjs, migrations]
checks:
  - node --test src/app.test.mjs test/list-decks.test.mjs
---
# Ask independent questions about the same entries

## Journey

A judge can ask about craft, product inspiration and desirability without importing the same items three times.

## Contracts

- A lens has a stable short ID, title, question, optional metadata filter and compatibility K (default 32). An imported list starts with `overall` and “Which is better?” unless a lens is supplied. The initiative deck API creates a `default` lens using the deck question. Every filter key must match, with membership for array-valued metadata. Archive hides a lens from pairing and selection, while its judgments and leaderboard stay readable and restore returns it unchanged.
- Switch in one interaction and show the new question and independent position. Sharing an item means an edit immediately appears in every lens. Editing or archiving a lens preserves all votes.
- A comparison view shows ranks across lenses and sorts by any selected lens or by the largest rank gap. A lens with fewer than two active matches explains why judging cannot start. A filter change updates pairing and ranking without deleting votes.
