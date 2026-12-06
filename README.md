# Verdict

Verdict (Supreme Verdict) turns any list into a fast, quiet run of *this or that?* choices and ranks it from an
immutable vote log. It handles companies, names, aesthetic references, Design Arena proposals, headlines and more,
judged under as many lenses as you like.

v0.5 reorganises the workspace around three nouns and three verbs. It runs on **Cloudflare Workers + D1**
with a public landing at `/` and an Access-protected cockpit at `/app`. Both work on Node locally.

## Three nouns, three verbs (v0.5)

| | |
| :--- | :--- |
| **Entry** | One thing to judge: hero, dark/mid-page and mobile screenshots plus a looping H.264 Motion clip on the card face, and a live link (new tab, `noopener noreferrer`). |
| **Deck** | One default question per list, plus one deck per open Twincast. |
| **Vote** | An append-only judgment with clear, edge or both weak conviction. |
| **Judge** | Use `1`–`5` to select conviction, then `Enter` to submit. A click submits immediately. Use `t` for an equal tie. Select **Add note…** or press `n` to open the optional taste note. List decks also support `u` to undo, `s` to skip, and `i` to inspect. |
| **Rank** | Live Elo with 95% intervals, counts for Both Weak, and a visual dossier for the selected entry. A Twincast shows your result under its blind labels. |
| **Analyze** | SVG Sankey diagrams for deck votes and settled duels, plus paired statistics and taste feedback. |

`/app` opens the unified Deck Queue. Twincasts awaiting your vote appear first, followed by list decks with a round in progress. Voted Twincasts and completed list rounds follow. List decks ask **Which is better?** and use the first active lens. The Judge header offers any other lenses. A list round targets `ceil(1.5 × active entries)` judgments. Verdict calls the lead converged when every entry has at least three judgments and the leader’s 95% interval clears every other entry’s interval.

Migration `0011_conviction_voting.sql` adds conviction to both immutable vote logs. Older votes retain full weight under the original Elo schedule. Migration `0012_taste_notes.sql` adds optional taste fields to both logs. Migration `0013_duel_archive.sql` adds archive timestamps and display media overrides. Apply migrations before deploying the Worker.

```sh
node scripts/demo-votes.mjs http://127.0.0.1:8787     # local only: reproducible demo votes so Rank and Analyze have data
DISPLAY=:0 npm run verify:browser -- http://127.0.0.1:8787 --out artifacts/v2
# headed Chrome, desktop and phone screenshots and 12–15 s H.264 walkthroughs
```

## Active Folio

Verdict is specified before it is built. The Folio is the source of truth, and code that disagrees with it is a bug.

| File | What it holds |
| :--- | :--- |
| [`folio/`](folio/) | Atomic Intent Units: one promise per file, each with numbered acceptance criteria |
| [`PRODUCT.md`](PRODUCT.md) | What Verdict promises, compiled from `folio/` (never edited by hand) |
| [`DESIGN.md`](DESIGN.md) + [`design/tokens.json`](design/tokens.json) | How it looks, moves and feels |
| [`.chimera/factory.yaml`](.chimera/factory.yaml) | Which standing Misty Step delivery loops this repo inherits |

```sh
node scripts/folio.mjs build            # recompile PRODUCT.md after editing folio/
node scripts/folio.mjs check            # exit 1 on drift, malformed units, dangling references or a broken token contract
node --test scripts/folio.test.mjs      # the compiler's own tests (Node >= 22, no install)
```

## Run it locally

Node ≥ 22.13 supplies the local database through `node:sqlite`. Install the development dependencies to run the browser tests or Wrangler.

```sh
npm run dev                             # node src/dev-server.mjs → http://127.0.0.1:8787, judge "local-judge"
node src/dev-server.mjs --db :memory:   # throwaway database
```

The dev server runs the Worker's own request handler (`src/app.mjs`) on Node's HTTP server, with D1 emulated on
`node:sqlite` (`src/d1-sqlite.mjs`) and `migrations/*.sql` applied in order, exactly as `wrangler d1 migrations apply`
does. The three seed lists arrive with migration `0002_seed.sql`; the companies' brand kits with `0003_company_brand_kits.sql`;
previews captured after 0002 shipped with `0004_reference_previews.sql`; whole items added later (Superlogical) with
their own upsert migration, `0007_add_superlogical.sql`. Migration `0008_duels_and_science.sql` adds three demo duels and an append-only duel vote log.

To run on the real Workers runtime (workerd + local D1) instead: `npm install`, `cp .dev.vars.example .dev.vars`,
`npm run cf:migrate:local`, `npm run cf:dev`.

## Test

```sh
node scripts/folio.mjs check && npm test
node scripts/seed.mjs check                                                          # seed SQL matches seed/lists.json
DISPLAY=:0 npm run verify:browser -- http://127.0.0.1:8787                           # headed Chrome and signed Access simulation
DISPLAY=:0 node scripts/verify-brand-kits.mjs [--out dir]                            # brand-kit dossier proof, all 10 companies
DISPLAY=:0 node scripts/record-walkthrough.mjs [--out dir]                           # record a .webm + .mp4 walkthrough
```

`src/brand-kit-gate.test.mjs` is the anti-bare-text gate (see *Visual proof* below). `src/*.test.mjs` also covers Elo
determinism and the K schedule, undo-as-retraction replay, adaptive pairing rules and its
50 ms budget, Markdown/JSON import, the three export formats, and every API route through the real handler, including
the database triggers that keep the vote logs append-only. Set `SUPERCORTEX_REF` to a full reference checkout for
additional export compatibility checks. If `EVOKE_STAGE_DIR` is set, tests can also use its bundled Elo reference.

`npm run verify:browser` requires system Chrome, `ffmpeg`, `ffprobe`, and Playwright's recorder (`npx playwright-core install ffmpeg`). Start the local Worker and seed demo votes as shown above. The verifier checks 1440×900 and 390×844 in light, dark and system themes, including reduced motion. A signed Access fixture sends the assertion only to the app shell and API and checks that the public modules hydrate the Deck Queue. The verifier fails on console errors, CSP violations, HTTP errors or horizontal overflow. It writes screenshots, two MP4s and `browser-proof.json` to `artifacts/v2/` by default.

Run `node scripts/verify-judging.mjs --headed` for the Twincast keyboard, media, taste and queue walkthrough. It starts an isolated local server and writes proof to `/tmp/proof/`.

## Use it

| Intent | Keyboard | Phone |
| :--- | :--- | :--- |
| Clear Left, Edge Left, Both Weak, Edge Right, Clear Right | `1`–`5`, then `Enter` | Tap the conviction control once |
| Tie (Equal) | `t` | **Tie (Equal)** |
| Undo the last list judgment | `u` | **Undo** |
| Write an optional taste note | `n`, type, `Enter` to submit a selected vote or `Esc` to leave the field | Taste note input |
| Switch both previews | `d` / `m` | **Desktop** / **Mobile** |
| Play or pause both clips | `Space` | **Play / pause** |
| Zoom both screenshots | `z`, `Esc` to close | Tap a screenshot |
| Skip this list pair | `s` | **Skip** |
| Inspect the brand kits and notes | `i` | **Inspect brand kit & notes** |
| Show keyboard shortcuts | `?` | **?** |

Shortcuts never fire while a text field has focus or the lightbox is open, and nothing else can swallow them: the
handler runs in the capture phase, so a focused video, media tab or swatch never seeks, plays or clicks instead. Undo appends a `retract` record and brings back the exact pair,
sides and note. Select a deck in **Decks** and a lens in **Judge**. **Rank** shows the Elo board, 95% intervals, Both Weak counts, dossiers and exports. **Analyze** shows vote flows, taste tags by verdict, and recent notes. Open-duel feedback is visible to its judge until settlement. **New deck** imports pasted or uploaded Markdown or JSON after a preview.

## API

The landing and demo routes listed under *Deploy* are public. Workspace APIs require an Access identity in production. Writes use same-origin JSON.

| Route | What it does |
| :--- | :--- |
| `GET /healthz` · `GET /api/health` | `{"status":"ok","service":"verdict","environment":…,"release":…,"d1":"ok"}`, unauthenticated |
| `POST /api/client-error` | Validates and rate limits same-origin browser error reports. Accepts an error kind and an optional known source file and position. |
| `GET /api/session` | The judge, environment and release |
| `GET /api/decks` · `GET /api/flows` | Unified Deck Queue and vote flows, including taste analysis |
| `POST /api/decks` | Creates an Elo deck from `{title, id?, description?, question?, kind?, blind?, cadence?}`. Cadence defaults to `finite`. |
| `GET /api/decks/:id` · `PATCH /api/decks/:id` | Read a deck or change its list's cadence with `{cadence: "finite" \| "forever"}`. Use the URL-encoded deck ID from the queue, or the list ID for its default lens. |
| `GET /api/decks/:id/next` | The next blind pair and progress. Forever decks also report `total_votes` across judges for active candidates, `candidate_count`, and `revisiting` once the current judge has seen every active pair. |
| `POST /api/lists/:list/items` | Add candidates with `{candidates: [...]}`. Forever pairing prioritizes new references as soon as they are added. |
| `GET /api/export/taste.json` | Visible taste votes and tag frequencies by verdict |
| `GET /api/lists` · `GET /api/lists/:list` | Lists with lenses and counts; one list's lenses and items |
| `POST /api/lists/import` | `{text, format?, preview?, select?, section?, list?, title?, lens?: {title, question}}`; `preview: true` writes nothing; importing into an existing `list` syncs ([LIST-3]) |
| `GET /api/lists/:list/lenses/:lens/pair` | The next pair (blind: no ratings) and progress; `?skip=a~b` asks for a different one |
| `POST /api/lists/:list/lenses/:lens/votes` | `{left, right, outcome: left\|right\|tie\|both_weak, conviction?, note?, ms?, taste_note?, taste_tags?}` → the vote and the next pair |
| `POST /api/lists/:list/lenses/:lens/undo` | Retracts the judge's latest live vote in the lens and returns the restored pair |
| `GET /api/lists/:list/lenses/:lens/leaderboard` | Elo leaderboard; `?judge=all` pools every judge |
| `GET /api/lists/:list/votes.jsonl` | The whole log as `verdict.vote/v1` records |
| `GET /api/lists/:list/lenses/:lens/export/eval-trial.jsonl` | `eval-trial/v1` rows (passes `eval-pipe validate`) |
| `GET /api/lists/:list/lenses/:lens/export/elo.json` | A `supercortex.elo/v1` deck with its legacy Elo replay. Use `votes.jsonl` for conviction. |
| `POST /api/seed` | Re-runs the idempotent seed (`INSERT OR IGNORE`) |


## Blind duels and science

| Route | Request or result |
| :--- | :--- |
| `POST /api/duels` | `{title, lane?, varied_factor, base_sha?, arm_a_manifest, arm_b_manifest}` |
| `GET /api/duels` · `GET /api/duels/:id` | Blinded slots, the visible comparison, and the current judge's vote. Settled duels include full arm manifests. |
| `POST /api/duels/:id/vote` | `{winner_slot: "A" \| "B" \| "tie", conviction?, rationale?, judge_model?, judge_family?, taste_note?, taste_tags?}` |
| `POST /api/duels/:id/settle` | The creator sends `{}` to close an open duel with votes and reveal the arms. |
| `POST /api/duels/:id/archive` | The creator hides the duel from the open queue and can still retrieve it by ID. Repeated calls return the original `archived_at`. |
| `POST /api/duels/:id/media` | The creator can backfill display media on an active open duel with `{A?: media, B?: media}`, keyed by the visible slots. Supplied fields replace existing values while preserving the original manifests and votes. |
| `GET /api/science` | Elo leaderboards per lane and varied factor, and paired comparisons per ordered control/treatment contrast. |
| `GET /api/public/showcase` | Fixed demo duel and statistics from a seeded experiment. |

Both voting APIs accept a one-line `taste_note` up to 280 characters and `taste_tags` as an array of supported labels from `GET /api/session`. Tags summarize the verdict across the comparison.

The default lane is `human`. Use `frontier_agent` for Frontier judging. Both manifests must provide `builder_family`, a `factors` object of
named string values, and a plain-text `payload: {title, body}`. Optional `builder_model` and `builder_id` provide
builder provenance. Factor keys must match and only the value of `varied_factor` may differ. The submitted first arm
is the control. The API assigns visible slots at random and withholds factor values until settlement.

For human duels, supply a descriptive title and either visual media or at least 12 characters of prose in each arm.
Placeholder build titles, runner output and arms with neither prose nor media return HTTP 422.
An arm with media can omit its body. Inline previews accept HTTPS media URLs and same-origin assets under
`/brand-kits/` or `/media/`. Set `payload.media` fields `desktop`, `desktop_dark`, `mobile`, `video`,
`images` (an array of URLs) or `preview_url`. URLs in the body or `payload.links` and legacy `payload.brand_kit`
fields also work. Serve walkthroughs as H.264 MP4 for Chrome playback.

Clear and edge wins use full and half K respectively. Both Weak uses `winner_slot: "tie"` with
`conviction: "both_weak"` and applies half-K losses against a virtual 1500 opponent to both arms.

Each judge has one vote per duel. The Frontier lane requires the exact seat IDs `claude-fable-5-2` (`anthropic`),
`gpt-6.2-astra` (`openai`) or `gemini-4-carbon-high` (`google`). Both builder families must differ from the judging
seat's family. Local mode lets you preview those seat choices. Each receipt carries a SHA-256 digest binding the vote
record to the authenticated judge identity. Votes with explicit conviction use the `verdict.duel-vote/v2`
signature with conviction immediately before the timestamp. Historical receipts keep their v1 signatures.

Science uses settled duels. Elo replays votes in database append order with a base K of 32, match counts and rating
standard errors. The paired test takes the majority preference as one outcome per duel. Ties and split judgments
count in paired n and the win-rate denominator. The exact two-sided McNemar p-value uses the decisive paired outcomes.
The badge switches from **Directional · n < 15** to **Powered** at 15 pairs. It reports the sample threshold and
does not assert statistical significance.

## Deploy to `verdict.mistystep.io`

Needs a Cloudflare login with Workers and D1 on the account that owns `mistystep.io`.

```sh
npm install
npx wrangler login
npx wrangler d1 create verdict           # paste the printed database_id into wrangler.toml
npm run cf:migrate                       # applies every pending migration to remote D1
npm run cf:deploy                        # reports the deployed Git commit in both health endpoints
curl -s https://verdict.mistystep.io/healthz
```

Set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` from the Access application's settings. Protected requests require a valid
signed `Cf-Access-Jwt-Assertion`. The workspace will return 401 if either setting is missing. For Frontier judging,
set `FRONTIER_JUDGES` as a Worker secret containing a JSON object mapping authenticated email identities to exact
model IDs. Each Frontier seat needs a dedicated Access identity.

Configure Cloudflare Access to allow workspace users and exclude the public paths below from the Access gate. Use
public path overrides or more specific Access applications with Bypass policies. [Cloudflare Access application configuration](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/applications/methods/update/)

- Site and health `/`, `/healthz`, `/api/health`, `/api/public/showcase`, `/api/client-error`, `/index.md`, `/llms.txt` and `/favicon.svg`.
- Workspace assets `/app.css`, `/app.js`, `/app-errors.js`, `/app-kit.js`, `/app-rank.js`, `/app-analyze.js` and `/duels.js`. Include new root `/app-*.js` modules as they are added.
- Landing assets `/landing.html`, `/landing.css`, `/landing.js`, `/landing-theme.js`, `/landing-components.css` and `/landing-components.js`.
- Shared assets `/brand/*`, `/fonts/*`, `/media/landing/*`, `/gallery` and `/gallery/*`.

Keep `/app`, `/app/*`, the legacy workspace routes, `/brand-kits/*`, private media and the remaining `/api/*` routes
protected. The Worker independently enforces the public routes and their permitted methods, including same-origin,
bounded, rate-limited `POST /api/client-error`.

Worker logs and traces are enabled. Set the optional `SENTRY_DSN` with `npx wrangler secret put SENTRY_DSN` to forward
Worker 500s and browser errors. Events carry a fixed error category and known code location when available.

## Misty Step Foundations

`mirari.yaml` pins the shared package, and `.mirari/receipts/foundations/` records the evidence. Run `mirari pkg verify`,
`mirari gallery check`, and `mirari gate` in this checkout. `gallery/manifest.json` binds the screenshots and videos to the
captured revision. After updating the captures, run `mirari gallery render`. Wrangler stages the gallery at `/gallery/`
with same-origin styles and fonts. The deployment canary binds health evidence to a specific environment and Git SHA.


## Seed lists

`seed/lists.json` is curated from supercortex `taste/` only: **Admired companies** (9, from `companies.md`, with Frontier
Labs split into Anthropic, OpenAI and Google DeepMind), **Misty Step naming atlas** (32 unclaimed standouts from
`names.md`, each with its origin vein) and **Aesthetic references** (all 18 from `references/index.json`, with their
captured previews in `public/media/references/`). Each list has three lenses. Superlogical was added by hand to both
Admired companies (10th) and Aesthetic references (19th) on 2026-12-04; see `LATE_ITEMS` below.

```sh
node scripts/seed.mjs extract [path/to/supercortex/taste]   # regenerate seed/lists.json and the previews
node scripts/seed.mjs kits                                  # public/brand-kits/*/kit.json → meta.brand_kit (rerun after extract)
node scripts/seed.mjs build                                 # → seed/seed.sql and migrations/0002…0007 (generated; never edit by hand)
```

### Company brand kits

Each company carries `meta.brand_kit`, captured from its real public site into `public/brand-kits/<slug>/`:
`hero-desktop.webp` and `mid-desktop.webp` (1440×900), `hero-mobile.webp` (390×844), `motion.mp4` (6 s scroll and
hover clip, H.264 yuv420p +faststart, 960 px wide, ≤ 1 MB) and `kit.json` (computed colour swatches with usage roles,
and an h1/h2/body/code typography specimen). `0002_seed.sql` never changes after deploy; the kits land through
`0003_company_brand_kits.sql`, which `json_set`s only `meta.brand_kit` on the nine original company items and never touches votes.

```sh
DISPLAY=:0 node scripts/capture-brand-kits.mjs              # capture companies without a complete kit (resumable)
DISPLAY=:0 node scripts/capture-brand-kits.mjs --only warp  # recapture one slug (comma-separate for several)
node scripts/seed.mjs kits && node scripts/seed.mjs build    # fold the kits into the seed and regenerate 0003
```

Each site is visited once, with a 45 s budget. An anti-bot challenge (CAPTCHA, Turnstile, 403/429/503) is never solved
or bypassed. The capture falls back once to the company's seed URL, or records an honest `capture_note`. A slug's
files are replaced only after its new capture fully succeeds, so a failed run never wipes an earlier kit.

### Brand-kit dossiers

An item with a complete `meta.brand_kit` (all ten companies today, and any imported item that carries one) is judged
on a side-by-side visual dossier instead of a text card:

- **Media switcher:** `Hero` (desktop screenshot), `Motion` (the clip: `<video muted loop playsinline controls
  preload="metadata">`, autoplaying unless reduced motion is on), `Mid-page` and `Mobile`. The expand button, or a
  click on a screenshot, opens a lightbox at full size (`Esc` or a click outside closes it).
- **Colour scheme:** each captured swatch with its role (Background, Surface, Ink, Muted ink, Accent, Border) and hex.
  Hover grows it; click copies the hex.
- **Typography specimen:** Display, Body and Mono rows with the captured family, weight and size, each sample rendered
  in the captured stack. The brand webfonts are not shipped, so a sample falls back to a local face of the same kind.
- **Live site:** the captured site's domain links out in a new tab (`target="_blank" rel="noopener noreferrer"`).

Everything is served from Verdict's own origin. The CSP (`src/app.mjs`, applied to every Worker response) allows
`img-src 'self' data:` and `media-src 'self'`, and nothing else. Clips are served with byte ranges (206), both by the
Workers ASSETS binding and by `src/dev-server.mjs`. The leaderboard shows each item's hero screenshot or preview.

### Visual proof: the anti-bare-text gate

An aesthetic judgment is only honest when the judge can see the thing. A list is **aesthetic** when it or any of its
lenses is named for aesthetics (Companies' `aesthetic` lens, the *Aesthetic references* list), or it sets
`visual: true`. Every active item in an aesthetic list must carry visual proof: a complete `brand_kit` (desktop and
mobile screenshots, a motion clip, at least two `#rrggbb` swatches with roles, display and body faces, and the live
`source_url`), or a same-origin `meta.preview` / `meta.image` under `/media/` or `/brand-kits/`. The gate is enforced:

- **Seed:** `seedVisualProofProblems()` (`src/seed.mjs`) must be empty, and `node scripts/seed.mjs build` refuses to
  write SQL otherwise.
- **Import:** `POST /api/lists/import` into an aesthetic list, or into a new list given an aesthetic lens, is refused
  with 400 when any item is bare text. The error names the offenders, and nothing is written. A JSON import may carry
  a complete `brand_kit` object.
- **Tests:** `src/brand-kit-gate.test.mjs` proves that bare text fails, that every kit field is required, that every
  referenced file exists in the format its name claims, that migrations 0002–0004 match the seed, that the live
  database passes after migrating, and that the CSP admits the media.

*xAI Grok* in *Aesthetic references* had no preview upstream. It was captured from `https://x.ai/` on 2026-12-03,
which now redirects to `spacexsi.com` (one visit, no challenge). It is attached by `0004_reference_previews.sql`, so
the shipped `0002_seed.sql` never changes (`LATE_PREVIEWS` in `src/seed.mjs`).

*Superlogical* (`https://www.superlogical.com/`) joined both Admired companies and Aesthetic references after 0002 and
0003 shipped. Its kit was captured live on 2026-12-04 (`node scripts/capture-brand-kits.mjs --only superlogical`, headed
Chrome, HTTP 200, no fallback); the page fits one desktop viewport, so the motion clip records its rotating headline
rather than a scroll. `LATE_ITEMS` in `src/seed.mjs` keeps such items out of the frozen 0002/0003 renderings and
generates `0007_add_superlogical.sql`: one `INSERT … ON CONFLICT (list_id, id) DO UPDATE` per list carrying the full
meta (brand kit, plus a 960×600 preview derived from the hero for the references list). Re-applying it converges on one
row per list and keeps an existing row's position, `retired` flag and votes.

## v0.5 implementation notes

- The unified Deck Queue combines open Twincasts with the first active lens of each list. **Judge** handles both deck types and keeps rankings behind **Rank**.
- Vote with the five conviction choices or an equal tie. The D1 logs remain append-only. List exports use `verdict.vote/v1` records with an optional conviction field. Elo uses the adaptive K schedule and conviction weighting in **Rank**. The `supercortex.elo/v1` export preserves legacy replay.
- Visual entries show hero stills and motion on the card face. The **Inspect brand kit & notes** drawer exposes the complete dossier. On a phone, the judging controls stay pinned as you scroll.
- Cloudflare Access protects the workspace and API. Agents discover Verdict through `/llms.txt` and use the authenticated HTTP API.
