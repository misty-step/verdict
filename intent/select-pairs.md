---
surface: https://verdict.mistystep.io/app
covers: [src/elo.mjs, src/decks.mjs, src/app.mjs]
checks:
  - node --test src/elo.test.mjs test/deck-cadence.test.mjs
---
# Select the next informative pair

## Journey

A judge encounters new entries early. Forever decks revisit close calls after a sweep.

## Contracts

- Two active lens matches suffice to start a comparison for either cadence. A finite round target is capped by the number of unique unordered pairs.

- Given the same eligible entries, live judge/lens log, recent pairs and seed, return the same pair. Use FNV-1a over the seed and Mulberry32 for jitter and side assignment. Count only live votes between active lens matches. Another judge’s votes never affect pair selection.
- Finite cadence anchors on fewest live judgments with seeded tie breaking. Among unjudged opponents, minimize `10 × opponent games + |ΔElo| / 10`, with seeded jitter for ties. Never self-pair or serve a previously voted unordered pair in the same judge and lens history. Undo restores the original pair explicitly and retracts its rating effect. Its pair stays excluded from automatic selection.
- Prefer to skip the most recent pair and a third consecutive appearance with at least four eligible entries while unseen alternatives allow it. A fresh lens covers everyone once before anyone appears three times. Selection takes at most 50 ms for 200 items and 5,000 judgments. At the end of the sweep, return `pair: null`, `exhausted: true`, and settled progress.
- Forever cadence picks unseen pairs before revisits, ordered by fewer games of the less-seen entry, then fewer total games, then seeded jitter. Upon coverage, maximize `p(1−p)/(1+recent meetings)` over the most recent sweep-sized window and prefer the oldest meeting on ties. Skip the previous pair when at least three entries exist. New entries immediately introduce unseen pairs. Continue indefinitely. Report candidate count, votes across judges, and whether the current judge has completed a sweep.
- Benchmark 20 seeds each at N=50, 100, 200. Hidden strengths are Normal(0, 1.5²), choices follow the logistic strength difference, and the stopping point is Spearman ρ ≥ 0.9 for Bradley–Terry against the hidden order. Count two appearances per vote. Require median ≤13 judgments per item, at least 10% fewer judgments than uniform random, and at most 60% as many blowouts (≥90/10 calls) at every N. The runnable rebuild benchmark prints the table and accompanies pairing changes. At N=100 the reference median is about 600 votes, roughly 20 minutes at two seconds per choice.

The original reference run records these medians as a comparison point for future benchmark changes.

| Entries | Adaptive judgments per item | Random judgments per item | Blowouts, adaptive vs random |
| --- | --- | --- | --- |
| 50 | 11.6 | 14.4 | 15% vs 30% |
| 100 | 11.6 | 16.0 | 14% vs 31% |
| 200 | 12.6 | 14.6 | 12% vs 30% |
