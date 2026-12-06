---
surface: https://verdict.mistystep.io/app/duels
covers: [public/duels.js, public/app-analyze.js, src/app.mjs, src/duels.mjs, src/science, migrations]
checks:
  - node --test test/duels.test.mjs test/science.test.mjs
---
# Measure a change in a blind duel

A Twincast compares two arms that differ in one declared factor. Judges see anonymous slots and the comparison material while the duel is open.

## Journey

1. Submit control and treatment manifests via the API, with media or readable prose for human judges.
2. Open the duel from Decks, compare its slots, and submit one judgment.
3. As the creator, settle the duel to reveal the arms and include the result in Analyze.

## Contracts

- Both manifests use the same factor keys. Only the declared factor differs. Visible slots are randomly assigned and the full manifests are withheld until settlement.
- Each identity has one immutable vote per duel. Frontier judges use assigned seats from families different from both builders.
- Paired statistics count each settled duel once. Tied and split judgments count toward the sample size, and the exact McNemar test uses decisive outcomes.
