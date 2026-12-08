---
surface: https://verdict.mistystep.io/app/new
covers: [public/app.js, src/app.mjs, src/decks.mjs, src/import.mjs, src/store.mjs, src/lineage.mjs, src/playability-proof.mjs, src/ed25519-lock.mjs]
checks:
  - node --test src/import.test.mjs src/app.test.mjs src/brand-kit-gate.test.mjs test/initiative-decks.test.mjs test/ed25519-lock.test.mjs
---
# Preview and build a deck

A judge turns an existing list into judgeable entries and can update the source without losing earlier judgments.

## Journey

1. Open New deck and paste or upload plain lines, Markdown, JSON, or JSONL.
2. Preview the entries, narrow to a Markdown section if needed, and select what to add.
3. Add to a new list or sync an existing one, then open Judge from Decks.

## Contracts

- Preview writes nothing. Markdown bullets and tables retain titles, links, descriptions, and usable metadata. Explicit IDs are kept where available and generated slugs are unique within the list.
- A sync matches by explicit ID, URL, then title slug. Matched entries keep their IDs and vote history, and entries missing from the source remain in the list.
- Lenses share entries. Each supplies its own question, and pairing and ranking use active entries that match its filter.
- Aesthetic lists require visual reference media. Initiative decks accept candidates and their screenshots, walkthroughs, and optional lineage through the API.

- POST to `/api/lists/:id/items` to append one candidate or a batch. Reused IDs keep the stored candidate. Any minimum batch size beyond a single candidate is a generator pipeline policy.
- Decks are viewable at any size. A lens becomes judgeable as soon as it has two active candidates, including on decks created with the former visual gate flag.
- Visual live-code candidates, including inferred live pages, require a passing structured `playability_proof` from the [Chrome gate](pick-live-prototypes.md). Every submitted report must record numeric zero for both desktop and mobile overflow. A failed or missing required report rejects the entire batch with HTTP 422, `playability_gate_failed` and per-candidate `details`. The test environment can explicitly waive missing reports for legacy fixtures.
- Ingest rejects a batch atomically when entries repeat a candidate ID, `content_sha256`, candidate address or complete `(model, axis, title)` tuple. These checks also apply when signature enforcement is disabled.

## Signed candidate proofs

- Configure `VERDICT_VERIFIER_PUBKEY` or its fallback `EVOKE_VERIFIER_PUBKEY` in the Worker or local server environment to enforce signed proofs for live code and visual concepts, including video-only candidates. The key accepts `ed25519:<64 hex>`, raw hex, base64-encoded raw bytes or SPKI PEM. Set `REQUIRE_VERIFIER_SIGNATURES=true` to enforce the gate even when a key is missing.
- Sign the root-level `boot_manifest` and `vision_receipt` by prefixing each payload’s UTF-8 canonical JSON with `overmind-boot-manifest/v1\n` or `overmind-vision-receipt/v1\n`, respectively. Sort object keys recursively and preserve array order. Send the signatures in `boot_manifest_sig` and `vision_receipt_sig` as `ed25519:<128 hex>`.
- The boot manifest identifies the harness, model and builder family, and includes SHA-256 digests for `context_digests.owner_taste` and `context_digests.brand_kit`. The harness and model may never be `openrouter-fetch`. Reasoning effort is `high` or `xhigh`. Visual concepts with a `media_render` manifest may explicitly declare `none` or `non_reasoning`.
- The receipt binds to the submitted candidate ID and names a critic family distinct from the builder family. It must report `PASS` or `PASS_WITH_MINOR_FINDINGS`, `live_browser: true`, an empty `hard_auto_rejects` array and zero overflow on both viewports.
- Missing or invalid signed proofs and duplicate arms reject the entire batch with HTTP 422, `unsigned_or_invalid_candidate_proof` and structured `reasons`.

## Import acceptance

- One line becomes a text item. Markdown bullet bold/link text becomes the title, the first link becomes the URL, and text after an em dash or colon becomes the body. A grouped company remains one item. The companies fixture previews seven URL entries and three deselectable lens-definition bullets. Names can be imported one heading at a time.
- Markdown tables use the first column as title and retain other columns in metadata. JSON and JSONL accept explicit IDs, title, body, URL, image, HTML and metadata. A list of URLs produces URL items. Preview returns selectable detected rows and writes no list, lens or item.
- Folder import accepts images (PNG, JPEG, WebP, GIF, AVIF and SVG), HTML, and text (Markdown and TXT), titled by filename. Design Arena folders with a child `index.html` become one HTML entry per subfolder with its scripts, styles and data. Preserve packaged blind labels. Match folder imports by source path after explicit ID and URL and before title slug. These folder inputs are rebuild acceptance beyond the current paste/upload UI.
- An item has a stable ID, one kind, title and metadata. Text accepts an optional body up to 600 characters. URL cards show the domain and optional cached preview and description. Resolve imported remote images and previews during import, deduplicate identical imported files by SHA-256, and use readable text when a URL preview is unavailable. The supported judging envelope is 2–2,000 entries, tuned for 50–200.
- Slugs use lowercase titles and suffix collisions with `-2`, `-3`, etc. An unchanged sync is idempotent. Updates affect every lens. Report missing source entries and keep them. Retire and restore preserve identity and votes, with retirement excluding the item from the default board and future pairs.

### Portable list interchange

For legacy list folders, retain the editable list ID, title and lens definitions in `list.json`, item add/edit/retire/restore events in `items.jsonl`, and the immutable judgment stream in `votes.jsonl`. Store media once by SHA-256 and treat `.cache/` as disposable. Resolve a caller-supplied path directly, otherwise resolve list IDs under `$VERDICT_HOME` with `~/.local/share/verdict/` as the fallback. The hosted workspace uses D1 as the live authority.
