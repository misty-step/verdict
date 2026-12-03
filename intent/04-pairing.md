---
id: PAIR
title: Adaptive pairing
---

The next pair is the one whose answer will teach the most. Early on, that means coverage: items nobody has
judged yet. Later it means close calls between items whose places are still uncertain. Blowouts and repeats teach
almost nothing, so they are rare.

### How a pair is chosen

Pairing is a pure function of one judge's judgments under one lens (plus a seed), recomputed after every
judgment. An agent judging the same lens never changes which pairs the owner is shown.

1. **Anchor:** the active item with the fewest judgments in this lens; ties broken at random.
2. **Opponent:** the item with the lowest cost against the anchor, where cost rises with the number of times these two
   have already met, with the opponent's own judgment count, and with the gap between their `elo` ratings.
3. **Sides:** left and right at random.

The reference is the selector in `supercortex` `tools/elo` (`cost = 100 × prior meetings + 10 × opponent judgments +
|Δrating| / 10`). Verdict may refine the cost, for example by weighting the rating gap by Glicko-2 uncertainty, but
only if the result still meets the benchmark below.

### The benchmark

The reference benchmark is a simulated judge with a hidden true order. Item strengths are drawn from
`Normal(0, 1.5²)` on the logit scale. The simulated judge prefers item A over item B with probability
`1 / (1 + e^(θB − θA))`. Each run continues until the Bradley-Terry leaderboard reaches Spearman ρ ≥ 0.9 against the
hidden order. That point is called a **settled order**. The benchmark runs 20 seeds at each of N = 50, 100 and 200.

Measured on 2026-12-03 with the reference selector, median results across the 20 seeds:

| Items | Adaptive: judgments per item | Random pairs: judgments per item | Blowouts, adaptive vs random |
| :--- | :--- | :--- | :--- |
| 50 | 11.6 | 14.4 | 15% vs 30% |
| 100 | 11.6 | 16.0 | 14% vs 31% |
| 200 | 12.6 | 14.6 | 12% vs 30% |

A **blowout** is a pair the hidden order says is at least a 90/10 call. "Judgments per item" counts each judgment
for both items it involves (`2 × judgments / items`).

### Acceptance

- [PAIR-1] Given the same log, lens and seed, the selector returns the same pair.
- [PAIR-2] Coverage first: in a fresh lens, every active item appears in one judgment before any item appears in
  three.
- [PAIR-3] On the benchmark, the median number of judgments per item to a settled order is at most 13 at
  N = 50, 100 and 200.
- [PAIR-4] On the benchmark, adaptive pairing needs at least 10% fewer judgments than uniform random pairing at
  each N, and serves blowouts at most 60% as often as random pairing.
- [PAIR-5] Retired items, and items a lens `filter` excludes, are never paired.
- [PAIR-6] Choosing the next pair takes at most 50 ms on a 200-item list with 5,000 judgments, so it can be
  computed ahead and meet [JUDGE-2].
- [PAIR-7] The benchmark is a runnable command in the repository and prints the table above. A pairing change
  ships with its fresh benchmark output.
