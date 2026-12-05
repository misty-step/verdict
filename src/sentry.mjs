const CLIENT_SOURCES = new Set([
  "app.js", "app-kit.js", "app-rank.js", "app-analyze.js", "duels.js",
  "landing.js", "landing-theme.js", "landing-components.js",
]);
const WORKER_TYPES = new Set(["TypeError", "RangeError", "ReferenceError", "SyntaxError"]);
const CLIENT_KINDS = new Set(["error", "unhandledrejection"]);
const REPORT_LIMIT = 256;
const tag = (value) => /^[\w.-]{1,80}$/.test(value ?? "") ? value : undefined;

// Build events from fixed fields and known source locations. Messages, exception values, request data, raw URLs,
// stack text and headers can contain secrets or private data, so they never enter the event or the Worker log.
function send(env, ctx, { runtime, type, filename, line, column }) {
  if (!env.SENTRY_DSN || !ctx?.waitUntil) return;
  ctx.waitUntil((async () => {
    const dsn = new URL(env.SENTRY_DSN);
    const [, prefix, project] = /^(.*)\/(\d+)\/?$/.exec(dsn.pathname) ?? [];
    if (dsn.protocol !== "https:" || !/^[a-zA-Z0-9]+$/.test(dsn.username) || !project) throw new Error();
    const endpoint = new URL(`${prefix}/api/${project}/envelope/`, dsn.origin);
    const event_id = crypto.randomUUID().replaceAll("-", "");
    const value = `Unhandled ${runtime} error`;
    const exception = { type, value };
    if (filename) exception.stacktrace = { frames: [{ filename, lineno: line, colno: column, in_app: true }] };
    const event = {
      event_id, platform: "javascript", level: "error", timestamp: Date.now() / 1000,
      environment: tag(env.ENVIRONMENT), release: tag(env.RELEASE),
      tags: { runtime },
      exception: { values: [exception] },
      fingerprint: [runtime, type, filename ?? "unknown", String(line ?? 0)],
    };
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.username}`,
      },
      body: [JSON.stringify({ event_id }), JSON.stringify({ type: "event" }), JSON.stringify(event)].join("\n"),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    const ok = response.ok;
    await response.body?.cancel();
    if (!ok) throw new Error();
  })().catch(() => console.warn("verdict: could not deliver Sentry event")));
}

export function reportWorkerError(error, env, ctx) {
  const type = WORKER_TYPES.has(error?.name) ? error.name : "WorkerError";
  const frame = /(?:^|[\s(/])(app\.mjs|decks\.mjs|duels\.mjs|store\.mjs|index\.(?:mjs|js)):(\d+):(\d+)\)?$/m
    .exec(typeof error?.stack === "string" ? error.stack.split("\n").slice(1).join("\n") : "");
  const at = frame ? { filename: frame[1], line: Number(frame[2]), column: Number(frame[3]) } : {};
  console.error("verdict: unhandled Worker error", { type, ...at });
  send(env, ctx, { runtime: "worker", type, ...at });
}

const reply = (status) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

async function readReport(request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const buffer = new Uint8Array(REPORT_LIMIT);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)));
      if (size + value.length > REPORT_LIMIT) {
        await reader.cancel();
        return null;
      }
      buffer.set(value, size);
      size += value.length;
    }
  } catch { return null; }
}

export async function clientError(request, env, ctx) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") return reply(415);
  if (env.CLIENT_ERROR_LIMITER) {
    const { success } = await env.CLIENT_ERROR_LIMITER.limit({ key: "verdict-browser-error" });
    if (!success) return reply(429);
  } else if (env.SENTRY_DSN) return reply(503);

  const report = await readReport(request);
  if (!report || !CLIENT_KINDS.has(report.kind)) return reply(400);
  const { kind, filename, line, column } = report;
  const validNumber = (n) => Number.isInteger(n) && n >= 1 && n <= 100_000;
  const hasLocation = Object.keys(report).length > 1;
  if (hasLocation && (Object.keys(report).length !== 4 || !CLIENT_SOURCES.has(filename) || !validNumber(line) || !validNumber(column))) {
    return reply(400);
  }
  send(env, ctx, { runtime: "browser", type: kind, filename, line, column });
  return reply(204);
}
