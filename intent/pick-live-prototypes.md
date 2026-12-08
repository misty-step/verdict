---
surface: https://verdict.mistystep.io/app
covers: [public/app.js, public/app.css, public/app-kit.js, src/app.mjs, src/judging-content.mjs, src/duels.mjs, src/preseed-gate.mjs, bin/verdict-preseed-gate.mjs, DESIGN.md]
checks:
  - node --test test/live-picker.test.mjs src/preseed-gate.test.mjs
---
# Flip between two interactive prototypes instantly

## Journey

A judge can try both prototypes, return to where they left off, and pick a direction without waiting for a reload.

## Contracts

- When both entries have a safe, embeddable live address, mount two full-size iframes once per pair. Start on A. Flip visibility in place and preserve frame identity, scroll, and interactive state. The inactive layer is inert and hidden. Cross-origin frames use sandbox permissions for scripts and forms only and no referrer. Allow HTTPS plus loopback HTTP for local fixtures. Without two eligible addresses, render captured media or prose for both.
- Click or tap A/B, use Left/Right, A/B or 1/2, or toggle with Space or a stage-focused forward Tab. Preserve ordinary Tab navigation on controls and Shift+Tab navigation. Keys 3–5 never cast a vote in live mode. Use the visible conviction controls or assigned equal-tie shortcut. Keep Split or Full size visible and support F. Split exposes both interactive frames simultaneously. Flips and Split do not write votes.
- Keep the full-size stage edge to edge, with compact floating identity, vote and navigation chrome, no horizontal overflow on desktop or phone. Show safe Open Live for the current candidate. Axes & Tradeoffs stays closed until requested and appears only if at least one candidate has displayable details.


## Pre-seed playability

Run `bin/verdict-preseed-gate.mjs --require-self-hosted-images <preview-url-or-directory>` in an environment with headed Chrome or Chromium. Set `CHROME_BIN` if the executable is installed outside the standard paths. The gate opens an isolated session at 1440×900 and 390×844. Each view needs at least 40 visible text characters, zero broken images and browser errors, and an observable DOM, form or canvas change from at least one of up to five safe control clicks. Desktop horizontal overflow fails the gate. The report records mobile overflow.

Attach the emitted `playability_proof` object to the candidate before seeding. A failing check exits nonzero and includes diagnostics. When enabled, the self-hosted media check rejects external HTTP(S) images, including cross-origin image redirects. Local directories are served on loopback so relative assets and JavaScript modules use a normal HTTP origin.
