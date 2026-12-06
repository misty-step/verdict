---
surface: https://verdict.mistystep.io/app
covers: [DESIGN.md, design/tokens.json, public/app.js, public/app.css, public/duels.js, src/app.mjs, src/decks.mjs, src/elo.mjs, src/judging-content.mjs, src/media.mjs, src/store.mjs]
checks:
  - npm run check
  - node --test src/app.test.mjs src/elo.test.mjs src/race-guard.test.mjs test/deck-cadence.test.mjs test/judge-media.test.mjs
---
# Compare a pair and cast a judgment

Judge presents one question and two candidates. The comparison stays quiet and keeps ratings, predictions, and other judges' choices out of view.

## Journey

1. Open a deck in Judge and choose a lens if the list has several.
2. Inspect the entries, switch media or flip between A and B, and optionally add a taste note.
3. Choose Clear A, Edge A, Both Weak, Edge B, or Clear B. Press 1–5 or tap the control to vote. Use Tie (Equal) for an equal result.
4. On a list deck, undo to restore the previous pair or skip to request a different pair.

## Contracts

- Judge keeps the vote attached to the pair that was shown. A held key cannot cast repeated votes, and a failed save reports an error on the current pair.
- Each lens and judge has its own live judgments. Finite pairing favors underjudged entries and close, infrequent comparisons. Sides vary, and entries cannot face themselves.
- Finite rounds target 1.5 judgments per entry rounded up, with an independent convergence signal. Forever decks continue, favor unseen pairs and fresh entries, and revisit close comparisons after a sweep.
- Candidate media in full-height and embedded Judge opens on a still, with desktop preferred. Video-only candidates open on their walkthrough. A/B flips carry an explicitly selected view when available on both entries.
- Walkthroughs offer Pause and Play and 0.5×, 0.75×, and 1× speeds. The speed persists during the session across A/B flips and candidate switches. Playback controls appear on the video view.
- Blind Judge responses and views keep generation, parent, and origin private, including nested lineage.
