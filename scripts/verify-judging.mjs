#!/usr/bin/env node
// Run with system Chrome, ffmpeg and Playwright's recorder installed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { assetsFromDir, startServer } from "../src/dev-server.mjs";

const out = process.env.VERDICT_PROOF_DIR ?? "/tmp/proof";
const raw = mkdtempSync(join(tmpdir(), "verdict-judging-"));
mkdirSync(out, { recursive: true });
const fixtureAssets = assetsFromDir(raw);
const publicAssets = assetsFromDir(fileURLToPath(new URL("../public/", import.meta.url)).replace(/\/$/, ""));
const server = await startServer({ port: 0, vars: { ASSETS: {
  fetch: (request) => (new URL(request.url ?? request).pathname.startsWith("/media/judge-fixtures/")
    ? fixtureAssets : publicAssets).fetch(request),
} } });
const recordVideo = !process.argv.includes("--no-video");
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
const viewportMetrics = [];
const recordings = [];

function generateFixtures() {
  const dir = join(raw, "media", "judge-fixtures");
  mkdirSync(dir, { recursive: true });
  const render = (file, filter, args) => execFileSync("ffmpeg", [
    "-loglevel", "error", "-f", "lavfi", "-i", filter, ...args, "-threads", "1", join(dir, file),
  ]);
  for (const [slot, color] of [["a", "royalblue"], ["b", "seagreen"]]) {
    const still = (name, size, tint) => render(`${slot}-${name}.png`, `color=c=${tint}:s=${size}`, ["-frames:v", "1"]);
    still("desktop", "960x540", color);
    still("mobile", "360x780", color);
    still("detail", "640x480", "slategray");
    render(`${slot}.mp4`, `testsrc2=s=960x540:r=24:d=2,drawbox=x=0:y=0:w=960:h=48:color=${color}:t=fill`,
      ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]);
  }
}

function arm(slot, title, prompt, legacy) {
  const root = `/media/judge-fixtures/${slot}`;
  const desktop = `${root}-desktop.png`;
  const mobile = `${root}-mobile.png`;
  const video = `${root}.mp4`;
  const payload = legacy ? { title, body: `![Desktop preview](${desktop}) ${video}` }
    : { title, media: { desktop, mobile, video, images: [`${root}-detail.png`] } };
  return { builder_family: "example", factors: { prompt }, payload };
}

async function fixture(title) {
  const response = await fetch(server.url + "/api/duels", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, varied_factor: "prompt",
      arm_a_manifest: arm("a", "Candidate A", "brief-one", false),
      arm_b_manifest: arm("b", "Candidate B", "brief-two", true),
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
      scrollHeight: document.documentElement.scrollHeight, height: innerHeight, judge: location.pathname.startsWith("/app/judge/"),
    };
  });
  brokenImages += state.broken;
  horizontalOverflow = Math.max(horizontalOverflow, state.overflow);
  assert.equal(state.broken, 0);
  assert.equal(state.overflow, 0);
  if (state.judge) assert.ok(state.scrollHeight <= state.height + 2);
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
    await page.locator(`.deck-link[href="/app/judge/duels/${first}"]`).click();
    const active = stage.locator('[data-active="true"]');
    await active.waitFor();
    await inspect(page);
    const initialProgress = await progress.textContent();
    assert.match(initialProgress, /^\d+\/\d+$/);
    assert.ok(await page.locator("#bar").isHidden());
    assert.deepEqual(await page.locator("#legend button").allTextContents(), ["A++", "A", "Weak", "B", "B++"]);
    assert.equal(await input.isVisible(), false);
    await page.waitForFunction(() => {
      const videos = [...document.querySelectorAll("#stage video")];
      return videos.length === 2 && videos.every((video) => video.currentSrc && video.readyState >= 2 && video.videoWidth > 0) &&
        [...document.querySelectorAll("#stage img")].every((img) => img.naturalWidth > 0);
    });
    const dimensions = await stage.evaluate((element) => ({
      clips: [...element.querySelectorAll("video")].map((video) => [video.videoWidth, video.videoHeight]),
      layered: new Set([...element.children].map((card) => JSON.stringify(card.getBoundingClientRect()))).size === 1,
    }));
    assert.equal(dimensions.layered, true);
    assert.equal(await active.getAttribute("data-slot"), "A");
    assert.ok(await active.locator("img:visible").isVisible());
    assert.equal(await active.locator("video:visible").count(), 0);
    if (!phone) await shot(`calm-judge-desktop-${theme}.png`);
    await pause();

    // Duels randomize which arm is A. Select the arm with the portrait and extra still.
    const portraitSlot = await stage.locator('img[src$="-mobile.png"]').evaluate((img) => img.closest("[data-slot]").dataset.slot);
    const fallbackSlot = portraitSlot === "A" ? "B" : "A";
    await press(portraitSlot.toLowerCase());
    await page.getByRole("button", { name: "1", exact: true }).click();
    assert.match(await active.locator("img:not([hidden])").getAttribute("src"), /detail\.png$/);
    await press("m");
    assert.match(await active.locator("img:not([hidden])").getAttribute("src"), /mobile\.png$/);
    assert.ok(await active.locator("img:not([hidden])").evaluate((image) => {
      const { top, bottom, left, right } = image.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth && getComputedStyle(image).objectFit === "contain";
    }));
    await inspect(page);
    if (phone) await shot(theme === "light" ? "calm-judge-mobile-390.png" : "calm-judge-mobile-390-dark.png");
    await pause();

    await press(fallbackSlot === "B" ? "ArrowRight" : "ArrowLeft");
    assert.equal(await active.getAttribute("data-slot"), fallbackSlot);
    await page.locator(".judge-fallback").waitFor();
    await active.locator("img:visible").waitFor();
    await press("a");
    await press("d");
    await page.getByRole("button", { name: "Video", exact: true }).click();
    const stageVideo = active.locator("video:not([hidden])");
    assert.ok(await stageVideo.evaluate((video) => !video.controls && video.loop && video.muted && video.playsInline));
    const playback = page.getByRole("group", { name: "Walkthrough playback" });
    await playback.getByRole("button", { name: "0.75×", exact: true }).click();
    assert.equal(await stageVideo.evaluate((clip) => clip.playbackRate), 0.75);
    await pause();
    await playback.getByRole("button", { name: "Pause walkthrough" }).click();
    assert.ok(await stageVideo.evaluate((clip) => clip.paused));
    await pause();
    await playback.getByRole("button", { name: "Play walkthrough" }).click();
    await playback.getByRole("button", { name: "0.5×", exact: true }).click();
    await press("b");
    assert.equal(await stageVideo.evaluate((clip) => clip.playbackRate), 0.5);
    await pause();

    await press("?");
    assert.equal(await page.locator("#keys-sheet:popover-open").count(), 1);
    if (!phone && theme === "dark") await shot("judge-desktop-dark-shortcuts.png");
    await pause();
    await press("Escape");

    await press("z");
    assert.equal(await page.locator("#lightbox[open] video:not([controls])").count(), 1);
    await inspect(page);
    if (!phone && theme === "light") await shot("judge-lightbox-zoom.png");
    await pause();
    await press("Escape");
    assert.equal(await page.locator("#lightbox[open]").count(), 0);

    const more = page.getByRole("button", { name: "More actions" });
    await more.click();
    await page.getByRole("button", { name: "Add Note…" }).click();
    assert.equal(await input.evaluate((element) => element === document.activeElement), true);
    await input.fill(note);
    await pause();
    const vote = page.waitForResponse((response) => response.url().endsWith(`/api/duels/${first}/vote`));
    await page.getByRole("group", { name: "Vote with note" }).getByRole("button", { name: "Edge A" }).click();
    const response = await vote;
    assert.equal(response.status(), 201);
    assert.deepEqual(response.request().postDataJSON(), { winner_slot: "A", conviction: "edge", taste_note: note });
    await page.waitForURL(`**/app/judge/duels/${second}`);
    await active.waitFor();
    assert.equal(await input.inputValue(), "");
    assert.equal(await active.getAttribute("data-slot"), "A");
    assert.equal(await page.evaluate(() => scrollY), 0);
    await page.getByText("Edge A recorded", { exact: true }).waitFor();
    await pause();
    await inspect(page);

    const mouseVote = page.waitForResponse((response) => response.url().endsWith(`/api/duels/${second}/vote`));
    await page.getByRole("button", { name: /Clear B/ }).click();
    assert.equal((await mouseVote).status(), 201);
    await page.getByRole("link", { name: "Back to Decks" }).click();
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
  generateFixtures();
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
      await run({ width, height, theme, record: recordVideo && theme === "light", first, second });
    }
  }
  assert.deepEqual(errors, { console: [], page: [], request: [], http: [], csp: [] });
  let video;
  if (recordVideo) {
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
    video = { ...probe.streams[0], duration: Number(probe.format.duration), faststart: true };
  }
  const metrics = {
    chrome: browser.version(), headed: process.argv.includes("--headed"), viewportRuns: viewportMetrics.length, viewports: viewportMetrics,
    errors: Object.fromEntries(Object.entries(errors).map(([key, value]) => [key, value.length])),
    brokenImages, horizontalOverflow,
    endpoints: Object.fromEntries([...endpoints].map(([path, codes]) => [path, [...codes]])),
    video,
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
