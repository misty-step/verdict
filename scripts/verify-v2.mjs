#!/usr/bin/env node
// Headed Chrome acceptance pass for the landing and the Verdict cockpit. Requires a local server with demo votes.
// DISPLAY=:0 PW_CORE=/tmp/pw/node_modules/playwright-core/index.mjs node scripts/verify-v2.mjs http://127.0.0.1:8787 --out "$EVOKE_OUT"
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { startServer } from "../src/dev-server.mjs";

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const base = (argv.find((a) => /^https?:/.test(a)) ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const OUT = resolve(opt("out", "artifacts/v2"));
const RAW = join(OUT, ".raw-video");
mkdirSync(OUT, { recursive: true });
rmSync(RAW, { recursive: true, force: true });
mkdirSync(RAW, { recursive: true });
const { chromium } = await import(process.env.PW_CORE ?? "playwright-core");

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };
const problems = [];
const runJudge = `walkthrough-${Date.now()}@demo.local`;
const buttons = ["Clear Left", "Edge Left", "Both Weak", "Edge Right", "Clear Right"];

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? "/usr/bin/google-chrome",
  headless: argv.includes("--headless"),
  args: ["--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required"],
});

async function context({ viewport = DESKTOP, theme = null, video = false, mobile = false, reduced = false, authenticated = false, judge = runJudge } = {}) {
  const ctx = await browser.newContext({
    viewport, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, colorScheme: theme ?? "light",
    reducedMotion: reduced ? "reduce" : "no-preference",
    extraHTTPHeaders: authenticated ? {} : { "Cf-Access-Authenticated-User-Email": judge },
    ...(video ? { recordVideo: { dir: RAW, size: viewport } } : {}),
  });
  await ctx.addInitScript((t) => {
    try { if (t) localStorage.setItem("verdict.theme", t); else localStorage.removeItem("verdict.theme"); } catch { /* about:blank */ }
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  }, theme);
  return ctx;
}

function watch(page, label, origin = new URL(base).origin) {
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) problems.push(`${label}: console ${m.type()}: ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`${label}: page error: ${e.message}`));
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    // A <video> abandoning its range request when the next view replaces it is not an error.
    if (/ERR_ABORTED/.test(why) && ["media", "image"].includes(r.resourceType())) return;
    problems.push(`${label}: request failed: ${r.url()} ${why}`);
  });
  page.on("response", (r) => { if (r.status() >= 400) problems.push(`${label}: HTTP ${r.status()} ${r.url()}`); });
  page.on("request", (r) => { if (new URL(r.url()).origin !== origin && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) problems.push(`${label}: off-origin request ${r.url()}`); });
}

async function settle(page, ms = 600) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(ms);
}

async function cspCheck(page, label) {
  const csp = await page.evaluate(() => window.__csp ?? []);
  for (const v of csp) problems.push(`${label}: CSP violation ${v}`);
}

async function overflow(page, label) {
  const px = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
  if (px > 0) problems.push(`${label}: ${px}px horizontal overflow`);
  return px;
}

/** Every visible screenshot in the judge stage is decoded, and the Motion clips are really playing. */
async function assertDecodedEntries(page, label, reduced) {
  await page.waitForSelector("#stage .card", { state: "visible" });
  await page.waitForFunction(() => [...document.querySelectorAll("#stage .card .media-img")].every((img) => img.complete && img.naturalWidth > 0), null, { timeout: 15000 });
  const decoded = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll("#stage .card .media-img")];
    await Promise.all(imgs.map((img) => img.decode()));
    return imgs.map((img) => `${img.naturalWidth}×${img.naturalHeight}`);
  });
  if (!reduced) await page.waitForFunction(() => {
    const vids = [...document.querySelectorAll("#stage .pip-video")];
    return vids.length === 2 && vids.every((v) => v.readyState >= 2 && v.currentTime > 0.2 && !v.paused);
  }, null, { timeout: 15000 }).catch(() => problems.push(`${label}: Motion clips are not playing on the card faces`));
  return decoded;
}

const shot = (page, name) => page.screenshot({ path: join(OUT, name) });
const deckCards = (page, kind) => page.locator(kind === "duel" ? '.deck-card[data-deck^="duel/"]' : '.deck-card:not([data-deck^="duel/"])');

async function landing(page, reduced) {
  await page.goto(base);
  await settle(page, 600);
  assert.equal(await page.locator(".hero h1").count(), 1);
  assert.equal(await page.locator(".hero .eyebrow, .hero .vx-kicker, .hero .vx-badge, .hero .hero-cockpit-hud").count(), 0);
  for (const label of await page.locator(".pill-btn").allTextContents()) {
    assert.match(label.trim(), /^\S+(?:\s+\S+){1,2}$/);
  }
  assert.equal(await page.getByRole("button", { name: /reset preview/i }).count(), 0);
  const frame = () => page.locator("#hero-stage").evaluate((canvas) => canvas.toDataURL());
  if (!reduced) {
    const first = await frame();
    await page.waitForTimeout(900);
    assert.notEqual(await frame(), first, "silent balance animation advances without input");
  }
  assert.equal(await page.locator("audio, .hero video").count(), 0);
  for (const link of await page.locator('a[href^="https://"]').all()) {
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
  }
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  const left = page.locator('[data-footer-vote="left"]');
  await left.hover();
  await left.click();
  await page.getByText("Left wins.", { exact: true }).waitFor();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
}

async function judgeControls(page) {
  await page.locator(".conviction").waitFor();
  assert.deepEqual(await page.locator(".conviction button span").allTextContents(), buttons);
  await page.locator("#progress-bar").waitFor();
  assert.match(await page.locator("#progress-line").textContent(), /\d+ \/ \d+ (duels|pairs) remaining/);
}

const devices = [{}, { viewport: MOBILE, mobile: true }];
for (const opts of devices.flatMap((device) => [
  { ...device, theme: "light" }, { ...device, theme: "dark" }, { ...device }, { ...device, reduced: true },
])) {
  const { theme, mobile, reduced } = opts;
  const label = `${theme ?? "system"}${reduced ? " reduced motion" : ""} @${mobile ? 390 : 1440}`;
  console.log(`Checking ${label}`);
  const ctx = await context(opts);
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  watch(page, label);
  const check = async (view) => {
    await overflow(page, `${view} ${label}`);
    await cspCheck(page, `${view} ${label}`);
  };
  const capture = async (name) => {
    if (theme === "light") await shot(page, `${mobile ? "mobile" : "desktop"}-${name}.png`);
  };

  await landing(page, reduced);
  await check("Landing");
  await capture("landing");

  await page.goto(base + "/app");
  await deckCards(page, "duel").first().waitFor();
  await deckCards(page, "ranking").first().waitFor();
  assert.match(await page.locator(".deck-card").first().getAttribute("data-deck"), /^duel\//);
  assert.ok((await deckCards(page, "ranking").locator(".deck-link").allTextContents()).every((q) => q === "Which is better?"));
  await settle(page, 200);
  if (theme === "light") await shot(page, mobile ? "mobile-app-390.png" : "desktop-app-decks.png");
  await check("Decks");

  await page.locator("[data-queue-next]").click();
  await page.locator(".duel-card").last().waitFor();
  await judgeControls(page);
  const [left, right] = await page.locator(".duel-card").all();
  assert.ok((await left.boundingBox()).x < (await right.boundingBox()).x);
  for (const link of await page.locator(".duel-card a").all()) assert.equal(await link.getAttribute("target"), "_blank");
  if (await page.locator(".duel-image img").count()) {
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-image img")].every((img) => img.complete && img.naturalWidth > 0));
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-video")].every((v) => v.readyState > 0));
  }
  await check("Twincast");
  await capture("twincast");

  await page.locator('[data-deck-tab="companies/aesthetic"]').click();
  await judgeControls(page);
  assert.equal(await page.locator("#question").textContent(), "Which is better?");
  assert.ok(await page.getByLabel("Judging lens").locator("option").count() > 1);
  await assertDecodedEntries(page, label, reduced);
  await settle(page, 200);
  await capture("judge-conviction");
  await check("Judge");
  await page.locator(".disclosure-toggle").first().click();
  const drawer = page.locator(".disclosure-drawer").first();
  await drawer.waitFor();
  await drawer.scrollIntoViewIfNeeded();
  await check("Brand Kit");
  await capture("brand-kit");

  await page.locator('#verbs [data-view="rank"]').click();
  await page.locator("table.board").waitFor();
  await check("Rank");
  await capture("rank");
  await page.locator('#verbs [data-view="analyze"]').click();
  await page.locator("svg.sankey").first().waitFor();
  await check("Analyze");
  await capture("analyze");
  await page.goto(base + "/app/new");
  await page.locator("#import-form").waitFor();
  await check("New deck");
  await capture("new-deck");
  await page.goto(base + "/app/duels");
  await page.locator(".vx-arm").first().waitFor();
  await check("Legacy duels");
  await capture("duels");
  await ctx.close();
}

// The local Access fixture signs a real assertion and serves mock public certificate material.
// Seeded text decks keep this run limited to the shell, app API, and public UI assets.
async function verifyAccessHydration() {
  const team = "access.example.test";
  const aud = "verdict-browser-test";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = "browser-test";
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = { iss: `https://${team}`, aud, exp: Math.floor(Date.now() / 1000) + 600, email: "browser@example.test" };
  const unsigned = `${encode({ alg: "RS256", kid })}.${encode(claims)}`;
  const jwt = `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
  const fixture = await startServer({ port: 0, vars: {
    REQUIRE_ACCESS: "true", ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud,
    ACCESS_FETCH: async (url) => {
      assert.equal(url, `https://${team}/cdn-cgi/access/certs`);
      return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid }] });
    },
  } });
  const ctx = await context({ authenticated: true });
  try {
    fixture.env.DB.sqlite.exec("UPDATE items SET meta = '{}'");
    const header = "cf-access-jwt-assertion";
    for (const path of ["/app", "/api/decks", "/brand-kits/warp/kit.json"]) {
      assert.equal((await fetch(fixture.url + path)).status, 401, path);
    }
    const publicScripts = new Set();
    await ctx.route(`${fixture.url}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/app" || path.startsWith("/api/")) {
        return route.continue({ headers: { ...route.request().headers(), [header]: jwt } });
      }
      assert.equal(route.request().headers()[header], undefined, path);
      if (path.endsWith(".js")) publicScripts.add(path);
      return route.continue();
    });
    const page = await ctx.newPage();
    watch(page, "Access fixture", fixture.url);
    const session = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/session");
    assert.equal((await page.goto(fixture.url + "/app")).status(), 200);
    await deckCards(page, "ranking").first().waitFor();
    assert.equal((await (await session).json()).judge, claims.email);
    for (const path of ["/app.js", "/app-kit.js", "/app-rank.js", "/app-analyze.js", "/duels.js"]) assert.ok(publicScripts.has(path), path);
    await overflow(page, "Access fixture");
    await cspCheck(page, "Access fixture");
    console.log("Access fixture: Deck Queue hydrated with a signed test assertion on /app and API requests only.");
  } finally {
    await ctx.close();
    await fixture.close();
  }
}

await verifyAccessHydration();
const telemetry = await context();
try {
  const page = await telemetry.newPage();
  watch(page, "browser telemetry");
  await page.goto(base);
  const report = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/client-error");
  await page.evaluate(() => window.dispatchEvent(new ErrorEvent("error", {
    message: "private browser message", filename: `${location.origin}/app.js?token=private`, lineno: 5, colno: 2,
  })));
  const response = await report;
  assert.equal(response.status(), 204);
  assert.deepEqual(response.request().postDataJSON(), { kind: "error", filename: "app.js", line: 5, column: 2 });
  await cspCheck(page, "browser telemetry");
} finally { await telemetry.close(); }

async function record(device) {
  const mobile = Boolean(device.mobile);
  const label = mobile ? "phone walkthrough" : "desktop walkthrough";
  const ctx = await context({ ...device, theme: "light", video: true, judge: `${runJudge}-${mobile ? "phone" : "desktop"}` });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  watch(page, label);
  const video = page.video();
  const pause = (ms) => page.waitForTimeout(ms);
  const check = async () => { await cspCheck(page, label); await overflow(page, label); };
  let start, take;
  try {
    // Include a little preroll so the encoder can trim without cutting off the landing page.
    const t0 = Date.now();
    await page.goto(base);
    await page.locator(".hero h1").waitFor();
    start = (Date.now() - t0) / 1000;
    await pause(1250);
    await check();
    await page.goto(base + "/app");
    await deckCards(page, "ranking").first().waitFor();
    await pause(1200);
    await check();
    await page.locator("[data-queue-next]").click();
    await page.locator(".duel-card").last().waitFor();
    await judgeControls(page);
    await pause(850);
    const duelVote = page.waitForResponse((response) => /\/api\/duels\/.*\/vote$/.test(response.url()));
    await page.keyboard.press("2");
    await page.keyboard.press("Enter");
    assert.equal((await duelVote).status(), 201);
    await page.getByText("Edge Left recorded", { exact: false }).first().waitFor();
    await pause(700);
    await check();
    await page.locator('[data-deck-tab="companies/aesthetic"]').click();
    await judgeControls(page);
    await pause(1150);
    await page.locator(".disclosure-toggle").first().click();
    const kit = page.locator(".disclosure-drawer.is-open").first();
    await kit.scrollIntoViewIfNeeded();
    await pause(1250);
    await check();
    await page.locator(".disclosure-toggle").first().click();
    const listVote = page.waitForResponse((response) => /\/api\/lists\/.*\/votes$/.test(response.url()));
    await page.keyboard.press("3");
    await page.keyboard.press("Enter");
    assert.equal((await listVote).status(), 201);
    await page.locator('#verbs [data-view="rank"]').click();
    await page.locator("table.board .weak-count").first().waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    await pause(1250);
    await check();
    await page.locator('#verbs [data-view="analyze"]').click();
    await page.locator("svg.sankey .sankey-link").first().waitFor();
    await pause(1200);
    await check();
    await page.goto(base + "/app/new");
    await page.locator("#import-form").waitFor();
    await pause(800);
    await check();
    await page.goto(base + "/app/duels");
    await page.locator(".vx-arm").first().waitFor();
    await pause(Math.max(1000, 12_500 - (Date.now() - t0) + start * 1000));
    await check();
    take = (Date.now() - t0) / 1000 - start;
  } finally { await ctx.close(); }
  assert.ok(take >= 12 && take <= 15, `${label} take must be 12–15s: ${take.toFixed(2)}s`);
  const name = mobile ? "walkthrough-mobile.mp4" : "walkthrough.mp4";
  const mp4 = join(OUT, name);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-ss", start.toFixed(2), "-i", await video.path(), "-t", take.toFixed(2),
    "-c:v", "libx264", "-threads", "4", "-preset", "fast", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", mp4]);
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_name,width,height", "-of", "json", mp4]));
  const { codec_name: codec, width, height } = probe.streams[0];
  const duration = Number(probe.format.duration);
  const head = readFileSync(mp4).subarray(0, 4096).toString("latin1");
  const faststart = head.indexOf("moov") >= 0 && (head.indexOf("mdat") < 0 || head.indexOf("moov") < head.indexOf("mdat"));
  assert.equal(codec, "h264", label);
  assert.ok(duration >= 12 && duration <= 15, `${label} encoded duration: ${duration.toFixed(2)}s`);
  assert.ok(faststart, label);
  console.log(`${name}: ${codec} ${width}×${height}, ${duration.toFixed(2)}s, faststart`);
  return { name, codec, width, height, duration, faststart, bytes: statSync(mp4).size };
}

const videos = [];
try {
  for (const device of devices) videos.push(await record(device));
} finally { await browser.close(); }
rmSync(RAW, { recursive: true, force: true });
for (const f of readdirSync(OUT).sort()) console.log(`  ${f}  ${statSync(join(OUT, f)).size} bytes`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${[...new Set(problems)].join("\n")}`);
  process.exit(1);
}
writeFileSync(join(OUT, "browser-proof.json"), `${JSON.stringify({
  runtime: "wrangler dev --local (workspace) and Node HTTP (signed Access simulation)",
  headless: argv.includes("--headless"), browser: browser.version(),
  viewports: [DESKTOP, MOBILE], themes: ["light", "dark", "system"], reducedMotion: true,
  accessOnlyOnShellAndApi: true, anonymousAssetGraphHydrated: true, sanitizedBrowserReport: true,
  errors: { console: 0, page: 0, csp: 0, http: 0 }, horizontalOverflow: 0, videos,
}, null, 2)}\n`);
console.log("\nOK: 0 console / page / CSP / HTTP errors, 0px horizontal overflow at 1440×900 and 390×844.");
