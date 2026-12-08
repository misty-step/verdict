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

- The first submitted arm is control. Require valid builder family, named string factors, and a plain-text payload. Accept optional model, builder ID and base revision. Human arms need real media or at least 12 characters of readable prose after removing links and embedded JSON. Reject runner output, placeholder titles and identifying material with HTTP 422.
- Open views return only slot payloads and this judge’s receipt fields. Settlement requires at least one vote and the creator. Archival is creator-only and idempotent. Allow creator-only slot-keyed display media replacement on open unarchived duels without mutating manifests or votes.
- Human and Frontier lanes are distinct. Frontier uses exact registered pairs claude-fable-5-2/anthropic, gpt-6.2-astra/openai and gemini-4-carbon-high/google. Require the authenticated assigned seat in production and a family different from both builders. Duplicate, archived or closed voting returns conflict. Vote insertion checks the open state atomically.
- The lowercase SHA-256 receipt hashes the JSON array of schema, vote ID, duel ID, lane, judge ID, judge family, judge model, winner slot, winner arm, rationale and UTC timestamp. v1 uses that shape, v2 inserts conviction before time, and v3 inserts conviction, taste note and tags before time. Retain historical receipts.
