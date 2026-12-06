# Verdict — DESIGN

> Active Folio, part 2 of 2: how Verdict looks, moves and feels. `PRODUCT.md` (compiled from `folio/`) says what it
> promises. Every value named here lives in [`design/tokens.json`](design/tokens.json); `node scripts/folio.mjs check`
> enforces its contrast and touch-target contract. Section references such as `[JUDGE-2]` point into `PRODUCT.md`.

---

## 0. Stance

Verdict should feel like a good instrument: you reach for it, it does one thing well, and you stop noticing it.
The two items are the interface, and everything else recedes. The standard is Stripe's product craft, Dieter Rams'
*as little design as possible*, and the Misty Step Calm Editorial register: warm paper, ink, hairlines, one cobalt
accent, generous space, and nothing that performs for its own sake.

There is no gamification. Verdict never celebrates, keeps score, or tells the judge how they are doing. The quiet is
deliberate: a calm judge gives better answers.

## 1. Principles

1. **Content is the hero.** Item titles are set in a large serif. Chrome uses small sans and hairlines, and it never
   competes with the pair.
2. **One question at a time.** The judging screen holds the lens question, two items and nothing else that asks
   for attention. Progress and key hints sit below, in muted ink.
3. **Hands never leave home.** On a keyboard, every action is one key. On a phone, every action is in the thumb's
   reach at the bottom of the screen, or is the card itself.
4. **Every action answers.** Each press, choice, undo, load and error gets a short, quiet motion that says what
   happened (§5). Nothing moves without a cause.
5. **Blind by construction.** Ratings, ranks and predictions never appear on the judging screen `[JUDGE-6]`.
   Blind Judge APIs and views also omit candidate generation, parent and origin, including nested lineage.
6. **Honest at every size.** The layout holds from 320px to a wide desktop with zero horizontal overflow. No touch
   target is under 44px, primary targets are 48px, and every text pair meets WCAG AA in both themes.

## 2. Tokens

`design/tokens.json` is the single source for every value below. Components reference tokens, never raw values.

### 2.1 Colour

Verdict follows the system theme. Both themes are complete; neither is an afterthought.

| Token | Light | Dark | Used for |
| :--- | :--- | :--- | :--- |
| `canvas` | `#F6F5F2` warm paper | `#101114` charcoal | Page background |
| `surface` | `#FFFFFF` | `#18191D` | Cards, sheets, the table body |
| `ink` / `muted` | `#171717` / `#62605A` | `#ECEAE4` / `#A09D95` | Text / secondary text, key hints, progress |
| `hairline` | `#E2DFD8` | `#2B2C31` | 1px card edges and rules (decorative, never the only cue) |
| `accent` | `#1E3A8A` cobalt | `#9DB1EE` | The chosen card, primary buttons, focus, links. The only accent |
| `accentWash` | `#E9EDF7` | `#1C2335` | The chosen card's fill during the acknowledgement |
| `note` | `#8A5210` ochre | `#D8A25A` | Staged and saved notes, nothing else |
| `danger` | `#A3261B` | `#F08A7E` | Failed saves and import errors, nothing else |

**Contract (enforced):** `ink`, `muted`, `accent`, `note` and `danger` reach 4.5:1 on both `canvas` and `surface`,
and `onAccent` reaches 4.5:1 on `accent`, in both themes. `focus` reaches 3:1 on both backgrounds.

### 2.2 Type

Three self-hosted OFL families. No third-party font requests [EDGE-2], and no Inter.

| Role | Family | Size (desktop / phone) | Notes |
| :--- | :--- | :--- | :--- |
| `itemTitle` | Instrument Serif | 40 / 28px, line-height 1.1 | The hero. Wraps to three lines, then ellipsis |
| `pageTitle` | Instrument Serif | 32 / 26px | Leaderboard, lists, import |
| `question`, `label`, `body`, `itemBody` | IBM Plex Sans | 15 · 14 · 16 · 17/16px | 500 weight for the question and labels |
| `number`, `itemSource`, `key` | IBM Plex Mono | 14 · 13 · 12px | Tabular figures for ratings and counts; domains; key caps |

Text measure is at most `measure` (720px) wherever prose runs. No tracked uppercase eyebrows, and no gradient or
outlined text.

### 2.3 Space, shape, motion, layout

- **Space:** a 4px base (`4 8 12 16 24 32 48 64 96`). Cards pad 32px on desktop and 20px on a phone.
- **Shape:** `card` 8px and `control` 6px radii. The rating band uses a 6px dot and revealed lineage uses small pills. No
  shadows: elevation comes from `surface` against `canvas`, plus a hairline.
- **Motion:** `fast` 120ms, `base` 200ms, `slow` 280ms. Use `out` easing (`cubic-bezier(0.2, 0, 0, 1)`) for
  entering and `in` for leaving. Animate `transform` and `opacity` (and colour), never layout. See §5.
- **Layout:** `touchTarget` 48px (the floor is 44px), `stageMax` 1200px, `gutter` 32px, page margins 48px on
  desktop and 12px on a phone. The `breakpoint` is 760px: below it, the pair stacks vertically.

## 3. The judging screen

### 3.1 Desktop (reference 1440 × 900)

```text
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│  Verdict  /  Admired companies                         Aesthetic craft ▾        Leaderboard │  64px bar, hairline below
│                                                                                            │
│                          Whose craft would you rather study?                               │  question, 15px, centred
│                                                                                            │
│   ┌──────────────────────────────────────────┐    ┌──────────────────────────────────────┐ │
│   │ [preview image, 16:9, if any]            │    │                                      │ │
│   │                                          │    │                                      │ │
│   │ Stripe                                   │    │ Linear                               │ │  itemTitle, serif 40px
│   │ stripe.com                               │    │ linear.app                           │ │  itemSource, mono 13px
│   │ Editorial product craft: every surface   │    │ Disciplined dark luminance steps and │ │  itemBody, 17px
│   │ demonstrates the product…                │    │ razor-thin hairlines…                │ │
│   │                                       ⤢  │    │                                   ⤢  │ │  inspect, 44px
│   └──────────────────────────────────────────┘    └──────────────────────────────────────┘ │  2 × 584px, 32px gutter
│                                                                                            │
│        ←  left     ↓  tie     →  right     u  undo     n  note     space  inspect     ?     │  key legend, muted
│                      6.2 judgments per item · about 8 minutes to a settled order           │  progress, muted
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

- The stage is centred and at most 1200px wide. Image and HTML cards fill the height between the question and the
  legend (minimum 360px). Text and URL cards stop at 520px, and the pair centres vertically, so a short card never
  reads as an empty box. Everything fits in 900px without scrolling.
- The cards are equal width and equal height, whatever their content. Neither side looks heavier.
- The progress line counts judgments per item as `PRODUCT.md` *Rankings* defines it, never points.
- After a judgment, the legend line briefly reads *Stripe over Linear · u to undo* in `muted`, then returns to the
  keys. This confirms what was chosen without showing any rating.
- A staged note appears under the question in `note` colour: *Note: the type does the work*.

### 3.2 Phone (reference 390 × 844)

```text
┌──────────────────────────────────────┐
│ Admired companies   Aesthetic craft ▾│  56px bar; the lens title opens the lens sheet
│ Whose craft would you rather study?  │  question
│ ┌──────────────────────────────────┐ │
│ │ Stripe                         ⤢ │ │  card = one big button (366px wide)
│ │ stripe.com                       │ │
│ │ Editorial product craft…         │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ Linear                         ⤢ │ │
│ │ linear.app                       │ │
│ │ Disciplined dark luminance…      │ │
│ └──────────────────────────────────┘ │
│ ┌──────────┐┌──────────┐┌──────────┐ │
│ │   Undo   ││   Tie    ││   Note   │ │  thumb bar, 3 × 48px, safe-area aware
│ └──────────┘└──────────┘└──────────┘ │
└──────────────────────────────────────┘
```

- The two cards stack (top = `left` in the log) and split the remaining height equally. Tapping anywhere on a card
  chooses it; the expand icon is its own 44px target and never chooses.
- The thumb bar is fixed at the bottom, above the safe-area inset. Tie sits in the middle, where the thumb rests.
- Cards are 366px wide at 390px, with 12px margins. No content is clipped sideways, and long titles wrap.
- Progress lives on the leaderboard on a phone, to keep the judging screen to three things.

### 3.3 Item cards by kind

| Kind | Card | Inspect |
| :--- | :--- | :--- |
| **text** | Title in serif, then the body (up to 8 lines on desktop, 4 on a phone), top-left aligned with generous padding | The full body at reading measure |
| **url** | Cached preview image (16:9, cropped to fill), title, domain in mono, description. With no preview: title, domain and description only, no error mark | The full description and the full URL. `o` opens the URL in a new tab |
| **image** | The image fitted whole (`contain`) on `surface`, never cropped; the file name in `muted` below | The image at native resolution, scrollable when larger than the screen |
| **html** | A live, non-interactive render at a 1280 × 800 virtual viewport, scaled to fit the card. Pointer input on the card chooses | Rendered at its own width and interactive, so the judge can scroll and hover |

HTML renders in an isolated frame with scripts on and no access to Verdict, storage or the network [LIST-5]. A
frame that fails to render shows its title and file name on `surface`.

In both the full-height (`100dvh`) A/B Judge and embedded Judge, a candidate opens on its primary still screenshot,
with a desktop still preferred when available. The existing view switcher keeps the walkthrough alongside the stills.
A video-only candidate opens on its walkthrough. Flipping A/B keeps the judge's explicitly selected view when the other
candidate offers it and otherwise uses that candidate's default media.

The active walkthrough uses a compact frosted control pill with a hairline border, a Pause and Play toggle, and tabular
0.5×, 0.75×, and 1× speed buttons. The speed selection follows the judge across A/B flips and candidate switches for the
session. Tapping the video also toggles playback. The controls occupy their own row above the floating vote pill, with
44px touch targets. Still views omit playback controls.

### 3.4 Inspect

`Space` (or the expand icon) opens both items over a `scrim` at full stage size, side by side on desktop. A phone shows
one item at a time, with a two-button *Top · Bottom* switch at the bottom. `←`, `→` and `↓` still judge from inspect,
and doing so closes it. `Esc` closes without judging.

## 4. Keyboard and touch

The full map is in `PRODUCT.md` `[JUDGE-1]`. Design rules for it:

- Every shortcut has a visible equivalent. `?` opens a small sheet listing the keys, which `Esc` closes.
- Key caps render in `key` mono on a hairline outline, never as filled pills.
- Shortcuts are suspended while a text field has focus. In the note field, `Enter` stages the note and `Esc` discards
  it.
- On touch devices, a card's press state is visible within 100ms, and the choice fires on release. Dragging off the
  card cancels, so scrolling never casts a vote.

## 5. Motion

Motion explains what just happened, quickly, and never makes the judge wait [JUDGE-2].

| Moment | Motion | Reduced motion |
| :--- | :--- | :--- |
| Press (key down or touch start) | The card scales to 0.98 in `fast` | Outline only |
| Choose | The chosen card gets a 2px `accent` border, `accentWash` fill and a 2px lift in `fast`; the other card dims to 40%. The next pair's arrival overlaps this acknowledgement | Border and fill, no lift |
| Next pair | It begins arriving 80ms after the judgment, fading in while sliding 12px up over `base`, so it is whole by 280ms [JUDGE-2]. Keys open at half opacity and earlier presses are dropped [JUDGE-3] | 120ms crossfade |
| Tie | Both cards take the `accent` border at once, overlapping the next pair's arrival as above | Same, no movement |
| Undo | The previous pair returns sliding 12px down, the reverse of arrival, and its note is restored | 120ms crossfade |
| Note staged | The note line fades in under the question in `fast` | Instant |
| Save failed | The pair returns, and a `danger` line eases in above it with a single 4px horizontal nudge over `base` | Instant tint and message |
| Lens switch | The question crossfades, and the pair slides 12px sideways in the direction of the lens order | Crossfade |
| Lists and leaderboards loading | Skeleton rows in the real layout, with a slow low-contrast shimmer (1.6s) | Static skeleton, `aria-busy` |
| Rows inserted or removed | Height and opacity ease over `base`; nothing jumps | Instant |

No confetti, bounce, parallax, looping animation, or sound, anywhere.

## 6. Other screens

All other screens share the 64px bar, the `canvas` page and a left-aligned column at most 860px wide (tables may use
the full 1200px stage). Every table has at most four columns, generous row height (56px), and no zebra stripes.

- **Lists.** Each list's title in serif, with its item count and lenses in `muted` below. A single *New list*
  button sits at top right. One click opens judging in that list's last lens.
- **Import.** One sheet with three entry points: paste, drop a file or folder, or choose a file. A preview of the
  detected items follows, one 48px row each with a checkbox, plus a section picker for Markdown sources. The
  primary button states exactly what will happen: *Add 39 items*. Nothing is written before that press.
- **Leaderboard.** Its columns are *Rank · Item · Rating · Judgments*. The rating cell shows the number in `number`
  mono beside its uncertainty band: a hairline interval with a 6px dot, every row on one shared axis, so overlap
  can be read down the column. A quiet model menu (`Bradley-Terry` by default) and the lens switcher sit in the
  bar. A phone keeps *Rank · Item · Rating*, with the band under the number.
- **Candidate lineage.** The additive fields are `generation` (positive integer, default 1), `parent_id` (optional
  prior candidate ID) and `origin` (optional survivor, mutation or wildcard). After provenance is revealed, Rank
  and Analyze use small hairline pills for *Gen 2* and *Survivor*, *Mutation* or *Wildcard*, with a muted *from
  overmind-c01* parent label when present. Use ink and cobalt and allow the tags to wrap on phones. Show these
  details only on decks with later generations or an explicit origin. Analyze shows a *Generation breakdown*
  with average Elo and win rate by generation and origin when the revealed candidates span multiple groups.
- **Lens comparison.** Its columns are *Item* plus one rank column per lens, at most three at once, with a lens
  picker when there are more. It sorts by any lens or by divergence. The largest gap between an item's ranks is
  marked with a thin `accent` rule, never a colour-coded cell.
- **Item detail.** The item as its card, its rank and rating in every lens, then its judgments as a plain list
  (*Over Linear · craft · 3 Dec*), with notes in `note` colour and retracted judgments struck through.

### Empty and edge states

| State | What the judge sees |
| :--- | :--- |
| A list with fewer than two active items | *Add at least two items to start judging.* and an **Import** button |
| A lens whose `filter` matches fewer than two items | *This lens matches 1 item. Change its filter or add items.* |
| The lens has reached the settled-order mark (12 judgments per item) | Judging continues, and the progress line reads *Settled. More judgments sharpen the edges.* |

## 7. Words

Verdict speaks plainly and briefly, like a good tool label.

- Use sentence case everywhere. The question is the lens's own words. Buttons are verbs: *Add 39 items*,
  *Undo*, *Tie*.
- Confirmations state facts: *Stripe over Linear*, *Note saved*, *Judgment undone*.
- Errors say what happened and what is already handled: *Couldn't save that judgment. It's back on screen; try
  again.*
- Never use exclamation marks, praise (*Great pick*, *Nice*), streak or level language, *unlock*, *supercharge*,
  *seamless*, emoji, or internal jargon.

## 8. Accessibility

- Each card is a `<button>` named *Choose Stripe*, with the body as its description. The pair is a group labelled by
  the question.
- A polite live region announces *New pair: Stripe or Linear* and *Chose Stripe over Linear. Press U to undo.*
- The focus ring is a 2px `focus` outline at a 2px offset, easing in, and always visible on keyboard focus.
- The chosen state never relies on colour alone: it combines border weight, lift and the announcement.
- Text scales to 200% without loss of content or horizontal scroll. Layout reflows at 320px.
- `prefers-reduced-motion: reduce` swaps every motion for its §5 fallback.

## 9. Acceptance

- [DSN-1] At 1440 × 900, the judging screen shows the bar, the question, both cards, the key legend and the progress line
  without scrolling. At 390 × 844, it shows the bar, the question, both cards and the thumb bar without scrolling.
- [DSN-2] Every screen has 0px horizontal overflow at every width from 320px to 1920px.
- [DSN-3] Every interactive target is at least 44 × 44px at phone widths. Primary targets (cards, the thumb bar,
  import rows) are 48px or more.
- [DSN-4] `node scripts/folio.mjs check` passes: text contrast is at least 4.5:1 and focus at least 3:1 in both themes, and
  `touchTarget` is at least 44px.
- [DSN-5] Light and dark follow the system setting, and every screen is complete in both.
- [DSN-6] With `prefers-reduced-motion: reduce`, no transform animation runs, and every §5 moment uses its fallback.
- [DSN-7] The app loads only Instrument Serif, IBM Plex Sans and IBM Plex Mono, all self-hosted.
- [DSN-8] Image items are never cropped. HTML items render live and isolated. A failed URL preview falls back to the
  text form, with no error mark.
- [DSN-9] No screen breaks §7: no exclamation marks, praise, streaks, levels or emoji.
- [DSN-10] A judging session done with the keyboard alone and a screen reader announces every new pair and every
  judgment, and undo restores the previous pair.
