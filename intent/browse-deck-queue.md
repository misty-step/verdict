---
surface: https://verdict.mistystep.io/app
covers: [src/decks.mjs, public/app.js, src/app.mjs]
checks:
  - node --test test/list-decks.test.mjs test/initiative-decks.test.mjs test/deck-cadence.test.mjs
---
# Resume eligible work from the unified Deck Queue

## Journey

A judge can see what still needs attention and open Judge, Rank or Analyze from the same workspace.

## Contracts

- Include list decks at their default lens and compatible unarchived open Twincasts. Prioritize unvoted eligible Twincasts, then in-progress list rounds, then judged or completed work. Label cadence and progress, keep one default card per list, and make other active lenses reachable from Judge. Fetch list, item, lens and log data in batches.
- Use /api/decks to create initiative lists with title, optional ID, description, question, kind, blind flag and cadence, default finite. POST /api/lists/:id/items adds candidates, and PATCH /api/decks/:id changes cadence with the existing vote history intact.
- A duel already voted can open its Rank receipt. Archived duels leave the live queue while remaining retrievable by ID. The Judge link opens a comparison when the lens has two or more active candidates and an available pair. Empty and one-entry lenses explain how to add enough entries to judge.
