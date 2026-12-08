---
surface: https://verdict.mistystep.io
---
# Verdict

Verdict turns two-way choices into rankings. A judge can compare names, companies, visual references, or candidate designs using the same workflow on desktop or phone. One list holds the entries and each lens asks a separate question, with its own judgments and ranking.

The private Deck Queue brings list rankings and blind one-variable duels into the same workspace. Judge keeps the question and candidates in view. Rank and Analyze explain the results using the append-only vote logs. Scripts and agents use the authenticated HTTP API.

## Product contract

Verdict serves one owner making private choices, with additional isolated human or agent judge identities. A list owns stable items, a lens owns a question and its rating view, a deck opens a list lens or Twincast, and a judgment answers a displayed pair. A list of names, companies, references, HTML proposals or headlines uses the same question-and-answer loop. Every committed choice survives the destruction of derived state. Coverage and informative close calls take priority over easy wins and repetitive choices.

There are no public polls, invitations, shared voting rooms, points, streaks, celebrations, judge leaderboards, ads, analytics or trackers. Kind labels describe artifacts. Operational error reports carry bounded diagnostic fields. Judge never shows suggestions, predictions, ratings, ranks, win counts or another judge’s choices.

## Source precedence

These units and [DESIGN](../DESIGN.md) define the rebuild. Current HTTP, D1, visual A/B and Access contracts take precedence over the earlier local-only CLI, file-backed persistence and universal two-card key map. Historical compatibility and rebuild acceptance remain explicit where applicable. A named check exercises the current behavior it covers. Requirements that extend the current implementation require their own acceptance evidence.

## Recovery map

| Pre-migration source | Contract in this corpus |
| --- | --- |
| CORE and EDGE | [Product contract](#product-contract), [workspace access](access-verdict.md), [service health](report-service-health.md) |
| LIST and LENS | [Build](build-a-deck.md), [lenses](manage-lenses.md), [brand kits](validate-brand-kits.md) |
| JUDGE and PAIR | [Judge](judge-a-pair.md), [pairing](select-pairs.md), [media](serve-judging-media.md), [blindness](enforce-blindness.md) |
| LOG, RANK and API | [Log](record-votes.md), [Elo](compute-elo.md), [Rank](read-and-export-rankings.md), [interop](export-judgments.md) |
| DSN | [Design](../DESIGN.md) |
| Twincasts, unified workspace and #25 | [Queue](browse-deck-queue.md), [Twincast](run-a-blind-duel.md), [Science](summarize-duel-science.md), [taste](collect-taste-feedback.md), [live picker](pick-live-prototypes.md), [riff brief](copy-riff-brief.md) |
