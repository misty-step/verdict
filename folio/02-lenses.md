---
id: LENS
title: Lenses
---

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
