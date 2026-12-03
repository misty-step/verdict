# Verdict — PRODUCT

> Active Folio, part 1 of 2: what Verdict promises. `DESIGN.md` is part 2: how it looks, moves and feels.
> Compiled from the Atomic Intent Units in [`intent/`](intent/) by `node scripts/folio.mjs build`. Do not edit
> this file by hand; edit a unit and rebuild. Code that disagrees with the Folio is a bug in the code, or a Folio
> change that has not been written yet.

9 units · 50 acceptance criteria

## Contents

1. [What Verdict is](#1-what-verdict-is) · `CORE` · 3 criteria
2. [Lists and items](#2-lists-and-items) · `LIST` · 6 criteria
3. [Lenses](#3-lenses) · `LENS` · 6 criteria
4. [Judging](#4-judging) · `JUDGE` · 7 criteria
5. [Adaptive pairing](#5-adaptive-pairing) · `PAIR` · 7 criteria
6. [The vote log](#6-the-vote-log) · `LOG` · 6 criteria
7. [Rankings](#7-rankings) · `RANK` · 7 criteria
8. [Interop and headless use](#8-interop-and-headless-use) · `API` · 5 criteria
9. [Boundaries](#9-boundaries) · `EDGE` · 3 criteria

---

## 1. What Verdict is

<sub>`CORE` · source: [`intent/00-verdict.md`](intent/00-verdict.md)</sub>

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

---

## 2. Lists and items

<sub>`LIST` · source: [`intent/01-lists.md`](intent/01-lists.md)</sub>

A list is a folder of plain files that a person can read, diff and commit next to the material it ranks.

```text
<list>/
  list.json      # the list: id, title, lenses (small and editable; holds no judgments)
  items.jsonl    # append-only item events: add, edit, retire, restore
  votes.jsonl    # append-only judgments and undos (see The vote log)
  media/         # imported images and HTML, named by SHA-256 so identical files are stored once
  .cache/        # derived views and URL previews; safe to delete at any time
```

Lists live under `$VERDICT_HOME` (default `~/.local/share/verdict/`) unless a path is given, so a list can sit inside
the repository whose material it judges.

### Getting a list in

Verdict reads what people already have. Every import shows the detected items first. The judge can deselect
items, or narrow the import to one Markdown section, before anything is written.

| Source | Becomes |
| :--- | :--- |
| Pasted text, one item per line | Text items |
| Markdown list items, such as `- **[Stripe](https://stripe.com)** — editorial product craft` | Bold or link text becomes the title, the first link becomes the URL, and the text after `—` or `:` becomes the body. A bullet that names a group, like `Frontier Labs (Anthropic, OpenAI, Google DeepMind)`, stays one item |
| Markdown tables | One item per row: the first column is the title, the other columns go into `meta` |
| JSON array or JSONL of `{id?, title, body?, url?, image?, html?, meta?}` | Items as given |
| A folder of files | `.png .jpg .webp .gif .avif .svg` become image items, `.html` become HTML items, `.md .txt` become text items. The file name becomes the title |
| A Design Arena bundle: a folder whose subfolders each hold an `index.html` (`lane-*`, or the blind `A`…`E` of a packaged arena) | One HTML item per subfolder, titled by the folder name, with the subfolder's scripts, styles and data stored alongside it. A packaged blind arena keeps its anonymous labels, so judging stays blind |
| A list of URLs | URL items |
| A `supercortex.elo/v1` deck | Its items, plus its votes as one lens (see *Interop and headless use*) |

`taste/companies.md` imports with links and descriptions intact. `taste/names.md` imports one chosen section
of candidate names at a time.

### Items

Every item has an `id`, a `title`, one `kind`, and free-form `meta` (strings, numbers, booleans, or arrays of
them). The kind decides what the judge sees:

- **text**: a title, with an optional body of up to 600 characters.
- **url**: a title, the URL's domain, an optional description, and a preview image if one was fetched. Previews are
  fetched once, at import, into `.cache/`. A preview that fails to load falls back to the text form. Judging never
  waits on the network.
- **image**: one image, fitted whole inside the card and never cropped. Remote images are downloaded into
  `media/` at import, so judging needs no network.
- **html**: a live render of one self-contained page, such as a Design Arena proposal. The page runs in an
  isolated frame: scripts may run, but it cannot reach Verdict, cookies, storage, or the network.

### Acceptance

- [LIST-1] Each source shape in the table above imports into items of the stated kinds. The fixture
  `testdata/companies.md` (a copy of `taste/companies.md` from 2026-12-03) previews as seven URL items, one per
  company bullet (Frontier Labs is one item), plus three text items from its lens-definition bullets, which the
  judge can deselect before import.
- [LIST-2] IDs are stable. An explicit `id` is kept. Otherwise the ID is a lowercase slug of the title, and a
  collision within one import gets `-2`, `-3`, and so on. An item's ID never changes after it is added.
- [LIST-3] Re-importing a source is a sync, never a duplication. Each incoming item matches an existing one by
  explicit `id`, else by URL, else by source path within an imported folder, else by title slug. Unchanged items do
  nothing. A matched item whose title, body, URL or `meta` changed appends one `edit` event. New items append `add` events. Items that have disappeared from the
  source are reported and kept; they are never retired automatically.
- [LIST-4] Retiring an item removes it from pairing and from the default leaderboard. Its past judgments stay
  in the log, and `restore` brings the item back with its history intact.
- [LIST-5] After import, judging any list (images, HTML proposals and URL previews included) makes no network
  request from the browser to anything but the Verdict server. The one exception is the judge explicitly opening
  a URL item in a new tab.
- [LIST-6] Judging stays smooth on lists of 2–2,000 items; the product is tuned for 50–200.

---

## 3. Lenses

<sub>`LENS` · source: [`intent/02-lenses.md`](intent/02-lenses.md)</sub>

A lens is one question asked of a list. The same companies can be judged for *Aesthetic craft*, *Product
inspiration* and *Want to work there*, and each lens gives its own ranking. No item is copied.

```json
{"id": "work", "title": "Want to work there", "question": "Where would you rather work?", "filter": {"hiring": true}}
```

- `id` is a short slug, `title` is what the switcher shows, and `question` is the prompt over every pair.
- `k` (optional, default 32) is the lens's Elo K. A lens imported from a `supercortex.elo/v1` deck keeps that
  deck's `k`.
- `filter` (optional) narrows the lens to items whose `meta` matches every key. An array value in `meta` matches
  when it contains the filter value. A lens can therefore cover part of a list without a second list.
- A new list starts with one lens, `overall`, asking *Which is better?*

Lenses are defined in `list.json`. Adding a lens, editing its title or question, or archiving it never touches
`votes.jsonl`.

### Acceptance

- [LENS-1] Every judgment records exactly one lens. Ratings, uncertainty, progress and pairing are computed per
  lens; a judgment under one lens never moves a rating in another.
- [LENS-2] An item's edit (title, body, `meta`) appears under every lens at once, because items exist once per list.
- [LENS-3] Switching lens takes one action (`l` or `1`–`9` on a keyboard, one tap on a phone), shows that
  lens's question, and resumes judging under it. No other lens loses its place.
- [LENS-4] The **lens comparison** view shows each item's rank under every lens side by side. It can be sorted by
  any lens and by divergence, the largest rank gap between lenses, so *high craft, low want-to-work* surfaces first.
- [LENS-5] Archiving a lens hides it from the switcher and from pairing. Its judgments and leaderboard stay
  readable, and unarchiving restores it unchanged.
- [LENS-6] A lens with a `filter` pairs and ranks only matching items. Changing the filter changes the view and
  never deletes judgments.

---

## 4. Judging

<sub>`JUDGE` · source: [`intent/03-judging.md`](intent/03-judging.md)</sub>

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

---

## 5. Adaptive pairing

<sub>`PAIR` · source: [`intent/04-pairing.md`](intent/04-pairing.md)</sub>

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

---

## 6. The vote log

<sub>`LOG` · source: [`intent/05-vote-log.md`](intent/05-vote-log.md)</sub>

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
| `ms` | Optional. Time from the pair appearing to the choice, when a person judged in the app. |
| `note` | Optional, up to 500 characters. |
| `retracts` | For `retract`: the `seq` of the judgment it cancels. |

Judgments imported from a `supercortex.elo/v1` deck record `left` as the winner and `right` as the loser, and the
judge named at import (default `import`). They carry no `ms`. Position-bias measurements skip them.

The field names `seq`, `at`, `winner`, `loser`, `tie` and `note` match `supercortex.elo/v1` vote records exactly.
Ratings are deliberately absent: `before` and `after` ratings belong to a model, and a model is a view (see
*Rankings*).

### Acceptance

- [LOG-1] Judging and undoing only ever append. No Verdict command edits, reorders, truncates or deletes a line of
  `votes.jsonl`; the file's existing bytes are a prefix of the file after any operation.
- [LOG-2] Every line except a reported torn fragment ([LOG-3]) parses as one record of the shape above, with only `ms` and `note` optional on a `vote`. `seq`
  is gap-free from 1. Every `retracts` names an earlier `vote` by the same judge in the same lens that is not
  already retracted.
- [LOG-3] A crash mid-append never damages earlier records. The next append first ends a torn trailing fragment with
  a newline. Readers skip that line, report it once as torn, and never count it, and `seq` continues from the last
  whole record.
- [LOG-4] Two processes judging the same list at once both land their records with unique `seq` values; neither
  is lost or interleaved mid-line.
- [LOG-5] A retracted judgment counts in no view. The retraction and the original both remain in the file.
- [LOG-6] `verdict log verify <list>` checks [LOG-2] and exits non-zero naming the first bad `seq`, without
  printing note text.

---

## 7. Rankings

<sub>`RANK` · source: [`intent/06-rankings.md`](intent/06-rankings.md)</sub>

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

---

## 8. Interop and headless use

<sub>`API` · source: [`intent/07-interop.md`](intent/07-interop.md)</sub>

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

---

## 9. Boundaries

<sub>`EDGE` · source: [`intent/08-boundaries.md`](intent/08-boundaries.md)</sub>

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
