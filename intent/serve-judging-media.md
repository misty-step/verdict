---
surface: https://verdict.mistystep.io/app
covers: [src/media.mjs, src/app.mjs, src/judging-content.mjs, src/dev-server.mjs, public/app-kit.js, worker/index.mjs, wrangler.toml]
checks:
  - node --test test/media.test.mjs test/judge-media.test.mjs
---
# Serve candidate media through bounded trust boundaries

## Journey

A judge sees the available visual evidence without granting access to the private workspace or leaking upstream credentials.

## Contracts

- Support desktop, desktop_dark, mobile, video, up to 12 images and preview_url. Local media lives under /media/ or /brand-kits/. HTTPS visuals may appear in the private shell. Legacy duel media also comes from links, body and old kit fields. Remove unsafe URLs and render readable alternatives. Link out with a new tab, no opener or referrer.
- Keep the base CSP self-only for scripts, styles, fonts and media, and allow data images. Disable plugins, base URIs and framing of Verdict. Workspace HTML alone adds HTTPS image and media sources and HTTPS or loopback HTTP frame sources. Use external shell scripts/styles and CSSOM presentation. Imported self-contained HTML renders in a separate script-enabled opaque-origin frame with a policy that denies network and storage. Live candidate frames follow the [live picker](pick-live-prototypes.md).
- Authenticated GET /api/media accepts only HTTPS artifacts.mistystep.io/a/… and evoke.mistystep.io/v1/blobs/… inputs. Reject malformed, credential-bearing and traversal addresses. Prefer the artifact R2 binding, with explicit version paths or latest manifests, and stream approved image/video MIME types. Reject mismatched stored MIME. Forward a single byte range, return 206 with correct range and length or 416 with total length. Static clips also support range playback.
- Without R2, proxy artifact requests with configured Access service credentials. Use the Evoke binding or HTTPS with the configured Evoke token. Follow up to five redirects within the original HTTPS origin only. Accept image/video success responses, preserve length and range headers, and cache privately for 300 seconds. Nonmedia or unavailable network responses return 502. Never return upstream credentials or cookies.
- The active captured comparison starts on the primary still, desktop preferred, and falls back to video-only or prose as needed. Retain the requested view across flips when the other entry offers it, restore it when switching back, and pause hidden clips. Video views expose native controls and session-local 0.5×, 0.75×, and 1× speeds. Open video in new tab uses the same media URL as the player, including the authenticated proxy when applicable.
- Before seeding a visual live-code candidate, use the [Chrome gate](pick-live-prototypes.md) to check that images load on desktop and mobile. Enable `--require-self-hosted-images` to enforce same-origin HTTP(S) images and catch fragile hotlinks.
