---
surface: https://verdict.mistystep.io/app/new
covers: [src/seed.mjs, src/import.mjs, src/brand-kit-gate.test.mjs, scripts/verify-brand-kits.mjs, public/brand-kits, seed, migrations]
checks:
  - node --test src/brand-kit-gate.test.mjs
---
# Require visual evidence for aesthetic judgments

## Journey

An aesthetic judge sees the work before evaluating its appearance.

## Contracts

- An aesthetic list or lens, including explicit visual mode, accepts each active entry only with a verified same-origin preview under /media/ or /brand-kits/, or a complete kit. A kit includes desktop and mobile images, a motion clip, ≥2 six-digit hex swatches with roles, display and body typography and a source URL. Reject an import atomically with the offending entries named. Seed build and migrated database enforce the same gate.
- Capture desktop hero and mid-page at 1440×900, phone hero at 390×844, and six seconds of motion at width 960, H.264 yuv420p with faststart, ≤1 MB. Capture computed color and typography with usage roles. Apply a 45-second per-site budget, allow one seed URL fallback, record capture limitations, and replace a kit only after complete capture succeeds.
- Keep shipped seed migrations immutable. Add later media and items by additive migrations that preserve votes, position and retirement. Seed companies, naming atlas and aesthetic references with their three lenses, preserving their curated item IDs and visual assets.
- Verify file presence and format, kit shape, import rejection, migrated D1 data and CSP. Judge inspection and Rank expose swatches, copyable hex, type specimens with local fallbacks, complete media and a safe live-site link.
