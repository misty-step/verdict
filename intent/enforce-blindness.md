---
surface: https://verdict.mistystep.io/app
covers: [src/science/blind.mjs, src/app.mjs, src/duels.mjs, src/codename.mjs, src/lineage.mjs, test/blindness-fuzz.test.mjs]
checks:
  - node --test test/blindness-fuzz.test.mjs test/codenames.test.mjs test/science.test.mjs test/candidate-lineage.test.mjs
---
# Withhold provenance while a judgment is blind

## Journey

A judge can name and inspect a candidate without seeing who built it.

## Contracts

- Judge payloads omit ratings, predictions, results and provenance metadata. Blind list cards use “Visual candidate” and a deck-stable two-word codename computed from deck ID and sorted candidate IDs, with a suffix only after exhausting the 4,096 combinations. Keep the same label in Rank and subsequent sessions. Twincasts assign anonymous slots by an unbiased random bit, independent of user input.
- Determine Live Code from the stored candidate kind or a genuinely openable HTTP(S) page. Classify clips, screenshots and prose as Visual Concept. Decode percent-encoded pathname segments before testing extensionless paths and HTML/HTM/XHTML documents. Withholding a URL does not change the stored classification.
- Scan original and normalized text, object keys and nested values. Normalize compatibility characters and invisible format characters, common percent and HTML entity encodings, case and separator variants. Reject built-in vendors, model names including standalone GPT, lineage indicators, identifying non-generic declared builder terms of length ≥2, declared builder hostnames, credentials and local path and filename terms. Artifact URLs permit ordinary path and filename syntax while still applying identity and credential checks. A preview or artifact link does not itself declare its host.
- Apply the check to the complete stored address before proxying or rendering, including deck/entry path segments and query/fragment. Recompute against the current deck declarations on reads. Omit rejected URLs from all Judge representations. Before reveal, recursively withhold unsafe URL-like Rank provenance and remove emptied containers and nested lineage.
- Allow only blind-safe axis, parent label and up to six tradeoff strings, trimmed and capped at 360 characters. Check the full text before truncation, including declared builder terms and the reasoning labels high and xhigh. A parent label is author-supplied comparison prose. Stored parent IDs remain protected. Error output names categories without echoing rejected content.
- Show a still, walkthrough or readable content when a live link is withheld. A revealed Rank address never becomes eligible for a blind riff just because reveal occurred.
