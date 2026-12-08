---
surface: https://verdict.mistystep.io/app
covers: [public/app.js, public/app-rank.js, public/app-kit.js, src/app.mjs, src/duels.mjs]
checks:
  - node --test test/live-picker.test.mjs
---
# Carry live survivors into the next generation

## Journey

After voting, the judge can copy a Markdown handoff for another design iteration.

## Contracts

- List Rank offers a per-entry action for a live survivor based on the requesting judge’s latest qualifying unretracted vote for that entry. A win includes the winner and an equal tie includes both entries independently. Both Weak gives no survivors. Use the safe live URL and the taste note, then the legacy note, then empty text. Withhold the control if the entry has no blind-safe live URL.
- Twincast Rank uses the judge’s own result. A win supplies that slot and an equal tie supplies both. Require safe live URLs for all survivors. Withhold the action before voting and for Both Weak.
- Copy Markdown headed `# Next Generation (Riff)`, with Survivors as codename and live URL, Judge’s note or “No note recorded.”, and Genetic crossover / mutation instructions. For multiple survivors request a crossover of their strongest traits and one focused mutation. For one survivor request two mutations that preserve its strengths and change different axes. Each new entry supplies a live URL, parent codenames, changed axis and tradeoffs. The template supplies no builder attribution.
- Copy to the clipboard only on request. Report “Riff brief copied” or “Couldn’t copy. Try again” and announce the result accessibly.
