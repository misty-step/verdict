---
id: LIST
title: Lists and items
---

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
