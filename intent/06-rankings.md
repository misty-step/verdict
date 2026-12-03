---
id: RANK
title: Rankings
---

A leaderboard is a view over one lens of the log. It says where each item stands and how sure Verdict is, and it can
be recomputed with a different model at any time.

### Models

| Model | Use | Uncertainty shown |
| :--- | :--- | :--- |
| `bt`: Bradley-Terry (default) | The leaderboard. It fits all judgments at once, so the order of judging does not change the result. | 95% interval |
| `glicko2`: Glicko-2 | An alternative live view, updated per judgment, whose deviation shrinks as an item is judged. | ±2 RD |
| `elo`: Elo, the lens's K (32 by default) | Compatibility with `supercortex.elo/v1`, a familiar number, and the rating gap in pairing. | none |

All three report on the familiar Elo scale (1500 centre, 400 points per tenfold odds). A tie counts as half a win for
each item. Bradley-Terry adds a weak prior, one virtual tie per item against an average item, so an item with
one judgment does not jump to the top or the bottom.

### What the judge sees

- **Leaderboard:** rank, item, rating with its uncertainty band, and judgment count. Bands share one axis, so
  overlap is visible at a glance.
- **Progress:** judgments per item in this lens (`2 × judgments / active items`, the benchmark's measure) against
  the settled-order mark of 12. It comes with a plain estimate of time remaining at the judge's own pace, for example
  *About 8 minutes to a settled order*. Once the mark is reached it reads *Settled*. Progress is information, never
  a score.
- **Item detail:** the item's rank and rating in every lens, then its judgments with outcomes and notes. Retracted
  judgments are shown struck through.

### Acceptance

- [RANK-1] For the same log, lens, model and judge filter, the leaderboard is byte-identical JSON on every run and
  every machine.
- [RANK-2] Deleting `.cache/` and reopening the list reproduces every leaderboard exactly ([CORE-3]).
- [RANK-3] `elo` replays judgments in `seq` order with the lens's `k`, and matches `supercortex.elo/v1` `replay()` to within 1e-9 for the same votes.
- [RANK-4] `bt` is fitted to convergence (largest rating change under 0.01 points) and reports a 95% interval per
  item from the fit's curvature. On the benchmark, at the moment the order settles, the median share of items whose
  hidden strength lies inside its interval is at least 85%. On 2026-12-03 it measured 92%, 92% and 90% at N = 50, 100
  and 200.
- [RANK-5] A leaderboard for 200 items and 5,000 judgments renders within 200 ms of opening it.
- [RANK-6] Views are per judge. By default they show the list's default judge (`owner` unless set otherwise).
  `--judge <name>` picks another judge, and `--judge all` pools every judge. The app shows a judge picker only when
  more than one judge exists.
- [RANK-7] Retracted judgments, retired items and items outside a lens `filter` are excluded from the default
  leaderboard. Retired items can be shown on request, with their last ratings.
