---
id: EDGE
title: Boundaries
---

What Verdict deliberately is not, and what it never does.

### Not in Verdict

- **No gamification.** No points, streaks, levels, badges, confetti, sound effects, celebratory copy (*Great
  pick!*), daily goals or judge leaderboards.
- **No crowd.** There are no shared voting rooms, invitations, public polls or accounts. Several judges can exist
  (the owner, an agent, a friend at the same desk), but Verdict is not a social product.
- **No editing history.** Judgments are never edited or deleted, and undo is a new record. A mistaken judgment
  costs one keypress.
- **No machine opinion while judging.** Verdict never suggests a winner, ranks items by itself, or shows what an
  agent judge chose. Agents judge through the command line, and their judgments appear only where a view
  includes them.
- **No hidden network.** No analytics, telemetry, third-party fonts, scripts or trackers. The only outbound
  requests are URL previews and remote images fetched during an import the judge started, and a URL the judge
  explicitly opens in a new tab.

### Open questions for the owner

These are undecided. Until the owner rules on them, the defaults below hold.

- **Skip.** No skip control exists. A pair the judge cannot call is a tie or an undo. A `skip` record would be
  new information about the judge rather than the items.
- **Hosting.** Verdict runs locally with `verdict serve`. A private hosted instance behind Cloudflare Access is
  possible later. Public hosting is not planned.

### Acceptance

- [EDGE-1] No screen, notification or export contains points, streaks, badges, confetti, sounds or praise copy.
- [EDGE-2] With the browser's network log open, a full judging session (import already done, no URL opened)
  shows requests only to the Verdict server.
- [EDGE-3] No screen used for judging shows another judge's choice or any model's prediction.
