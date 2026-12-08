---
surface: https://verdict.mistystep.io/app
covers: [src/elo.mjs, public/app-rank.js]
checks:
  - node --test src/elo.test.mjs test/deck-cadence.test.mjs
---
# Replay and explain list ratings

## Journey

A judge can reproduce a ranking from the immutable log and distinguish a short round from a confident lead.

## Contracts

- Filter to live votes in scope between active eligible entries. Replay in sequence order at 1500 initially, with expected score `1/(1+10^((other−self)/400))`. Score 1, 0.5 or 0. Apply each side’s own K times score minus expectation, with K=32 before 10 games and 16 thereafter. Clear and historical votes get full weight and Edge gets half. Both Weak deducts half K times expected score against virtual 1500 from each side, increments games and Both Weak only.
- Information starts at 0.25 per entry. Add weighted `p(1−p)` at replayed ratings for each appearance, with the virtual opponent for Both Weak. SE is `400/(ln(10) × √info)`, and 95% limits are rating ±1.96 SE. Under three games is uncalibrated. At least three and SE ≤100 is settled, otherwise settling. Sort on unrounded Elo descending, games descending, then ID ascending. Display one decimal for ratings and limits.
- A finite round targets the lesser of ceil(1.5 × active count) and N(N−1)/2, or zero below two, and completes at the target or when converged. Convergence requires ≥3 games for every entry and the leader’s lower bound strictly above every other upper bound. Show provisional completion separately. Finite progress counts unique live unordered comparisons. The coverage mark is 12 judgments per entry, capped by pair capacity. Estimate remaining time from up to 50 positive timing samples, with 2.5 seconds per vote until three are available. Continue serving unseen pairs after the round target until the sweep is exhausted.
- Rebuilds produce byte-identical JSON from the same input after derived state is cleared. Target a 200-item, 5,000-vote board within 200 ms. The workspace defaults to live Elo. Alternate model compatibility uses a constant-K legacy Elo view, an order-independent Bradley–Terry fit with a virtual average tie per item and curvature-based 95% intervals, and Glicko-2 with ±2 RD. All report on the Elo scale and ordinary ties count as half wins. Bradley–Terry stops below 0.01 points maximum change and covers at least 85% of true strengths at benchmark settlement. Alternate fit acceptance extends the live Elo implementation.
