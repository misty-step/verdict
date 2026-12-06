---
surface: https://verdict.mistystep.io/app/new
covers: [public/app.js, src/app.mjs, src/decks.mjs, src/import.mjs, src/store.mjs, src/lineage.mjs]
checks:
  - node --test src/import.test.mjs src/app.test.mjs src/brand-kit-gate.test.mjs test/initiative-decks.test.mjs
---
# Preview and build a deck

A judge turns an existing list into judgeable entries and can update the source without losing earlier judgments.

## Journey

1. Open New deck and paste or upload plain lines, Markdown, JSON, or JSONL.
2. Preview the entries, narrow to a Markdown section if needed, and select what to add.
3. Add to a new list or sync an existing one, then open Judge from Decks.

## Contracts

- Preview writes nothing. Markdown bullets and tables retain titles, links, descriptions, and usable metadata. Explicit IDs are kept where available and generated slugs are unique within the list.
- A sync matches by explicit ID, URL, then title slug. Matched entries keep their IDs and vote history, and entries missing from the source remain in the list.
- Lenses share entries. Each supplies its own question, and pairing and ranking use active entries that match its filter.
- Aesthetic lists require visual reference media. Initiative decks accept candidates and their screenshots, walkthroughs, and optional lineage through the API.
