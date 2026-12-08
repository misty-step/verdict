---
surface: https://verdict.mistystep.io
covers: [public/landing.html, public/landing.js, public/landing.css, public/landing-theme.js, public/landing-components.js, public/landing-components.css, public/brand, public/index.md, public/llms.txt, src/access.mjs, src/app.mjs, src/sentry.mjs, worker/index.mjs, wrangler.toml]
checks:
  - node --test src/app.test.mjs test/duels.test.mjs
---
# Explore the public site and enter the private workspace

A visitor can try the public demo. A signed-in judge or agent can use the private workspace and its HTTP API.

## Journey

1. Open the landing page and try the showcase. Read `/llms.txt` or `/index.md` for text discovery.
2. Sign in through Cloudflare Access and open `/app`, or call the authenticated API to import, judge, rank, and export.
3. Read `/healthz` or `/api/health` to identify the running release and database health.

## Contracts

- The showcase leaves real votes untouched. Workspace pages, data and candidate assets require an authorized identity in production. Public UI modules and fonts can load alongside the protected workspace shell.
- Health reports status, service, environment, release, and D1 status without credentials. Worker logs and traces are enabled.

- Serve the public landing, fixed seeded showcase, text discovery, health and static shell modules, fonts, brand and landing imagery without authentication. Protect /app and descendants, legacy workspace routes, private media, brand kits and other workspace APIs. The application enforces method and identity rules independently of Access routing.
- All actions needed by agents use the same authenticated HTTP surface, with /llms.txt for discovery. The local-only CLI has an explicit historical waiver from the pre-migration Mirari foundations package.
