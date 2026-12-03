---
id: API
title: Interop and headless use
---

Verdict is a small program that agents, scripts and the app all drive through the same verbs. The web app adds no
action that the command line lacks.

### Command line

```sh
verdict new companies --title "Admired companies"
verdict import companies ~/supercortex/taste/companies.md --preview      # show what would be added
verdict import companies ~/supercortex/taste/companies.md
verdict lens add companies craft --title "Aesthetic craft" --question "Whose craft would you rather study?"
verdict pair companies --lens craft --json
verdict vote companies --lens craft --left stripe --right linear --winner stripe [--tie] [--note "…"] [--judge owner]
verdict undo companies --lens craft
verdict rank companies --lens craft [--model bt|glicko2|elo] [--judge owner] --json
verdict compare companies --json                                          # rank of every item under every lens
verdict export companies --lens craft --format elo-v1 | eval-trial-v1
verdict log verify companies
verdict serve [--port 4317]                                              # the app and its HTTP API
```

- Every verb accepts `--json` and then prints exactly one JSON value on stdout and one JSON error line on stderr.
- Exit codes: `0` ok, `1` runtime error (unknown list, item or lens; failed append), `2` usage error.
- `verdict serve` binds `127.0.0.1` by default. It serves the app, `GET /healthz`, and `/v1/<verb>` endpoints that
  take the same arguments and return the same JSON as the command line.

### Formats Verdict speaks

- **`supercortex.elo/v1` decks.** Export writes one lens as a deck: items, plus votes with `k`, `before` and `after`
  computed by an Elo replay. Import reads a deck's items and votes into one lens, keeping `seq` order, `at`,
  outcomes and notes.
- **`eval-trial/v1` rows.** Export writes two rows per live judgment, one for each item, so `tools/eval-pipe` can
  compare items head to head. The fields are:
  - `suite`: `<list>/<lens>`.
  - `case_id`: the pair's two IDs, sorted and joined by `~`.
  - `arm`: the item's ID.
  - `ok`: `true` for the winner. For a tie, `ok` is `false` for both items and `metrics.tie` is `true`.
  - `model`: the judge.
  - `reasoning`: `none`.
  - `trial`: the pair's meeting number.
  - `k`: `1`.
  - `commit`: the first 12 hex characters of the SHA-256 of `items.jsonl` at export.
  - `duration_ms`: `ms`.
  - `metrics`: `{lens, opponent, seq, tie, side}`.
  - `repo`: the list's configured repository, or `verdict` when none is set.

### Acceptance

- [API-1] Each verb above works headless with `--json`, follows the exit codes, and its HTTP twin returns the same
  JSON for the same arguments.
- [API-2] An exported `elo-v1` deck loads with `supercortex` `tools/elo` and passes its `replay()` audit. Importing
  that deck into a new list and exporting it again yields identical `items` IDs and identical vote `winner`, `loser`,
  `tie` and `note` values, in the same order.
- [API-3] Every row of an `eval-trial-v1` export passes `eval-pipe validate`.
- [API-4] An agent can judge a list end to end (`pair` → `vote` → `rank`) with `--judge <name>`, and its
  judgments appear in views filtered to that judge and in no others.
- [API-5] `verdict serve` refuses to bind a non-loopback address unless `--host` is given explicitly.
