#!/usr/bin/env node
// Real-Chrome proof of the brand-kit dossier: every company's screenshots, motion clip, palette, type specimen and
// live-site link, at 1440×900 and 390×844 in light and dark, plus keyboard and click voting, the lightbox and the
// leaderboard thumbnails. Fails on any console error, CSP violation, 4xx/5xx, off-origin request or horizontal overflow.
//   DISPLAY=:0 node scripts/verify-brand-kits.mjs [--headless] [--out artifacts/brand-kits]
// Starts its own dev server (src/dev-server.mjs) on a fresh database with every migration applied.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startServer } from "../src/dev-server.mjs";
import { SEED_LISTS } from "../src/seed.mjs";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const OUT = resolve(opt("out", join(root, "artifacts", "brand-kits")));
const SCREENS = join(OUT, "screens");
mkdirSync(SCREENS, { recursive: true });
const headless = argv.includes("--headless");

const COMBOS = [
  { name: "desktop-light", viewport: { width: 1440, height: 900 }, scheme: "light", touch: false },
  { name: "desktop-dark", viewport: { width: 1440, height: 900 }, scheme: "dark", touch: false },
  { name: "mobile-light", viewport: { width: 390, height: 844 }, scheme: "light", touch: true },
  { name: "mobile-dark", viewport: { width: 390, height: 844 }, scheme: "dark", touch: true },
];
const COMPANIES = new Map(SEED_LISTS.lists.find((list) => list.id === "companies").items.map((item) => [item.id, item.meta.brand_kit]));
const REFERENCES = SEED_LISTS.lists.find((list) => list.id === "references").items;

const results = [];
let failures = 0;
function check(combo, name, ok, detail = "") {
  results.push({ combo, name, ok: Boolean(ok), detail });
  if (!ok) failures++;
  console.log(`${ok ? "  ✔" : "  ✖"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const pairKey = (page) => page.evaluate(() => [...document.querySelectorAll("#stage .card")].map((c) => c.dataset.item).join("~"));
const overflow = (page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth);
const log = async (base) => {
  const text = (await (await fetch(`${base}/api/lists/companies/votes.jsonl`)).text()).trim();
  return text ? text.split("\n").map(JSON.parse) : [];
};

async function inspectDossier(page, id, combo) {
  const panel = page.getByRole("complementary", { name: "Entry dossier" });
  await page.locator(`tr[data-item="${id}"] .item-name`).click();
  const kit = COMPANIES.get(id);
  for (const [tab, file] of [["hero", kit.hero_desktop], ["mid", kit.mid_desktop], ["mobile", kit.hero_mobile]]) {
    await panel.locator(`[data-tab="${tab}"][type="button"]`).click();
    const [path, width] = await panel.locator(".media-frame img").evaluate(async (img) => {
      await img.decode();
      return [new URL(img.src).pathname, img.naturalWidth];
    });
    check(combo.name, `${id}: ${tab} screenshot loads`, path === file && width === (tab === "mobile" ? 390 : 1440));
  }
  await panel.getByRole("button", { name: "Motion", exact: true }).click();
  const video = panel.locator("video");
  await video.waitFor();
  await page.waitForFunction(() => document.querySelector(".inspector video")?.currentTime > 0);
  check(combo.name, `${id}: motion plays muted and loops`, await video.evaluate((v, file) =>
    new URL(v.currentSrc).pathname === file && v.muted && v.loop && v.playsInline && v.videoWidth > 0, kit.motion));
  const swatches = await panel.locator(".swatch").evaluateAll((buttons) => buttons.map((button) => ({
    role: button.querySelector(".swatch-role").textContent,
    hex: button.querySelector(".swatch-hex").textContent,
    bg: getComputedStyle(button.querySelector(".swatch-chip")).backgroundColor,
  })));
  const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  check(combo.name, `${id}: palette swatches match their labels`, swatches.length >= 2 &&
    swatches.every(({ role, hex, bg }) => role && /^#[0-9a-f]{6}$/i.test(hex) && bg === rgb(hex)));
  check(combo.name, `${id}: display and body typography are shown`,
    (await panel.locator(".spec-label").allTextContents()).join() === "Display,Body" &&
    await panel.locator(".spec-sample").count() === 2);
  const link = panel.locator("a.site-link");
  check(combo.name, `${id}: live link opens safely in a new tab`, await link.evaluate((a) =>
    a.protocol === "https:" && a.target === "_blank" && a.relList.contains("noopener") && a.relList.contains("noreferrer")));
}
async function run(browser, combo) {
  console.log(`\n${combo.name} (${combo.viewport.width}×${combo.viewport.height}, ${combo.scheme})`);
  const server = await startServer({ port: 0, dbPath: ":memory:" });
  const base = server.url;
  const context = await browser.newContext({ viewport: combo.viewport, colorScheme: combo.scheme, hasTouch: combo.touch, isMobile: combo.touch, deviceScaleFactor: combo.touch ? 2 : 1 });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const page = await context.newPage();
  const problems = { console: [], http: [], failed: [], foreign: [], abortedVideo: 0 };
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") problems.console.push(m.text()); });
  page.on("pageerror", (e) => problems.console.push(`pageerror: ${e.message}`));
  // Switching away from Motion pauses and detaches the <video>; Chrome then cancels its pending byte-range fetch
  // (ERR_ABORTED). That is a cancelled request, not an error, so it is counted and reported rather than failed.
  page.on("requestfailed", (r) => { const err = r.failure()?.errorText ?? ""; if (/ERR_ABORTED/.test(err) && /\.mp4$/.test(r.url())) problems.abortedVideo++; else problems.failed.push(`${r.url()} ${err}`); });
  page.on("request", (r) => { if (!r.url().startsWith(base) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) problems.foreign.push(r.url()); });
  page.on("response", (r) => { if (r.status() >= 400) problems.http.push(`${r.status()} ${r.url()}`); });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const overflowSeen = [];
  const noteOverflow = async (where) => { const o = await overflow(page); if (o > 0) overflowSeen.push(`${where}: ${o}px`); };

  try {
    await page.goto(`${base}/app/judge/companies/aesthetic`);
    await page.locator("#stage .card").last().waitFor({ state: "attached" });
    await page.waitForFunction(() => [...document.querySelectorAll("#stage img")].every((img) => img.naturalWidth > 0));
    await noteOverflow("judge");
    await page.screenshot({ path: join(SCREENS, `${combo.name}.png`) });
    const layers = page.locator("#stage .card");
    const switcher = page.getByRole("group", { name: "Active candidate" });
    await switcher.getByRole("button", { name: "B", exact: true }).click();
    check(combo.name, "the second still replaces the first on the same stage",
      await layers.nth(1).isVisible() && !await layers.nth(0).isVisible() && (await log(base)).length === 0);
    const menu = () => page.getByRole("button", { name: "More actions" }).click();
    await menu();
    await page.getByRole("button", { name: "Candidate details" }).click();
    const details = page.getByRole("dialog", { name: "Candidate details" });
    const swatch = details.locator(".swatch").first();
    const hex = await swatch.locator(".swatch-hex").textContent();
    await swatch.click();
    await swatch.getByText("Copied").waitFor();
    check(combo.name, "clicking a swatch copies its hex", await page.evaluate(() => navigator.clipboard.readText()) === hex);
    await noteOverflow("candidate details");
    await details.getByRole("button", { name: "Close" }).click();

    await menu();
    await page.getByRole("button", { name: "Zoom", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#lightbox[open] img")?.naturalWidth > 0);
    await page.keyboard.press("2");
    check(combo.name, "the full-size lightbox suspends voting shortcuts", (await log(base)).length === 0);
    await noteOverflow("lightbox");
    if (combo.touch) await page.locator("#lightbox .lightbox-close").tap();
    else await page.keyboard.press("Escape");
    await page.locator("#lightbox").waitFor({ state: "hidden" });

    const judged = await pairKey(page);
    const vote = async (action, key) => {
      const result = page.waitForResponse((response) =>
        response.url().endsWith("/lenses/aesthetic/votes") && response.request().method() === "POST");
      if (combo.touch) await page.locator(`#legend [data-action="${action}"]`).tap();
      else await page.keyboard.press(key);
      check(combo.name, "the vote is saved", (await result).status() === 201);
    };
    await vote("edge-right", "4");
    check(combo.name, "the vote selects B", (await log(base)).at(-1)?.winner === judged.split("~")[1]);
    await noteOverflow("after voting");

    await page.goto(`${base}/app/rank/companies/aesthetic`);
    await page.waitForSelector(".board tbody tr");
    await page.waitForFunction((n) => [...document.querySelectorAll(".item-thumb")].length === n && [...document.querySelectorAll(".item-thumb")].every((i) => i.complete && i.naturalWidth > 0), COMPANIES.size, { timeout: 8000 }).catch(() => {});
    const thumbs = await page.$$eval(".item-thumb", (els) => els.map((i) => i.naturalWidth));
    check(combo.name, `leaderboard: all ${COMPANIES.size} rows show their hero screenshot`, thumbs.length === COMPANIES.size && thumbs.every((w) => w > 0), JSON.stringify(thumbs));
    for (const id of COMPANIES.keys()) {
      await inspectDossier(page, id, combo);
      await noteOverflow(`dossier ${id}`);
    }
    await noteOverflow("leaderboard");
    await page.waitForTimeout(600); // rows fade in
    if (combo.name === "desktop-light") await page.screenshot({ path: join(SCREENS, "rankings.png") });

    // ---- Aesthetic references: previews and shared brand kits ----
    const refs = await (await fetch(`${base}/api/lists/references`)).json();
    check(combo.name, `aesthetic references: all ${REFERENCES.length} items carry a preview`, refs.items.length === REFERENCES.length && refs.items.every((i) => i.preview), refs.items.filter((i) => !i.preview).map((i) => i.id).join(", "));
    for (const reference of REFERENCES.filter((item) => item.meta.brand_kit)) {
      const kit = refs.items.find((item) => item.id === reference.id)?.meta?.brand_kit;
      check(combo.name, `aesthetic references: ${reference.title} carries its live-captured brand kit`, kit?.motion === reference.meta.brand_kit.motion && kit?.hero_desktop === reference.meta.brand_kit.hero_desktop);
    }

    check(combo.name, "0px horizontal overflow everywhere", overflowSeen.length === 0, overflowSeen.join("; "));
  } catch (err) {
    check(combo.name, "walkthrough completed", false, err.stack?.split("\n").slice(0, 3).join(" | "));
    await page.screenshot({ path: join(OUT, `${combo.name}-error.png`) }).catch(() => {});
  }
  const csp = await page.evaluate(() => window.__csp ?? []).catch(() => []);
  check(combo.name, "zero console errors or warnings", problems.console.length === 0, problems.console.join(" | "));
  check(combo.name, "zero CSP violations", csp.length === 0, csp.join(" | "));
  check(combo.name, "zero 4xx/5xx responses", problems.http.length === 0, problems.http.join(" | "));
  check(combo.name, "zero failed requests", problems.failed.length === 0, problems.failed.join(" | ") || `${problems.abortedVideo} motion range fetches cancelled by tab switches`);
  check(combo.name, "every request went to the Verdict origin", problems.foreign.length === 0, problems.foreign.join(" | "));
  await context.close();
  await server.close();
}

const browser = await chromium.launch({ channel: "chrome", headless, args: ["--no-first-run", "--no-default-browser-check"] });
try {
  for (const combo of COMBOS) await run(browser, combo);
} finally {
  await browser.close();
}
const passed = results.filter((r) => r.ok).length;
writeFileSync(join(OUT, "brand-kits-report.json"), JSON.stringify({ at: new Date().toISOString(), headless, passed, failed: failures, results }, null, 2) + "\n");
console.log(`\n${passed}/${results.length} checks passed${failures ? `, ${failures} failed` : ""} · report and screens in ${OUT}`);
process.exitCode = failures ? 1 : 0;
