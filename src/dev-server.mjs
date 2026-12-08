#!/usr/bin/env node
// Local Verdict: the Worker's exact request handler on Node's http server, with D1 emulated on node:sqlite and the
// static assets binding served from public/. No Cloudflare account or network needed.
//   node src/dev-server.mjs [--port 8787] [--host 127.0.0.1] [--db .dev-data/verdict.sqlite | :memory:]
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "./app.mjs";
import { D1Database, applyMigrations } from "./d1-sqlite.mjs";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const PUBLIC = join(root, "public");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

/**
 * The ASSETS binding: serve a file from public/, or 404. Like Workers static assets, a single `Range: bytes=a-b`
 * gets a 206 partial response, so <video> can seek and loop the brand-kit motion clips.
 */
export const assetsFromDir = (dir) => ({
  async fetch(input) {
    const url = new URL(typeof input === "string" ? input : input.url);
    const file = resolve(dir, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(dir + sep)) return new Response("Not found", { status: 404 });
    let body;
    try {
      if (!statSync(file).isFile()) throw new Error("not a file");
      body = readFileSync(file);
    } catch {
      return new Response("Not found", { status: 404 });
    }
    const headers = { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Accept-Ranges": "bytes" };
    const range = typeof input === "string" ? null : input.headers.get("Range");
    const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && (m[1] || m[2])) {
      const size = body.length;
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
      return new Response(body.subarray(start, end + 1), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}` } });
    }
    return new Response(body, { headers });
  },
});

export function createEnv({ dbPath = ":memory:", vars = {} } = {}) {
  if (dbPath !== ":memory:") mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  const DB = new D1Database(dbPath);
  applyMigrations(DB, join(root, "migrations"));
  return { DB, ASSETS: assetsFromDir(PUBLIC), ENVIRONMENT: "local", RELEASE: "dev", REQUIRE_ACCESS: "false", ...vars };
}

async function toRequest(req, origin) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length && !["GET", "HEAD"].includes(req.method) ? Buffer.concat(chunks) : undefined;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
  return new Request(new URL(req.url, origin), { method: req.method, headers, body });
}

/** Start a server; resolves to { url, env, close() }. Port 0 picks a free port. */
export function startServer({ port = 8787, host = "127.0.0.1", dbPath = ":memory:", vars = {} } = {}) {
  const env = createEnv({ dbPath, vars });
  const server = createServer(async (req, res) => {
    try {
      const response = await handle(await toRequest(req, `http://${req.headers.host ?? `${host}:${port}`}`), env);
      const headers = {};
      response.headers.forEach((v, k) => { headers[k] = v; });
      res.writeHead(response.status, headers);
      res.end(req.method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch (err) {
      console.error(err);
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("dev server error");
    }
  });
  return new Promise((resolveStart) => {
    server.listen(port, host, () => {
      const addr = server.address();
      resolveStart({ url: `http://${host}:${addr.port}`, env, close: () => new Promise((r) => { server.close(() => { env.DB.close(); r(); }); }) });
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
  const host = opt("host", "127.0.0.1");
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1" && !args.includes("--host")) throw new Error("refusing non-loopback host");
  const { url } = await startServer({
    port: Number(opt("port", process.env.PORT ?? 8787)), host,
    dbPath: opt("db", process.env.VERDICT_DB ?? join(root, ".dev-data", "verdict.sqlite")),
    vars: {
      VERDICT_VERIFIER_PUBKEY: process.env.VERDICT_VERIFIER_PUBKEY,
      EVOKE_VERIFIER_PUBKEY: process.env.EVOKE_VERIFIER_PUBKEY,
      REQUIRE_VERIFIER_SIGNATURES: process.env.REQUIRE_VERIFIER_SIGNATURES,
    },
  });
  console.log(`Verdict (local) on ${url}  ·  judge: local-judge  ·  D1: node:sqlite`);
}
