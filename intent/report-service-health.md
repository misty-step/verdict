---
surface: https://verdict.mistystep.io/healthz
covers: [src/access.mjs, src/sentry.mjs, src/app.mjs, worker/index.mjs, wrangler.toml]
checks:
  - node --test src/app.test.mjs
---
# Expose health and bounded error reporting

## Journey

An operator can identify the deployed revision and investigate an error without collecting judging content.

## Contracts

- Health is public on /healthz and /api/health. Return status, service=verdict, environment, release and D1 status. Status is ok with HTTP 200 when D1 responds and degraded with 503 when it fails.
- Cloudflare Workers serves assets and D1 data, applying all migrations in order. The local Node harness runs the same handler with SQLite-backed D1 and a local judge. In production validate the signed Access assertion with configured team and audience. Reject protected workspace requests without valid configuration and identity. Support assigned Access service identities for automation.
- Enable worker logs and traces. Accept only bounded, validated, same-origin and rate-limited browser error categories and known file locations at POST /api/client-error. Optionally forward fixed Worker/browser event categories and locations to Sentry. Exclude raw request bodies, notes, session material and arbitrary error strings from reporting.

- Access JWT verification accepts comma-separated `ACCESS_AUD` audiences so Verdict works natively behind Overmind service bindings.
