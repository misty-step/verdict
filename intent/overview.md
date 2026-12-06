# Verdict

Verdict's [product specification](../PRODUCT.md) and [design contract](../DESIGN.md) are maintained by the Active Folio. Mirari tracks the shared Misty Step Foundations pinned in `mirari.yaml`.

## Judge media

- Full-height and embedded Judge views open on the candidate's primary still screenshot, preferring a desktop still when available. The walkthrough stays beside the stills in the view switcher. A video-only candidate opens on its walkthrough.
- Flipping between candidates carries an explicitly selected view when the other candidate has it. Otherwise Judge opens the other candidate's primary still, or its walkthrough if it has no stills.
- The active walkthrough has quiet Pause and Play controls and three playback speeds (0.5×, 0.75×, and 1×). The selected speed persists across A/B flips and candidate switches during the judging session. Stills have no playback controls.
