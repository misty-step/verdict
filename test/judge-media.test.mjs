import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { startServer } from "../src/dev-server.mjs";

const proofDir = process.env.VERDICT_JUDGE_PROOF_DIR;
const headed = process.env.VERDICT_JUDGE_HEADED === "1";
const kit = (name) => {
  const root = `/brand-kits/${name}`;
  return { desktop: `${root}/hero-desktop.webp`, mobile: `${root}/hero-mobile.webp`, video: `${root}/motion.mp4` };
};
const flexport = kit("flexport");
const warp = kit("warp");

async function fixture(t) {
  const server = await startServer({ port: 0 });
  let browser;
  t.after(async () => { await browser?.close(); await server.close(); });
  async function post(path, body) {
    const res = await fetch(server.url + path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, 201, JSON.stringify(data));
    return data;
  }
  const duel = async (title, first, second) => post("/api/duels", {
    title, varied_factor: "prompt",
    arm_a_manifest: { builder_family: "example", factors: { prompt: "one" }, payload: { title: "First page", ...first } },
    arm_b_manifest: { builder_family: "example", factors: { prompt: "two" }, payload: { title: "Second page", ...second } },
  });
  const mixed = await duel("Which page makes the stronger first impression?", { media: flexport }, { media: warp });
  const missing = await duel("Which headline is clearer?", { body: `![Desktop preview](${flexport.desktop}) ${flexport.video}` },
    { media: { images: [warp.desktop] } });
  const forever = "forever-interactions";
  await post("/api/decks", { id: forever, title: "Forever interactions", cadence: "forever" });
  await post(`/api/lists/${forever}/items`, {
    candidates: [flexport, warp].map(({ video }, index) => ({
      id: `clip-${index}`, title: `Clip ${index}`, media: { video },
    })),
  });
  browser = await chromium.launch({ channel: "chrome", headless: !headed });
  return { server, browser, mixed, missing, forever };
}

const button = (root, name) => root.getByRole("button", { name, exact: true });

async function checkPlayback(video, paused, rate) {
  assert.deepEqual(await video.evaluate((node) => [node.paused, node.playbackRate]), [paused, rate]);
}

async function measure(page) {
  return page.evaluate(() => {
    const clip = document.querySelector('#stage [data-active="true"] video:not([hidden])');
    const controls = document.querySelector(".judge-playback:not([hidden])");
    const vote = document.querySelector("#legend");
    const rect = controls.getBoundingClientRect();
    return {
      horizontalOverflowPx: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
      verticalOverflowPx: document.documentElement.scrollHeight - innerHeight,
      controlsInViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
      minTargetPx: Math.min(...[...controls.querySelectorAll("button")].flatMap((node) => [node.offsetWidth, node.offsetHeight])),
      gapToVotePx: vote.getBoundingClientRect().top - rect.bottom,
      gapToVideoPx: rect.top - clip.getBoundingClientRect().bottom,
      frosted: getComputedStyle(controls).backdropFilter !== "none",
      tabularNumerals: getComputedStyle(controls.querySelector("button")).fontVariantNumeric === "tabular-nums",
    };
  });
}

test("Chrome Judge shows the primary still first and keeps quiet playback controls across A/B flips", async (t) => {
  const { server, browser, mixed, forever } = await fixture(t);
  const report = { chrome: browser.version(), headed, server: server.url, viewports: [] };
  if (proofDir) {
    assert.match(report.chrome, /^151\./);
    mkdirSync(proofDir, { recursive: true });
  }
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const mobile = width === 390;
    const label = mobile ? "mobile" : "desktop";
    const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
    const errors = { console: [], page: [], http: [], request: [] };
    page.on("console", (msg) => { if (msg.type() === "error") errors.console.push(msg.text()); });
    page.on("pageerror", (error) => errors.page.push(error.message));
    page.on("response", (response) => { if (response.status() >= 400) errors.http.push(`${response.status()} ${response.url()}`); });
    page.on("requestfailed", (request) => errors.request.push(`${request.failure().errorText} ${request.url()}`));
    const click = (locator) => mobile ? locator.tap() : locator.click();
    const active = page.locator('#stage [data-active="true"]');
    const still = active.locator("img:visible");
    const video = active.locator("video:visible");
    const playback = page.getByRole("group", { name: "Walkthrough playback" });
    const view = page.getByRole("group", { name: "Candidate media" });
    const slots = page.getByRole("group", { name: "Active candidate" });
    const duelLink = page.locator(`.deck-link[href="/app/judge/duels/${mixed.id}"]`);
    const screenshot = async (name) => {
      if (proofDir) await page.screenshot({ path: join(proofDir, `${label}-${name}.png`) });
    };
    assert.equal((await page.goto(server.url + "/app")).status(), 200);
    await click(duelLink);
    await still.evaluate((img) => img.decode());
    assert.equal(await video.count(), 0);
    assert.equal(await playback.count(), 0);
    assert.deepEqual(await view.getByRole("button").allTextContents(), ["Desktop", "Video", "Mobile"]);
    assert.equal(await button(view, "Desktop").getAttribute("aria-pressed"), "true");
    if (!mobile) await screenshot("still-default");

    await click(button(view, "Video"));
    await page.waitForFunction(() => {
      const video = document.querySelector('#stage [data-active="true"] video:not([hidden])');
      return video?.currentTime > 0 && !video.paused;
    });
    assert.deepEqual(await playback.getByRole("group").getByRole("button").allTextContents(), ["0.5×", "0.75×", "1×"]);
    assert.deepEqual(await video.evaluate((node) => [node.controls, node.muted, node.defaultMuted]), [true, false, false]);
    await click(button(playback, "0.5×"));
    await checkPlayback(video, false, 0.5);
    await click(button(playback, "0.75×"));
    await checkPlayback(video, false, 0.75);
    await click(button(playback, "1×"));
    await checkPlayback(video, false, 1);
    await click(button(playback, "Pause walkthrough"));
    await checkPlayback(video, true, 1);
    assert.equal(await button(playback, "Play walkthrough").getAttribute("aria-pressed"), "false");
    await click(button(playback, "Play walkthrough"));
    await checkPlayback(video, false, 1);
    await page.keyboard.press("p");
    await checkPlayback(video, true, 1);
    await page.keyboard.press("p");
    await checkPlayback(video, false, 1);
    await click(button(playback, "0.5×"));
    await click(button(slots, "B"));
    assert.equal(await active.getAttribute("data-slot"), "B");
    assert.equal(await button(view, "Video").getAttribute("aria-pressed"), "true");
    assert.equal(await button(playback, "0.5×").getAttribute("aria-pressed"), "true");
    await checkPlayback(video, false, 0.5);
    await page.waitForFunction(() => {
      const video = document.querySelector('#stage [data-active="true"] video:not([hidden])');
      return video?.readyState >= 2 && video.currentTime > 0.2;
    });
    await screenshot("video-controls");
    const layout = await measure(page);
    assert.equal(layout.horizontalOverflowPx, 0);
    assert.equal(layout.verticalOverflowPx, 0);
    assert.equal(layout.controlsInViewport, true);
    assert.ok(layout.minTargetPx >= 44 && layout.gapToVotePx > 0 && layout.gapToVideoPx > 0);
    assert.equal(layout.frosted, true);
    assert.equal(layout.tabularNumerals, true);

    await click(button(view, "Desktop"));
    assert.ok(await still.isVisible());
    assert.equal(await playback.count(), 0);
    await click(page.getByRole("link", { name: "Back to Decks" }));
    await click(page.locator(`.deck-link[href="/app/judge/${forever}/default"]`));
    await video.waitFor();
    assert.equal(await still.count(), 0);
    assert.equal(await playback.count(), 1);
    await checkPlayback(video, false, 0.5);
    await page.waitForLoadState("networkidle");
    assert.deepEqual(errors, { console: [], page: [], http: [], request: [] });
    report.viewports.push({ width, height, initialMedia: "img", views: ["Desktop", "Video", "Mobile"],
      ratesVerified: [0.5, 0.75, 1], pausePlay: "button, P", flippedToBRate: 0.5, controlsHiddenOnStill: true,
      videoOnlyMedia: "video", videoOnlyRate: 0.5, ...layout,
      errors: Object.fromEntries(Object.entries(errors).map(([type, events]) => [type, events.length])),
    });
    await page.context().close();
  }
  if (proofDir) {
    const output = JSON.stringify(report, null, 2) + "\n";
    writeFileSync(join(proofDir, "chrome-proof.json"), output);
    t.diagnostic(output);
  }
});

test("Judge falls back to the other candidate's still and the embedded Judge starts on screenshots", async (t) => {
  const { server, browser, mixed, missing } = await fixture(t);
  const page = await browser.newPage();
  await page.goto(`${server.url}/app/judge/duels/${missing.id}`);
  const slots = page.getByRole("group", { name: "Active candidate" });
  const active = page.locator('#stage [data-active="true"]');
  await active.waitFor();
  const videoSlot = await page.locator("#stage video").evaluate((video) => video.closest("[data-slot]").dataset.slot);
  await button(slots, videoSlot).click();
  assert.ok(await active.locator("img:visible").isVisible());
  const openVideo = page.getByRole("link", { name: "Open video in new tab", exact: true });
  assert.equal(await openVideo.getAttribute("href"), flexport.video);
  await button(page.getByRole("group", { name: "Candidate media" }), "Video").click();
  await button(slots, videoSlot === "A" ? "B" : "A").click();
  assert.ok(await active.locator("img:visible").isVisible());
  assert.equal(await openVideo.count(), 0);
  assert.equal(await page.getByRole("group", { name: "Walkthrough playback" }).count(), 0);
  await button(slots, videoSlot).click();
  assert.ok(await active.locator("video:visible").isVisible());
  await page.keyboard.press("z");
  const zoom = page.getByRole("dialog");
  assert.equal(await zoom.locator("video[controls]:not([muted])").count(), 1);
  assert.equal(await zoom.getByRole("link", { name: "Open video in new tab", exact: true }).getAttribute("href"), flexport.video);
  assert.ok(await zoom.getByRole("group", { name: "Walkthrough playback" }).isVisible());

  await page.goto(`${server.url}/app/duels/${mixed.id}`);
  const comparison = page.locator(".vx-comparison");
  await comparison.locator(".judge-preview img").first().waitFor();
  assert.equal(await comparison.locator(".judge-preview img").count(), 2);
  assert.equal(await comparison.locator("video").count(), 0);
  assert.equal(await comparison.getByRole("link", { name: "Open video in new tab", exact: true }).count(), 2);
  const views = comparison.getByRole("group", { name: "Preview viewport" });
  await button(views, "Video").click();
  const videos = comparison.locator(".judge-preview video");
  const playback = comparison.getByRole("group", { name: "Walkthrough playback" });
  assert.equal(await playback.count(), 2);
  assert.equal(await comparison.locator("video[controls]:not([muted])").count(), 2);
  await checkPlayback(videos.first(), false, 1);
  await checkPlayback(videos.last(), true, 1);
  await button(playback.first(), "0.75×").click();
  await checkPlayback(videos.first(), false, 0.75);
  await button(playback.last(), "Play walkthrough").click();
  await checkPlayback(videos.first(), true, 0.75);
  await checkPlayback(videos.last(), false, 0.75);
  await page.keyboard.press("p");
  await checkPlayback(videos.last(), true, 0.75);
  await button(views, "Desktop").click();
  assert.equal(await playback.count(), 0);
  await button(views, "Video").click();
  await checkPlayback(videos.first(), false, 0.75);
});
