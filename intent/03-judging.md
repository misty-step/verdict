---
id: JUDGE
title: Judging
---

Judging is the product. The screen shows the lens question and two items. The judge answers, the next pair is
already there, and the rhythm is never broken by a spinner, a modal, or a score.

### Controls

| Intent | Keyboard | Phone |
| :--- | :--- | :--- |
| Choose left (top on a phone) | `←` | Tap the card |
| Choose right (bottom on a phone) | `→` | Tap the card |
| Tie: equally good, or too close to call | `↓` | **Tie** button |
| Undo the last judgment | `u` | **Undo** button |
| Add a quick note to this pair | `n`, type, `Enter` | **Note** button |
| Inspect both items at full size | `Space` | Expand icon on a card |
| Open a URL item in a new tab (from inspect) | `o` | The link in inspect |
| Switch lens | `l`, or `1`–`9` | Lens title at the top |
| Close, cancel | `Esc` | Back, or tap outside |
| Show the keys | `?` | — |

### Behavior

- **Undo** appends a retraction for the judge's latest live judgment in this lens and shows that pair again,
  with the same sides and any note restored. Pressing undo again walks further back. Nothing in the log is erased.
- **Notes** are one line, up to 500 characters. `n` opens the field and `Enter` stages the note on the current pair,
  where it shows quietly under the question. The next judgment carries it. `Esc` discards it.
- **Inspect** shows the pair large: images at full resolution, HTML proposals at their own viewport width, URL
  items with their full description. A judgment can be made from inspect with the same keys.
- **Position bias:** which item appears left or right is random for every pair, and each judgment records the
  sides it was shown on, so position bias can be measured.
- **Resume:** reopening a list opens the last lens used, with a fresh pair. Judging has no sessions to start or
  end; every judgment is saved the moment it is made.

### Acceptance

- [JUDGE-1] Every control in the table works as stated. Keyboard shortcuts never fire while focus is in a text
  field.
- [JUDGE-2] The next pair begins to appear within 100 ms of a judgment and is fully on screen within 300 ms, on a
  200-item list with 5,000 judgments.
- [JUDGE-3] A judgment applies only to the pair that was on screen when the key went down or the tap began.
  Holding a key casts one judgment, not a burst. A keypress that lands before the next pair is at least half
  visible is dropped, not queued, so it never answers a pair the judge has not seen.
- [JUDGE-4] A judgment is appended to `votes.jsonl` within 500 ms. If the append fails, the judge sees a calm error,
  the pair returns, and nothing is lost silently.
- [JUDGE-5] Undo is available after every judgment. It appends a `retract` record, restores the previous pair,
  sides and note, and can be repeated back to the first judgment in the lens.
- [JUDGE-6] While judging, no rating, rank, win count or predicted outcome is visible for either item.
- [JUDGE-7] A pair is never the same item twice. It is never the same two items as the pair just judged, unless
  only two items are active. An item appears in at most two consecutive pairs, unless fewer than four items are
  active.
