---
surface: https://verdict.mistystep.io/app
covers: [src/science, src/duels.mjs, public/app-analyze.js]
checks:
  - node --test test/science.test.mjs test/duels.test.mjs
---
# Measure one-variable effects from settled pairs

## Journey

An experiment owner can distinguish individual judge Elo evidence from paired inference.

## Contracts

- Analyze settled Twincasts only. Elo groups by lane and varied factor, uses factor values as entries, and replays all accepted votes in database append order at constant K=32 and baseline 1500. Retain conviction weights and Both Weak virtual-floor behavior, report matches, W/L/T, Both Weak when present and standard error. Sort ratings, then games, then value for ties.
- Group paired inference by lane, varied factor and ordered control/treatment values. Count each duel once using the sign of unweighted control minus treatment choices, with ties contributing zero. Split or all-tie duels count as tied pairs. Rates divide each side's wins by all pairs and are null at n=0.
- Let b and c be decisive counts. Return the exact two-sided McNemar p-value `min(1, 2 × Σ[i=0..min(b,c)] C(b+c,i) / 2^(b+c))`. With zero discordance or counts within one, return 1. Accept only safe nonnegative integer counts and compute the binomial tail without intermediate floating overflow, rounding once.
- Display “Directional · n < 15” below 15 and “Powered” from 15. The badge reports sample threshold. `passAtK` validates integer inputs and uses `1 − C(n−c,k)/C(n,k)`; return null when n<k.
