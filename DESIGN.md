# Verdict — DESIGN

[Product intent](intent/overview.md) describes the user journeys and contracts. Run `npm run check` to verify contrast and touch-target values in [the design tokens](design/tokens.json).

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
2. **One question at a time.** The pair is the focus. Progress and controls sit at the stage edges.
3. **Hands never leave home.** Keep frequent actions one keypress away and put the primary touch controls
   within thumb reach.
4. **Every action answers.** Each press, choice, undo, load and error gets a short, quiet motion that says what
   happened (§4). Nothing moves without a cause.
5. **Blind by construction.** Ratings, ranks and predictions never appear on the judging screen.
   Blind Judge APIs and views omit candidate generation, parent IDs and origin, including nested lineage. An author may supply a blind-safe parent label in Axes & Tradeoffs.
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

Three self-hosted OFL families.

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
  entering and `in` for leaving. Animate `transform` and `opacity` (and colour), never layout. See §4.
- **Layout:** `touchTarget` 48px (the floor is 44px), `stageMax` 1200px, `gutter` 32px, page margins 48px on
  desktop and 12px on a phone. Use the 760px breakpoint for compact layouts.

## 3. The judging screen

- Keep the main A/B stage within the viewport on desktop and phone. Show one active candidate at a time for visual comparisons. Use the same stage and controls for both candidates so neither side looks heavier.
- Keep the A/B switcher visible over visual pairs. Put the conviction controls near the bottom and group less frequent actions in the Judge menu. Use the stage for the content and the surrounding chrome for navigation, actions, and progress.
- Keep both live prototypes mounted edge to edge. Flip visibility instantly and offer a split view for simultaneous inspection. Keep Axes & Tradeoffs in a closed drawer until requested.
- Fit screenshots whole on the stage. Use the primary still first and place Video beside the available stills in the media switcher. Use a compact frosted Pause and Play control and tabular speed buttons for the active walkthrough, in a separate row above the floating vote controls. See [the Judge contracts](intent/judge-a-pair.md) for view switching and fallback.
- Give text and URL entries readable titles and descriptions. If a link has a preview, allow the judge to inspect it, and keep the link available when the preview is missing.
- Give shortcut actions a visible equivalent and list the keys in the `?` sheet. Suspend voting shortcuts while a text field or inspection dialog has focus.

## 4. Motion

Use short transitions to acknowledge choices and show the next pair. Keep the current pair accessible if a vote fails. Announce the error and keep the controls available for a retry. With reduced motion, use opacity or immediate changes. Avoid confetti, bounce, parallax, and sound.

## 5. Other screens

- **Decks.** Keep list rankings and Twincasts in the same workspace. Use titles, entry counts, and preview media to help the judge choose a deck.
- **New deck.** Offer paste or a file and preview detected entries before writing. Give each row a checkbox, include a section picker for Markdown, and label the action with the selected entry count.
- **Rank.** Use tabular Elo values, compact rating intervals, and a dossier for the selected entry. Show progression and counts in muted text.
- **Analyze.** Show vote flows and taste feedback, with a generation breakdown on decks where lineage is visible.
- **Lineage.** Use small hairline pills for generation and origin, with a muted parent label and room for tags to wrap on phones.

## 6. Words

Verdict speaks plainly and briefly, like a good tool label.

- Use sentence case everywhere. The question is the lens's own words. Buttons are verbs: *Add 39 items*,
  *Undo*, *Tie*.
- Confirmations state facts: *Stripe over Linear*, *Note saved*, *Judgment undone*.
- Errors say what happened and what is already handled: *Couldn't save that judgment. It's back on screen; try
  again.*
- Never use exclamation marks, praise (*Great pick*, *Nice*), streak or level language, *unlock*, *supercharge*,
  *seamless*, emoji, or internal jargon.

## 7. Accessibility

- Label the comparison stage with its question and name each media and vote control for assistive technology.
- A polite live region announces *New pair: Stripe or Linear* and *Chose Stripe over Linear. Press U to undo.*
- The focus ring is a 2px `focus` outline at a 2px offset, easing in, and always visible on keyboard focus.
- The chosen state never relies on colour alone: it combines border weight, lift and the announcement.
- Text scales to 200% without loss of content or horizontal scroll. Layout reflows at 320px.
- `prefers-reduced-motion: reduce` swaps stage movement for a fade or an instant update.
