#!/usr/bin/env node
// Headed-Chrome acceptance pass for the Deck · Judge · Rank · Analyze cockpit and the landing, against a running Verdict
// (wrangler dev --local --var REQUIRE_ACCESS:false, or npm run dev). It
//   1. captures hero-desktop, hero-dark, footer-desktop, cockpit-judge, cockpit-analyze and mobile-390 screenshots,
//   2. records a 12–16 s H.264 (faststart) walkthrough: hero → navbar → footer → Deck Queue → Judge → Rank → Analyze,
//   3. fails on any console error/warning, page error, CSP violation, failed request or HTTP >= 400, and on any
//      horizontal overflow at 1440×900 or 390×844.
//   DISPLAY=:0 PW_CORE=/tmp/pw/node_modules/playwright-core/index.mjs node scripts/verify-v2.mjs http://127.0.0.1:8788 --out "$EVOKE_OUT"
// Nothing is injected into the page: the strict CSP stays in force for every capture.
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
const JUDGE = "/app/judge/companies/aesthetic";
const RANK = "/app/rank/companies/aesthetic";
const problems = [];

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? "/usr/bin/google-chrome",
  headless: argv.includes("--headless"),
  args: ["--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required"],
});

async function context({ viewport = DESKTOP, theme = null, video = false, mobile = false } = {}) {
  const ctx = await browser.newContext({
    viewport, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile,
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
    if (/ERR_ABORTED/.test(why) && (r.resourceType() === "media" || /\.mp4$/.test(r.url()))) return;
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

const shots = [];
async function shot(page, name) {
  const path = join(OUT, name);
  await page.screenshot({ path });
  shots.push(path);
}

// ---- 1. Screenshots ----
{
  const ctx = await context();
  const page = await ctx.newPage();
  watch(page, "hero-desktop");
  await page.goto(`${base}/`);
  await settle(page, 2600);
  await shot(page, "hero-desktop.png");
  await overflow(page, "/ @1440");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settle(page, 1800);
  await shot(page, "footer-desktop.png");
  await cspCheck(page, "landing");

  for (const [path, name] of [[JUDGE, "cockpit-judge.png"], ["/app/analyze", "cockpit-analyze.png"]]) {
    await page.goto(base + path);
    await settle(page, 900);
    if (path === JUDGE) console.log("decoded entry stills:", (await assertDecodedEntries(page, "judge")).join(", "));
    else await page.waitForSelector("svg.sankey");
    await page.waitForTimeout(700);
    await shot(page, name);
    await overflow(page, `${path} @1440`);
    await cspCheck(page, path);
  }
  for (const path of ["/app", RANK, "/app/duels", "/app/new"]) {
    await page.goto(base + path);
    await settle(page, 700);
    await overflow(page, `${path} @1440`);
    await cspCheck(page, path);
  }
  await ctx.close();
}
{
  const ctx = await context({ theme: "dark" });
  const page = await ctx.newPage();
  watch(page, "hero-dark");
  await page.goto(`${base}/`);
  await settle(page, 2600);
  // The hero stage is oxblood in both themes; the dark capture shows the hero meeting the dark page beneath it.
  await page.evaluate(() => window.scrollTo(0, Math.round(innerHeight * 0.55)));
  await page.waitForTimeout(1400);
  await shot(page, "hero-dark.png");
  await cspCheck(page, "landing dark");
  await ctx.close();
}
{
  const ctx = await context({ viewport: MOBILE, mobile: true });
  const page = await ctx.newPage();
  watch(page, "mobile");
  await page.goto(`${base}/`);
  await settle(page, 2600);
  await shot(page, "mobile-390.png");
  for (const path of ["/", "/app", JUDGE, RANK, "/app/analyze", "/app/duels", "/app/new"]) {
    await page.goto(base + path);
    await settle(page, 900);
    await overflow(page, `${path} @390`);
    await cspCheck(page, `${path} @390`);
    if (path === JUDGE) {
      await assertDecodedEntries(page, "judge @390");
      await shot(page, "mobile-390-judge.png");
    }
  }
  await ctx.close();
}

// ---- 2. Walkthrough (one continuous take) ----
const ctx = await context({ video: true });
const page = await ctx.newPage();
watch(page, "walkthrough");
const t0 = Date.now();
await page.goto(`${base}/`);
await settle(page, 300);
const tStart = (Date.now() - t0) / 1000;
await page.mouse.move(720, 450);
await page.waitForTimeout(1100);                                  // 100svh hero entrance
await page.getByRole("button", { name: "Lean right" }).click();   // tip the balance
await page.waitForTimeout(700);
for (let i = 0; i < 9; i++) { await page.mouse.wheel(0, 420); await page.waitForTimeout(110); }  // navbar turns solid
await page.mouse.wheel(0, -300);                                  // and reveals on the way back up
await page.waitForTimeout(450);
await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" }));
await page.waitForTimeout(1400);                                  // expressive footer
await page.goto(`${base}/app`);
await page.waitForSelector(".deck-card");
await page.waitForTimeout(1200);                                  // calm Deck Queue
await page.click("[data-queue-next]");
await assertDecodedEntries(page, "walkthrough judge");
await page.waitForTimeout(1100);                                  // decoded stills + looping Motion on the card face
await page.keyboard.press("ArrowLeft");                           // Choose Left
await page.waitForTimeout(900);
await page.keyboard.press("b");                                   // Choose Right, by letter
await page.waitForTimeout(900);
await page.click('#verbs [data-view="rank"]');
await page.waitForSelector("table.board");
await page.waitForTimeout(1300);
await page.click('#verbs [data-view="analyze"]');
await page.waitForSelector("svg.sankey .sankey-link");
await page.waitForTimeout(500);
const band = page.locator("svg.sankey .sankey-link").nth(3);
const box = await band.boundingBox();
if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
await page.waitForTimeout(1300);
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
