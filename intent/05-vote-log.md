---
id: LOG
title: The vote log
---

`votes.jsonl` is the only record of judgment. Each line is one JSON record, appended and never rewritten. Every
other number Verdict shows is computed from it, so a better model next year re-reads the same raw choices and loses
nothing.

### Records

A judgment:

```json
{"schema":"verdict.vote/v1","seq":42,"at":"2026-12-03T14:05:09.120Z","kind":"vote","list":"companies","lens":"craft","judge":"owner","left":"stripe","right":"linear","winner":"stripe","loser":"linear","tie":false,"ms":1840,"note":"the type does the work"}
```

An undo:

```json
{"schema":"verdict.vote/v1","seq":43,"at":"2026-12-03T14:05:11.402Z","kind":"retract","list":"companies","lens":"craft","judge":"owner","retracts":42}
```

| Field | Meaning |
| :--- | :--- |
| `seq` | 1, 2, 3 … within the file, gap-free. The order of record. |
| `at` | ISO-8601 UTC time the judgment was made. |
| `kind` | `vote` or `retract`. |
| `judge` | Who judged: `owner` by default, or a named agent or person. |
| `left`, `right` | The sides the items were shown on. |
| `winner`, `loser`, `tie` | The outcome. For a tie, `winner` and `loser` only name the pair, as in `supercortex.elo/v1`. |
| `ms` | Time from the pair appearing to the choice, when a person judged. |
| `note` | Optional, up to 500 characters. |
| `retracts` | For `retract`: the `seq` of the judgment it cancels. |

The field names `seq`, `at`, `winner`, `loser`, `tie` and `note` match `supercortex.elo/v1` vote records exactly.
Ratings are deliberately absent: `before` and `after` ratings belong to a model, and a model is a view (see
*Rankings*).

### Acceptance

- [LOG-1] Judging and undoing only ever append. No Verdict command edits, reorders, truncates or deletes a line of
  `votes.jsonl`; the file's existing bytes are a prefix of the file after any operation.
- [LOG-2] Every line parses as one record of the shape above. `seq` is gap-free from 1, and every `retracts` names
  an earlier `vote` in the same lens that is not already retracted.
- [LOG-3] A crash mid-append never damages earlier records. A trailing line without a newline is ignored by readers,
  reported once, and never counted as a judgment.
- [LOG-4] Two processes judging the same list at once both land their records with unique `seq` values; neither
  is lost or interleaved mid-line.
- [LOG-5] A retracted judgment counts in no view. The retraction and the original both remain in the file.
- [LOG-6] `verdict log verify <list>` checks [LOG-2] and exits non-zero naming the first bad `seq`, without
  printing note text.
