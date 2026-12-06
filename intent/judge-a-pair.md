---
surface: https://verdict.mistystep.io/app
covers: [DESIGN.md, design/tokens.json, public/app.js, public/app.css, public/duels.js, src/app.mjs, src/codename.mjs, src/decks.mjs, src/elo.mjs, src/judging-content.mjs, src/media.mjs, src/store.mjs]
checks:
  - npm run check
  - node --test src/app.test.mjs src/elo.test.mjs src/race-guard.test.mjs test/codenames.test.mjs test/deck-cadence.test.mjs test/judge-media.test.mjs
---
# Compare a pair and cast a judgment

Judge presents one question and two candidates. The comparison stays quiet and keeps ratings, predictions, and other judges' choices out of view.

## Journey

1. Open a deck in Judge and choose a lens if the list has several.
2. Inspect the entries, switch media or flip between A and B, and optionally add a taste note. Refer to a candidate by its codename, such as “A · Thorny River”, and use Open Live to try a Live Code candidate in a new tab.
3. Choose Clear A, Edge A, Both Weak, Edge B, or Clear B. Press 1–5 or tap the control to vote. Use Tie (Equal) for an equal result.
4. On a list deck, undo to restore the previous pair or skip to request a different pair.

## Contracts

- Judge keeps the vote attached to the pair that was shown. A held key cannot cast repeated votes, and a failed save reports an error on the current pair.
- Each lens and judge has its own live judgments. Finite pairing favors underjudged entries and close, infrequent comparisons. Sides vary, and entries cannot face themselves.
- Finite rounds target 1.5 judgments per entry rounded up, with an independent convergence signal. Forever decks continue, favor unseen pairs and fresh entries, and revisit close comparisons after a sweep.
- Candidate media in full-height and embedded Judge opens on a still, with desktop preferred. Video-only candidates open on their walkthrough. A/B flips carry an explicitly selected view when available on both entries.
- Walkthroughs offer Pause and Play and 0.5×, 0.75×, and 1× speeds. The speed persists during the session across A/B flips and candidate switches. Playback controls appear on the video view.
- Blind Judge responses and views keep generation, parent, and origin private, including nested lineage.
- Every list candidate has a two-word codename from `src/codename.mjs`. It is derived from the deck id and the deck's sorted candidate ids alone, is unique across those ids (a name repeats with a numeric suffix only past 4,096 candidates), and stays the same across Judge, Rank, and sessions. The word lists hold no model, vendor, engine, arm, or generation term.
- Every candidate is `live_code` or `visual_concept`. It is Live Code when it stores an openable page as `media.preview_url` or declares `candidate_kind: "live_code"`. A screenshot or clip preview is a Visual Concept. Judge shows the codename and kind beside A and B.
- Blind Judge exposes `media.preview_url` and Open Live only when the whole link as stored, deck and candidate ids included, passes the scan in `src/science/blind.mjs`: it matches no built-in model, vendor, or lineage term, no non-generic declared builder term of at least 2 characters (generic scaffolding labels exempted by `src/science/blind.mjs` are not treated as identifying), and no declared builder hostname. A builder declared as an address (`provenance.engine: "https://studio.example.test"`) withholds every link on that host; a candidate's own `preview_url` and `artifact_url`, and addresses on Verdict's artifact store, do not declare a host. Open Live opens a new tab with no opener or referrer.
