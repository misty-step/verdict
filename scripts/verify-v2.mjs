#!/usr/bin/env node
// Headed Chrome acceptance pass for the landing and the Verdict cockpit. Requires a local server with demo votes.
// DISPLAY=:0 PW_CORE=/tmp/pw/node_modules/playwright-core/index.mjs node scripts/verify-v2.mjs http://127.0.0.1:8787 --out "$EVOKE_OUT"
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const base = (argv.find((a) => /^https?:/.test(a)) ?? "http://127.0.0.1:8788").replace(/\/$/, "");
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

async function context({ viewport = DESKTOP, theme = null, video = false, mobile = false } = {}) {
  const ctx = await browser.newContext({
    viewport, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, colorScheme: theme ?? "light",
    extraHTTPHeaders: { "Cf-Access-Authenticated-User-Email": runJudge },
    ...(video ? { recordVideo: { dir: RAW, size: viewport } } : {}),
  });
  await ctx.addInitScript((t) => {
    try { if (t) localStorage.setItem("verdict.theme", t); else localStorage.removeItem("verdict.theme"); } catch { /* about:blank */ }
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  }, theme);
  return ctx;
}

function watch(page, label) {
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) problems.push(`${label}: console ${m.type()}: ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`${label}: page error: ${e.message}`));
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    // A <video> abandoning its range request when the next view replaces it is not an error.
    if (/ERR_ABORTED/.test(why) && ["media", "image"].includes(r.resourceType())) return;
    problems.push(`${label}: request failed: ${r.url()} ${why}`);
  });
  page.on("response", (r) => { if (r.status() >= 400) problems.push(`${label}: HTTP ${r.status()} ${r.url()}`); });
  page.on("request", (r) => { if (!r.url().startsWith(base) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) problems.push(`${label}: off-origin request ${r.url()}`); });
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
async function assertDecodedEntries(page, label) {
  await page.waitForSelector("#stage .card", { state: "visible" });
  await page.waitForFunction(() => [...document.querySelectorAll("#stage .card .media-img")].every((img) => img.complete && img.naturalWidth > 0), null, { timeout: 15000 });
  const decoded = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll("#stage .card .media-img")];
    await Promise.all(imgs.map((img) => img.decode()));
    return imgs.map((img) => `${img.naturalWidth}×${img.naturalHeight}`);
  });
  await page.waitForFunction(() => {
    const vids = [...document.querySelectorAll("#stage .pip-video")];
    return vids.length === 2 && vids.every((v) => v.readyState >= 2 && v.currentTime > 0.2 && !v.paused);
  }, null, { timeout: 15000 }).catch(() => problems.push(`${label}: Motion clips are not playing on the card faces`));
  return decoded;
}

const shot = (page, name) => page.screenshot({ path: join(OUT, name) });
const deckCards = (page, kind) => page.locator(kind === "duel" ? '.deck-card[data-deck^="duel/"]' : '.deck-card:not([data-deck^="duel/"])');

async function landing(page) {
  await page.goto(base);
  await settle(page, 600);
  assert.equal(await page.locator(".hero h1").count(), 1);
  assert.equal(await page.locator(".hero .eyebrow, .hero .vx-kicker, .hero .vx-badge, .hero .hero-cockpit-hud").count(), 0);
  for (const label of await page.locator(".pill-btn").allTextContents()) {
    assert.match(label.trim(), /^\S+(?:\s+\S+){1,2}$/);
  }
  assert.equal(await page.getByRole("button", { name: /reset preview/i }).count(), 0);
  const frame = () => page.locator("#hero-stage").evaluate((canvas) => canvas.toDataURL());
  const first = await frame();
  await page.waitForTimeout(900);
  assert.notEqual(await frame(), first, "silent balance animation advances without input");
  assert.equal(await page.locator("audio, .hero video").count(), 0);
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
  assert.match(await page.locator("#progress-line").textContent(), /Pair \d+ of \d+/);
}

for (const opts of [{ theme: "light" }, { theme: "dark" }, { theme: "light", viewport: MOBILE, mobile: true }]) {
  const { theme, mobile } = opts;
  const label = `${theme} @${mobile ? 390 : 1440}`;
  console.log(`Checking ${label}`);
  const ctx = await context(opts);
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  watch(page, label);
  const check = async (view) => {
    await overflow(page, `${view} ${label}`);
    await cspCheck(page, `${view} ${label}`);
  };

  await landing(page);
  await check("Landing");
  if (theme === "light" && !mobile) await shot(page, "desktop-landing.png");

  await page.goto(base + "/app");
  await deckCards(page, "duel").first().waitFor();
  await deckCards(page, "ranking").first().waitFor();
  assert.match(await page.locator(".deck-card").first().getAttribute("data-deck"), /^duel\//);
  assert.ok((await deckCards(page, "ranking").locator(".deck-link").allTextContents()).every((q) => q === "Which is better?"));
  await settle(page, 200);
  if (theme === "light" && !mobile) await shot(page, "desktop-decks.png");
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

  await page.locator('[data-deck-tab="companies/aesthetic"]').click();
  await judgeControls(page);
  assert.equal(await page.locator("#question").textContent(), "Which is better?");
  assert.ok(await page.getByLabel("Judging lens").locator("option").count() > 1);
  await assertDecodedEntries(page, label);
  await settle(page, 200);
  if (theme === "light") await shot(page, mobile ? "mobile-390.png" : "desktop-judge-conviction.png");
  await check("Judge");

  await page.locator('#verbs [data-view="rank"]').click();
  await page.locator("table.board").waitFor();
  await check("Rank");
  await page.locator('#verbs [data-view="analyze"]').click();
  await page.locator("svg.sankey").first().waitFor();
  await check("Analyze");
  await page.goto(base + "/app/duels");
  await page.locator(".vx-arm").first().waitFor();
  await check("Legacy duels");
  await ctx.close();
}

// One continuous take with both a blind Twincast and a list round.
const ctx = await context({ theme: "light", video: true });
const page = await ctx.newPage();
page.setDefaultTimeout(10000);
watch(page, "walkthrough");
const t0 = Date.now();
await page.goto(base);
await settle(page, 300);
const tStart = (Date.now() - t0) / 1000;
await page.waitForTimeout(1700);
await page.locator(".footer-wordmark").scrollIntoViewIfNeeded();
await page.waitForTimeout(1000);
await page.goto(base + "/app");
await deckCards(page, "ranking").first().waitFor();
await page.waitForTimeout(1500);
await page.locator("[data-queue-next]").click();
await page.locator(".duel-card").last().waitFor();
await judgeControls(page);
await page.waitForTimeout(1650);
const duelVote = page.waitForResponse((response) => /\/api\/duels\/.*\/vote$/.test(response.url()));
await page.keyboard.press("2");
assert.equal((await duelVote).status(), 201);
await page.getByRole("heading", { name: "Round complete" }).waitFor();
await page.waitForTimeout(1050);
await page.getByRole("link", { name: "View Rankings" }).click();
await page.locator("table.board").waitFor();
await page.waitForTimeout(750);
await page.locator('[data-deck-tab="companies/aesthetic"]').click();
await page.locator('#verbs [data-view="judge"]').click();
await judgeControls(page);
await page.waitForTimeout(1800);
const listVote = page.waitForResponse((response) => /\/api\/lists\/.*\/votes$/.test(response.url()));
await page.keyboard.press("3");
assert.equal((await listVote).status(), 201);
await page.waitForTimeout(750);
await page.locator('#verbs [data-view="rank"]').click();
await page.locator("table.board .weak-count").first().waitFor();
await page.waitForTimeout(1400);
await page.locator('#verbs [data-view="analyze"]').click();
await page.locator("svg.sankey .sankey-link").first().waitFor();
await page.waitForTimeout(1800);
const tEnd = (Date.now() - t0) / 1000;
await cspCheck(page, "walkthrough");
const video = page.video();
await ctx.close();
await browser.close();

const webm = await video.path();
const mp4 = join(OUT, "walkthrough.mp4");
const take = tEnd - tStart;
if (take > 16) problems.push(`the walkthrough take ran ${take.toFixed(2)} s; it would be cut short`);
const length = Math.min(16, Math.max(12, take));
console.log(`take: ${take.toFixed(2)} s`);
execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-ss", tStart.toFixed(2), "-i", webm, "-t", length.toFixed(2),
  "-c:v", "libx264", "-preset", "slow", "-crf", "22", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", mp4]);
rmSync(RAW, { recursive: true, force: true });

const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_name,width,height", "-of", "json", mp4]).toString());
const duration = Number(probe.format.duration);
const codec = probe.streams[0].codec_name;
// faststart: the moov atom precedes mdat.
const head = readFileSync(mp4).subarray(0, 4096).toString("latin1");
const faststart = head.indexOf("moov") >= 0 && (head.indexOf("mdat") < 0 || head.indexOf("moov") < head.indexOf("mdat"));
if (codec !== "h264") problems.push(`walkthrough codec is ${codec}`);
if (duration < 12 || duration > 16.05) problems.push(`walkthrough is ${duration.toFixed(2)} s`);
if (!faststart) problems.push("walkthrough.mp4 is not faststart");

console.log(`walkthrough.mp4: ${codec} ${probe.streams[0].width}×${probe.streams[0].height}, ${duration.toFixed(2)} s, faststart=${faststart}, ${statSync(mp4).size} bytes`);
for (const f of readdirSync(OUT).sort()) console.log(`  ${f}  ${statSync(join(OUT, f)).size} bytes`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${[...new Set(problems)].join("\n")}`);
  process.exit(1);
}
console.log("\nOK: 0 console / page / CSP / HTTP errors, 0px horizontal overflow at 1440×900 and 390×844.");
