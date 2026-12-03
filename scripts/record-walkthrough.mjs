#!/usr/bin/env node
// Records a narrated-by-action video walkthrough of judging Companies on their brand-kit dossiers, in real Chrome:
// Hero / Motion / Mid-page / Mobile on both sides, palettes (hover-grow, click-to-copy), type specimens, the lightbox,
// voting by key and by click, the leaderboard, and dark mode.
//   DISPLAY=:0 node scripts/record-walkthrough.mjs [--out artifacts/walkthrough] [--headless]
// Writes verdict-brand-kits-walkthrough.webm (Playwright's recorder) and an H.264 .mp4 transcode (ffmpeg) to --out.
// A drawn cursor and key badge are injected into the page only for the recording (they are not part of Verdict).
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startServer } from "../src/dev-server.mjs";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const OUT = resolve(opt("out", join(root, "artifacts", "walkthrough")));
const RAW = join(OUT, "raw");
const NAME = "verdict-brand-kits-walkthrough";
mkdirSync(RAW, { recursive: true });
const SIZE = { width: 1440, height: 900 };

/** The recording overlay: a cursor that follows real mouse events and a badge for each key press. */
function overlay() {
  const ready = () => {
    const style = document.createElement("style");
    style.textContent = `
      #wt-cursor { position: fixed; z-index: 2147483647; left: 0; top: 0; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%;
        background: rgba(30, 58, 138, 0.28); border: 2px solid rgba(30, 58, 138, 0.9); pointer-events: none; transition: transform 120ms, background 120ms; }
      #wt-cursor.down { transform: scale(0.7); background: rgba(30, 58, 138, 0.55); }
      #wt-key { position: fixed; z-index: 2147483647; left: 50%; bottom: 28px; transform: translateX(-50%); padding: 10px 18px; border-radius: 8px;
        font: 600 20px/1 "IBM Plex Mono", monospace; color: #fff; background: rgba(23, 23, 23, 0.82); pointer-events: none; opacity: 0; transition: opacity 160ms; }
      #wt-key.on { opacity: 1; }`;
    document.head.append(style);
    const cursor = Object.assign(document.createElement("div"), { id: "wt-cursor" });
    const key = Object.assign(document.createElement("div"), { id: "wt-key" });
    const host = () => document.querySelector("dialog[open]") ?? document.body;
    const place = () => { const h = host(); if (cursor.parentNode !== h) h.append(cursor); if (key.parentNode !== h) h.append(key); };
    document.body.append(cursor, key);
    addEventListener("mousemove", (e) => { place(); cursor.style.left = `${e.clientX}px`; cursor.style.top = `${e.clientY}px`; }, true);
    addEventListener("mousedown", () => cursor.classList.add("down"), true);
    addEventListener("mouseup", () => cursor.classList.remove("down"), true);
    let t = 0;
    addEventListener("keydown", (e) => {
      place();
      key.textContent = { ArrowLeft: "←", ArrowRight: "→", ArrowDown: "↓", Escape: "Esc", " ": "Space" }[e.key] ?? e.key.toUpperCase();
      key.classList.add("on");
      clearTimeout(t);
      t = setTimeout(() => key.classList.remove("on"), 900);
    }, true);
    new MutationObserver(place).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready);
  else ready();
}

const server = await startServer({ port: 0, dbPath: ":memory:" });
const base = server.url;
const browser = await chromium.launch({ channel: "chrome", headless: argv.includes("--headless"), args: ["--no-first-run", "--no-default-browser-check", `--window-size=${SIZE.width},${SIZE.height + 140}`] });
const context = await browser.newContext({ viewport: SIZE, colorScheme: "light", recordVideo: { dir: RAW, size: SIZE } });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
await context.addInitScript(overlay);
const page = await context.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("response", (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });

const pause = (ms) => page.waitForTimeout(ms);
let at = { x: SIZE.width / 2, y: SIZE.height / 2 };
async function moveTo(selector, { dx = 0, dy = 0, steps = 24 } = {}) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`not visible: ${selector}`);
  const to = { x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 + dy };
  await page.mouse.move(to.x, to.y, { steps });
  at = to;
}
async function click(selector, opts) {
  await moveTo(selector, opts);
  await pause(180);
  await page.mouse.down();
  await pause(90);
  await page.mouse.up();
}
const L = "#stage .card[data-side=left]";
const R = "#stage .card[data-side=right]";
const pairKey = () => page.evaluate(() => [...document.querySelectorAll("#stage .card")].map((c) => c.dataset.item).join("~"));
async function waitNewPair(prev) {
  await page.waitForFunction((p) => [...document.querySelectorAll("#stage .card")].map((c) => c.dataset.item).join("~") !== p, prev, { timeout: 6000 });
  await pause(400);
}

try {
  await page.goto(`${base}/judge/companies/aesthetic`);
  await page.waitForSelector("#stage .dossier");
  await page.waitForFunction(() => [...document.querySelectorAll("#stage .media-frame img")].every((i) => i.complete && i.naturalWidth > 0));
  await page.mouse.move(at.x, at.y);
  await pause(2200);

  // Media switcher, both sides: Motion, Mid-page, Mobile, back to Hero.
  await click(`${L} .media-tab[data-tab=motion]`);
  await pause(3600);
  await click(`${R} .media-tab[data-tab=motion]`);
  await pause(3600);
  await click(`${L} .media-tab[data-tab=mid]`);
  await pause(1200);
  await click(`${R} .media-tab[data-tab=mid]`);
  await pause(1800);
  await click(`${L} .media-tab[data-tab=mobile]`);
  await pause(1200);
  await click(`${R} .media-tab[data-tab=mobile]`);
  await pause(2000);
  await click(`${L} .media-tab[data-tab=hero]`);
  await click(`${R} .media-tab[data-tab=hero]`);
  await pause(1200);

  // Palette: hover-grow across the swatches, then click one to copy its hex.
  for (const side of [L, R]) {
    const n = await page.locator(`${side} .swatch`).count();
    for (let i = 0; i < n; i++) { await moveTo(`${side} .swatches li:nth-child(${i + 1}) .swatch`, { steps: 8 }); await pause(260); }
  }
  await click(`${L} .swatches li:nth-child(1) .swatch`);
  await pause(1500);

  // Typography specimens.
  for (const side of [L, R]) for (const i of [1, 2, 3]) { await moveTo(`${side} .spec-row:nth-child(${i}) .spec-sample, ${side} .spec-row:nth-child(${i}) .spec-none`, { steps: 12 }); await pause(500); }
  // Live-site link (opens in a new tab; hovered here, not followed).
  await moveTo(`${R} .site-link`);
  await pause(1200);

  // Lightbox: expand the right side, flip to its motion clip, Esc to close.
  await click(`${R} .media-expand`);
  await page.waitForSelector("#lightbox[open] img");
  await pause(2200);
  await click("#lightbox .media-tab[data-tab=mobile]");
  await pause(1600);
  await click("#lightbox .media-tab[data-tab=motion]");
  await pause(3000);
  await page.keyboard.press("Escape");
  await pause(1000);

  // Voting: a key (A), a click (Choose on the right), a tie (T), then undo (U) and skip (S).
  let pair = await pairKey();
  await page.keyboard.press("a");
  await waitNewPair(pair);
  await pause(1400);
  pair = await pairKey();
  await click(`${R} .choose`);
  await waitNewPair(pair);
  await pause(1400);
  pair = await pairKey();
  await click(`${L} .media-tab[data-tab=motion]`);
  await pause(1500);
  await page.keyboard.press("t"); // with the video's tab focused: still a tie, never a seek
  await waitNewPair(pair);
  await pause(1200);
  pair = await pairKey();
  await page.keyboard.press("u");
  await waitNewPair(pair);
  await pause(1400);
  pair = await pairKey();
  await page.keyboard.press("ArrowRight");
  await waitNewPair(pair);
  await pause(1200);
  pair = await pairKey();
  await page.keyboard.press("s");
  await waitNewPair(pair);
  await pause(1400);

  // Rankings.
  await click('#primary-nav [data-view="leaderboard"]');
  await page.waitForSelector(".board tbody tr .item-thumb");
  await pause(2400);
  await page.mouse.wheel(0, 360);
  await pause(1800);
  await page.mouse.wheel(0, -360);
  await pause(800);

  // Dark mode, then back to judging in the dark.
  await click("#theme-toggle");
  await pause(2000);
  await click(".brand");
  await page.waitForSelector("#stage .dossier");
  await pause(1800);
  await click(`${L} .media-tab[data-tab=motion]`);
  await pause(3200);
  await click(`${R} .media-tab[data-tab=mobile]`);
  await pause(1600);
  for (let i = 1; i <= 4; i++) { await moveTo(`${R} .swatches li:nth-child(${i}) .swatch`, { steps: 8 }); await pause(280); }
  pair = await pairKey();
  await page.keyboard.press("b");
  await waitNewPair(pair);
  await pause(2200);
} finally {
  const video = page.video();
  await context.close();
  const out = join(OUT, `${NAME}.webm`);
  await video.saveAs(out);
  await video.delete();
  await browser.close();
  await server.close();
  rmSync(RAW, { recursive: true, force: true });
  const mp4 = join(OUT, `${NAME}.mp4`);
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", out, "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", mp4]);
  console.log(`${out} (${statSync(out).size} bytes)\n${mp4} (${statSync(mp4).size} bytes)`);
  console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "page errors: none");
  if (errors.length) process.exitCode = 1;
}
