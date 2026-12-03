# Atomic Intent Units

`intent/` is the source of Verdict's product intent. `PRODUCT.md` is compiled from it and is never edited by hand.
To change what Verdict promises, edit one unit, run `node scripts/folio.mjs build`, and commit both.

## One unit, one promise

A unit is one file holding one coherent promise: what is true, why, and how anyone can check it.
A unit small enough to change alone is the point. A change to pairing never touches the vote log's unit.

```text
intent/NN-slug.md        # NN orders units in PRODUCT.md (00, 01, …); slug is free text
```

Each unit starts with front matter and nothing else in it:

```markdown
---
id: PAIR
title: Adaptive pairing
---
```

- `id` is 2–8 capital letters, unique across `intent/`. It prefixes every acceptance ID in the unit.
- `title` is the section heading in `PRODUCT.md`.
- The body is present-tense Markdown. Use `###` or deeper for headings; the compiler owns `#` and `##`.
- Acceptance criteria are list items that open with the unit's IDs, numbered from 1 without gaps:
  `- [PAIR-1] …`, `- [PAIR-2] …`. Each one names something a Verifier can observe. An ID is never reused for a
  different promise; when a promise is dropped, its number is retired with it, and the gap is marked with a
  `- [PAIR-3] Retired.` line so the sequence stays checkable.

## Compile and check

```sh
node scripts/folio.mjs build   # rewrite PRODUCT.md from intent/
node scripts/folio.mjs check   # exit 1 if PRODUCT.md is stale, a unit is malformed, or design/tokens.json breaks its contract
```

The compiler is deterministic: the same units always produce byte-identical `PRODUCT.md`. `check` also verifies
that every `[ID-n]` cited in `DESIGN.md` exists, and validates `design/tokens.json` against the contract in
`DESIGN.md` (text contrast ≥ 4.5:1 in both themes, touch target ≥ 44px).
