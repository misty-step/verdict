#!/usr/bin/env node
// Run with system Chrome, ffmpeg and Playwright's recorder installed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { startServer } from "../src/dev-server.mjs";

const out = process.env.VERDICT_PROOF_DIR ?? "/tmp/proof";
const raw = mkdtempSync(join(tmpdir(), "verdict-judging-"));
mkdirSync(out, { recursive: true });
const server = await startServer({ port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome",
  headless: !process.argv.includes("--headed"),
});
const note = "The headline names the buyer. The footer gives them a next step.";
const tags = ["Clearer offer", "Better footer"];
const exportsPath = "/api/export/taste.json";
const endpoints = new Map();
const errors = { console: [], page: [], request: [], http: [], csp: [] };
let brokenImages = 0;
let horizontalOverflow = 0;
let maxVideoDrift = 0;
const viewportMetrics = [];
const recordings = [];

function arm(kit, title, prompt, legacy) {
  const root = `/brand-kits/${kit}`;
  const desktop = `${root}/hero-desktop.webp`;
  const mobile = `${root}/hero-mobile.webp`;
  const video = `${root}/motion.mp4`;
  const payload = legacy ? { title, body: `![Desktop preview](${desktop}) ${video}`, links: [mobile] }
    : { title, media: { desktop, mobile, video, images: [`${root}/mid-desktop.webp`], preview_url: desktop } };
  return { builder_family: "example", factors: { prompt }, payload };
}

async function fixture(title) {
  const response = await fetch(server.url + "/api/duels", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, varied_factor: "prompt",
      arm_a_manifest: arm("mistystep-arm-a", "Candidate A", "brief-one", false),
      arm_b_manifest: arm("mistystep-arm-b", "Candidate B", "brief-two", true),
    }),
  });
  assert.equal(response.status, 201);
  return (await response.json()).id;
}

async function inspect(page) {
  await page.evaluate(() => document.fonts.ready);
  const state = await page.evaluate(async () => {
    const animations = [...document.querySelectorAll("#stage .card")].flatMap((card) => card.getAnimations());
    await Promise.allSettled(animations.map((animation) => animation.finished));
    const images = [...document.images].filter((img) => img.getClientRects().length);
    const decoded = await Promise.allSettled(images.map((img) => img.decode()));
    return {
      broken: decoded.filter((result) => result.status === "rejected").length,
      overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth,
    };
  });
  brokenImages += state.broken;
  horizontalOverflow = Math.max(horizontalOverflow, state.overflow);
  assert.equal(state.broken, 0);
  assert.equal(state.overflow, 0);
}

async function run({ width, height, theme, record, first, second }) {
  const phone = width === 390;
  const label = `${width}×${height} ${theme}`;
  const viewport = { width, height };
  const ctx = await browser.newContext({ viewport, colorScheme: theme, isMobile: phone, hasTouch: phone,
    reducedMotion: phone && theme === "dark" ? "reduce" : "no-preference",
    extraHTTPHeaders: { "Cf-Access-Authenticated-User-Email": `judge-${width}-${theme}` },
    ...(record ? { recordVideo: { dir: raw, size: viewport } } : {}),
  });
  await ctx.addInitScript(() => document.addEventListener("securitypolicyviolation", (event) => {
    console.error(`CSP: ${event.violatedDirective} ${event.blockedURI}`);
  }));
  const page = await ctx.newPage();
  page.setDefaultTimeout(7500);
  const video = page.video();
  page.on("console", (message) => {
    if (message.type() === "error") errors[message.text().startsWith("CSP:") ? "csp" : "console"].push(message.text());
  });
  page.on("pageerror", (error) => errors.page.push(error.message));
  page.on("requestfailed", (request) => errors.request.push(`${request.url()} ${request.failure()?.errorText}`));
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith("/api/") || path.startsWith("/app")) {
      const codes = endpoints.get(path) ?? new Set();
      codes.add(response.status());
      endpoints.set(path, codes);
    }
    if (response.status() >= 400) errors.http.push(`${response.status()} ${path}`);
  });

  const pause = async () => { if (record) await page.waitForTimeout(1000); };
  const shot = async (name) => {
    await page.locator("#stage .card").evaluateAll(async (cards) => {
      await Promise.all(cards.flatMap((card) => card.getAnimations().map((animation) => animation.finished)));
    });
    await page.screenshot({ path: join(out, name) });
  };
  const stage = page.locator("#stage");
  const input = page.locator("#note-input");
  const progress = page.locator("#progress-line");
  const press = (key) => page.keyboard.press(key);
  try {
    assert.equal((await page.goto(server.url + "/app")).status(), 200);
    await page.locator(`[href="/app/judge/duels/${first}"][data-queue-next]`).waitFor();
    await page.locator("[data-queue-next]").click();
    await stage.locator(".duel-card").last().waitFor();
    await inspect(page);
    const initialProgress = await progress.textContent();
    assert.match(initialProgress, /^\d+ \/ \d+ remaining$/);
    assert.equal(await page.locator(".taste-chip, .taste-chips, #legend kbd").count(), 0);
    assert.equal(await input.isVisible(), false);
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll(".duel-image img")];
      const videos = [...document.querySelectorAll(".duel-video")];
      return images.length === 2 && images.every((img) => img.naturalWidth > 0) &&
        videos.length === 2 && videos.every((video) => video.readyState >= 2 && video.videoWidth > 0);
    });
    const dimensions = await stage.evaluate((element) => ({
      screenshots: [...element.querySelectorAll("img")].map((image) => [image.naturalWidth, image.naturalHeight]),
      clips: [...element.querySelectorAll("video")].map((video) => [video.videoWidth, video.videoHeight]),
      sideBySide: new Set([...element.children].map((card) => card.offsetTop)).size === 1,
    }));
    assert.equal(dimensions.sideBySide, true);
    assert.equal(await stage.locator(".duel-copy, .duel-links").count(), 0);
    await press("Space");
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-video")].every((v) => !v.paused && v.currentTime > 0.1));
    await press("Space");
    if (!phone) await shot(`calm-judge-desktop-${theme}.png`);
    await pause();

    await press("m");
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-image img")].every((img) => img.src.endsWith("hero-mobile.webp")));
    await inspect(page);
    dimensions.mobileScreenshots = await stage.locator("img").evaluateAll((images) =>
      images.map((image) => [image.naturalWidth, image.naturalHeight]));
    if (phone) await shot(theme === "light" ? "calm-judge-mobile-390.png" : "calm-judge-mobile-390-dark.png");
    await pause();
    await press("d");
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-image img")].every((img) => img.src.endsWith("hero-desktop.webp")));
    await inspect(page);

    for (let index = 1; index <= 5; index++) {
      await press(String(index));
      assert.equal(await page.locator(".conviction button").nth(index - 1).getAttribute("aria-pressed"), "true");
      assert.equal(await page.getByRole("button", { name: "Submit vote" }).isVisible(), true);
      assert.equal(await progress.textContent(), initialProgress);
    }

    await press("?");
    assert.equal(await page.locator("#keys-sheet:popover-open").count(), 1);
    if (!phone && theme === "dark") await shot("judge-desktop-dark-shortcuts.png");
    await pause();
    await press("?");
    assert.equal(await page.locator("#keys-sheet:popover-open").count(), 0);
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    assert.equal(await page.locator("#keys-sheet:popover-open").count(), 1);
    await press("Escape");

    await press("z");
    assert.equal(await page.locator("#lightbox[open] figure").count(), 2);
    await inspect(page);
    if (!phone && theme === "light") await shot("judge-lightbox-zoom.png");
    await pause();
    await press("Escape");
    assert.equal(await page.locator("#lightbox[open]").count(), 0);
    await stage.locator(".duel-image").first().click();
    assert.equal(await page.locator("#lightbox[open] figure").count(), 2);
    await press("Escape");

    await page.waitForFunction(() => [...document.querySelectorAll(".duel-video")].every((v) => v.readyState >= 2));
    await stage.locator("video").last().evaluate((v) => { v.currentTime = 1; });
    await press("Space");
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-video")].every((v) => !v.paused && v.currentTime > 0.1));
    maxVideoDrift = Math.max(maxVideoDrift, await page.locator(".duel-video").evaluateAll(([a, b]) => Math.abs(a.currentTime - b.currentTime)));
    assert.ok(maxVideoDrift <= 0.15, `video drift ${maxVideoDrift}s`);
    await pause();
    await press("Space");
    assert.ok(await page.locator(".duel-video").evaluateAll((videos) => videos.every((video) => video.paused)));
    const videos = stage.locator("video");
    assert.ok(await videos.evaluateAll((clips) => clips.every((clip) => clip.controls && clip.loop && clip.muted && clip.playsInline)));
    await videos.first().evaluate((video) => video.play());
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-video")].every((video) => !video.paused));
    await videos.last().evaluate((video) => video.pause());
    await page.waitForFunction(() => [...document.querySelectorAll(".duel-video")].every((video) => video.paused));

    await press("2");
    await press("n");
    assert.equal(await input.evaluate((element) => element === document.activeElement), true);
    await input.fill(note);
    await press("1");
    assert.equal(await page.locator(".act-edge-left").getAttribute("aria-pressed"), "true");
    await input.fill(note);
    await press("Escape");
    assert.equal(await input.inputValue(), note);
    assert.equal(await input.isVisible(), false);
    await page.getByRole("button", { name: "Edit note…" }).click();
    assert.equal(await input.isVisible(), true);
    await press("Escape");
    await pause();
    const scrollBefore = await page.evaluate(() => scrollY);
    const vote = page.waitForResponse((response) => response.url().endsWith(`/api/duels/${first}/vote`));
    await press("Enter");
    assert.equal((await vote).status(), 201);
    await page.waitForURL(`**/app/judge/duels/${second}`);
    await stage.locator(".duel-card").last().waitFor();
    assert.equal(await input.inputValue(), "");
    assert.equal(await page.locator(".taste-chip").count(), 0);
    assert.equal(await page.evaluate(() => scrollY), scrollBefore);
    const [remaining, total] = initialProgress.match(/\d+/g).map(Number);
    assert.equal(await progress.textContent(), `${remaining - 1} / ${total} remaining`);
    await page.getByText("Edge Left recorded", { exact: true }).waitFor();
    await pause();
    await inspect(page);

    const mouseVote = page.waitForResponse((response) => response.url().endsWith(`/api/duels/${second}/vote`));
    await page.getByRole("button", { name: /Clear Right/ }).click();
    assert.equal((await mouseVote).status(), 201);
    await page.locator("#verbs [data-view=analyze]").click();
    await page.getByText(note, { exact: true }).waitFor();
    await page.waitForLoadState("networkidle");
    await page.reload();
    await page.getByText(note, { exact: true }).waitFor();
    await page.locator(".taste-frequency dt").filter({ hasText: "Clearer offer" }).waitFor();
    await inspect(page);
    if (!phone && theme === "light") await shot("analyze-taste-notes.png");
    await pause();

    const exportResponse = await ctx.request.get(server.url + exportsPath);
    assert.equal(exportResponse.status(), 200);
    endpoints.set(exportsPath, new Set([200]));
    const exported = await exportResponse.json();
    assert.equal(exported.votes.find((entry) => entry.duel === first).taste_tags, undefined);
    assert.equal(exported.votes.find((entry) => entry.duel === first).taste_note, note);
    const historical = exported.votes.find((entry) => entry.taste_tags?.includes("Clearer offer"));
    assert.deepEqual(historical.taste_tags, tags);
    assert.deepEqual(exported.taste_tag_summary[0], { tag: "Clearer offer", total: 1, verdicts: { [historical.outcome]: 1 } });
    viewportMetrics.push({ width, height, theme, critiquePills: 0, ...dimensions });
    console.log(`Pass ${label}`);
  } finally {
    await ctx.close();
    if (video) recordings.push(await video.path());
  }
}

try {
  const historical = await fixture("Which archived comparison gave clearer feedback?");
  const historicalPath = `${server.url}/api/duels/${historical}`;
  const post = (action, body) => fetch(`${historicalPath}/${action}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await post("vote", { winner_slot: "A", taste_tags: tags })).status, 201);
  assert.equal((await post("settle", {})).status, 200);
  const second = await fixture("Which page gives the clearer next step?");
  const first = await fixture("Which page makes the stronger first impression?");
  for (const theme of ["light", "dark"]) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await run({ width, height, theme, record: theme === "light", first, second });
    }
  }
  assert.deepEqual(errors, { console: [], page: [], request: [], http: [], csp: [] });
  const mp4 = join(out, "walkthrough.mp4");
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", recordings[0], "-i", recordings[1],
    "-filter_complex", "[0:v]fps=30,setsar=1[a];[1:v]fps=30,pad=1440:900:(ow-iw)/2:(oh-ih)/2,setsar=1[b];[a][b]concat=n=2:v=1[out]",
    "-map", "[out]", "-c:v", "libx264", "-threads", "4", "-pix_fmt", "yuv420p", "-movflags", "+faststart", mp4]);
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
    "format=duration:stream=codec_name,pix_fmt,width,height", "-of", "json", mp4]));
  const header = readFileSync(mp4).subarray(0, 4096);
  assert.equal(probe.streams[0].codec_name, "h264");
  assert.equal(probe.streams[0].pix_fmt, "yuv420p");
  assert.ok(header.includes("moov") && (!header.includes("mdat") || header.indexOf("moov") < header.indexOf("mdat")));
  const metrics = {
    chrome: browser.version(), headed: process.argv.includes("--headed"), viewportRuns: viewportMetrics.length, viewports: viewportMetrics,
    errors: Object.fromEntries(Object.entries(errors).map(([key, value]) => [key, value.length])),
    brokenImages, horizontalOverflow, maxVideoDrift,
    endpoints: Object.fromEntries([...endpoints].map(([path, codes]) => [path, [...codes]])),
    video: { ...probe.streams[0], duration: Number(probe.format.duration), faststart: true },
  };
  writeFileSync(join(out, "judging-metrics.json"), JSON.stringify(metrics, null, 2) + "\n");
  console.log(JSON.stringify(metrics, null, 2));
} catch (error) {
  console.error({ errors });
  throw error;
} finally {
  await browser.close();
  await server.close();
  rmSync(raw, { recursive: true, force: true });
}
