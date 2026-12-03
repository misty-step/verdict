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
verdict import companies ~/supercortex/taste/companies.md [--section "<heading>"]
verdict item edit|retire|restore companies <item-id> [--title …] [--body …] [--meta '{json}']
verdict lens add|edit companies craft --title "Aesthetic craft" --question "Whose craft would you rather study?" [--filter key=val] [--k 32]
verdict lens archive|unarchive companies craft
verdict pair companies --lens craft --json
verdict vote companies --lens craft --left stripe --right linear --winner stripe [--tie] [--note "…"] [--judge owner]
verdict undo companies --lens craft [--judge owner]
verdict rank companies --lens craft [--model bt|glicko2|elo] [--judge <name>|all] --json
verdict compare companies [--judge <name>|all] --json                    # rank of every item under every lens
verdict export companies --lens craft --format <elo-v1|eval-trial-v1>
verdict log verify companies
verdict serve [--port 4317] [--host <addr>]                              # the app and its HTTP API
```

- With `--json`, a verb prints exactly one JSON value on stdout when it succeeds, or one JSON error line on stderr
  when it fails. `export` always writes its format: one deck JSON document, or `eval-trial/v1` JSONL rows.
- Exit codes: `0` ok, `1` runtime error (unknown list, item or lens; failed append), `2` usage error.
- `verdict serve` binds `127.0.0.1` by default. It serves the app, `GET /healthz`, and `/v1/<verb>` endpoints that
  take the same arguments and return the same JSON as the command line.

### `supercortex.elo/v1` decks

Export writes one lens, for one judge, as a complete deck that `tools/elo` loads as-is:

- `schema` is `supercortex.elo/v1`, `deck` is `<list>.<lens>`, and the deck also carries `title`, the lens's `k`,
  `createdAt` and `updatedAt`.
- `items` holds every active item in the lens plus every item a live judgment names, retired or filtered-out
  items included. Each item carries `id`, `title`, `meta`, `addedAt`, and `rating`, `wins`, `losses`, `ties` and
  `matches` from an Elo replay.
- `votes` holds the live judgments in `seq` order, renumbered from 1: `seq`, `at`, `winner`, `loser`, `tie`, `k`,
  `before`, `after`, and `note` when present.

Import reads a deck into one new lens, keeping its `k`, its items, and its votes' order, `at`, outcomes and notes
(see *The vote log* for how imported judgments are recorded).

### `eval-trial/v1` rows

Export writes two rows per live judgment, one for each item, so `tools/eval-pipe` can compare items head to head:

| Field | Value |
| :--- | :--- |
| `schema`, `ts` | `eval-trial/v1`; the judgment's `at` |
| `repo`, `suite`, `case_id` | The list's configured repository (else `verdict`); `<list>/<lens>`; the pair's two IDs sorted and joined by `~` |
| `commit` | The first 12 hex characters of the SHA-256 of `items.jsonl` at export |
| `arm`, `ok` | The item's ID; `true` for the winner. A tie is `false` for both, with `metrics.tie` `true` |
| `model`, `reasoning` | The judge; `none` |
| `trial`, `k` | `n` for this judge's `n`th live judgment of this pair, so it never repeats within a case and arm; `1` |
| `duration_ms` | `ms`, or `0` when the judgment has none |
| `metrics` | `{lens, opponent, seq, tie, side}`, all scalars; `side` is `left` or `right` |

### Acceptance

- [API-1] Each verb above works headless with `--json` and follows the output and exit-code rules. Its HTTP twin
  returns the same JSON for the same arguments.
- [API-2] An exported `elo-v1` deck loads with `supercortex` `tools/elo` `loadDeck()`, and `replay()` reproduces
  its stored ratings. Importing that deck into a new list and exporting it again yields the same item IDs, the same
  `k`, and the same vote `winner`, `loser`, `tie` and `note` values in the same order.
- [API-3] Every row of an `eval-trial-v1` export passes `eval-pipe validate`, including for imported judgments and
  for judgments made by agents.
- [API-4] An agent can judge a list end to end (`pair` → `vote` → `rank`) with `--judge <name>`. Its judgments
  appear in views for that judge and in `--judge all`, never in the default judge's views or pairing.
- [API-5] `verdict serve` refuses to bind a non-loopback address unless `--host` is given explicitly.
