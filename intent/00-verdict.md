---
id: CORE
title: What Verdict is
---

Verdict turns any list into a fast, quiet run of two-way choices, and the choices into a ranking you can trust.
Shown two things at once, you know which one you prefer. Ask yourself to rank fifty things and you stall. Verdict asks
only the easy question, *this or that?*, and does the arithmetic.

It works on lists of any kind: companies and career targets, candidate project names, aesthetic references,
Design Arena proposals rendered as live HTML or images, headline copy, personal lists. A list is judged through one
or more **lenses**, each a different question, so *Aesthetic craft* and *Want to work there* can rank the same
companies independently.

Verdict was built for one owner judging alone, at a desk or on a phone. It is not a voting or polling product.

### Doctrine

1. **The log is the truth.** Every judgment is appended to an immutable log. Ratings, leaderboards, uncertainty
   and progress are views computed from it, so they can be thrown away and recomputed at any time. A better rating
   model later re-reads the same log, with nothing lost and no migration.
2. **Every click should teach.** Pairs are chosen for what the next answer will reveal. Obvious blowouts and stale
   repeats waste the judge's attention.
3. **One list, many questions.** Items exist once. Lenses add questions, never copies.
4. **Quiet judgment.** No points, streaks, badges, confetti or praise. The reward is a clearer ranking.
5. **Judging is blind.** While judging, the screen never shows ratings, ranks, or predicted winners, because
   anything shown there anchors the choice.
6. **Headless first.** Every action in the app is also a command with `--json` output, so agents and scripts can
   import lists, cast judgments and read rankings without the interface.

### Vocabulary

| Term | Meaning |
| :--- | :--- |
| **List** | A named set of items, such as `companies`. |
| **Item** | One thing to judge: text, a URL, an image, or an HTML page. Its ID never changes. |
| **Lens** | One question asked of a list, such as *Where would you rather work?* Ratings are kept per lens. |
| **Judgment** | One answer to one pair under one lens: left, right, or tie. |
| **Vote log** | The append-only `votes.jsonl` file that holds every judgment and every undo. |
| **View** | Anything computed from the log: leaderboards, ratings, uncertainty bands, progress, the next pair. |

### Acceptance

- [CORE-1] Any of the source shapes in *Lists and items*, from a pasted list to a folder of HTML proposals,
  becomes a judgeable list without editing the source by hand.
- [CORE-2] On the pairing benchmark ([PAIR-3]), a 100-item list reaches a settled order in a median of about 600
  judgments: roughly 20 minutes at two seconds a choice.
- [CORE-3] Deleting every derived file for a list and reopening it shows identical leaderboards, because they are
  recomputed from the log alone.
