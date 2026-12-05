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
async function nextPair(page, prev) {
  await page.waitForFunction((p) => {
    const cards = [...document.querySelectorAll("#stage .card")];
    return cards.length === 2 && cards.map((c) => c.dataset.item).join("~") !== p;
  }, prev, { timeout: 6000 });
  await page.waitForTimeout(260);
  return pairKey(page);
}
const overflow = (page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth);
const log = async (base) => {
  const text = (await (await fetch(`${base}/api/lists/companies/votes.jsonl`)).text()).trim();
  return text ? text.split("\n").map(JSON.parse) : [];
};

/** Open a dossier's progressive disclosure drawer if closed. */
async function ensureDrawerOpen(page, side, combo) {
  const sel = `#stage .card[data-side=${side}]`;
  const expanded = await page.$eval(`${sel} .disclosure-toggle`, (b) => b.getAttribute("aria-expanded") === "true");
  if (!expanded) {
    if (combo.touch) await page.tap(`${sel} .disclosure-toggle`);
    else await page.click(`${sel} .disclosure-toggle`);
    await page.waitForTimeout(280);
  }
}

/** Inspect one dossier: drawer opens, carousel tabs load, palette, type specimen and link are right. */
async function inspectDossier(page, side, combo) {
  const sel = `#stage .card[data-side=${side}]`;
  const id = await page.$eval(sel, (e) => e.dataset.item);
  const tap = (s) => (combo.touch ? page.tap(s) : page.click(s));
  await ensureDrawerOpen(page, side, combo);
  const media = {};
  for (const tab of ["mid", "mobile", "motion", "hero"]) {
    await tap(`${sel} .media-tab[data-tab=${tab}]`);
    if (tab === "motion") {
      const ready = await page.waitForFunction((s) => { const v = document.querySelector(`${s} .media-frame video`); return v && v.readyState >= 2 && v.videoWidth > 0 && !v.paused && v.currentTime > 0 ? { readyState: v.readyState, w: v.videoWidth, muted: v.muted, loop: v.loop, playsInline: v.playsInline, controls: v.controls, preload: v.getAttribute("preload"), src: v.currentSrc } : false; }, sel, { timeout: 10000 }).then((h) => h.jsonValue()).catch(() => null);
      media.motion = ready;
    } else {
      const img = await page.waitForFunction((s) => { const i = document.querySelector(`${s} .media-frame img`); return i && i.complete && i.naturalWidth > 0 ? { w: i.naturalWidth, h: i.naturalHeight, src: i.currentSrc } : false; }, sel, { timeout: 8000 }).then((h) => h.jsonValue()).catch(() => null);
      media[tab] = img;
    }
  }
  const details = await page.$eval(sel, (card) => {
    const link = card.querySelector(".site-link");
    return {
      swatches: [...card.querySelectorAll(".swatch")].map((b) => ({ role: b.querySelector(".swatch-role").textContent, hex: b.querySelector(".swatch-hex").textContent, bg: getComputedStyle(b.querySelector(".swatch-chip")).backgroundColor })),
      spec: [...card.querySelectorAll(".spec-row")].map((r) => ({ label: r.querySelector(".spec-label").textContent, meta: r.querySelector(".spec-meta")?.textContent ?? null, family: r.querySelector(".spec-sample") ? getComputedStyle(r.querySelector(".spec-sample")).fontFamily : null })),
      dots: card.querySelectorAll(".carousel-dot").length,
      link: { href: link.href, target: link.target, rel: link.rel },
    };
  });
  const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  const specLabels = details.spec.map((s) => s.label);
  const expectedType = COMPANIES.get(id).typography;
  const expectedLabels = ["Display", ...(expectedType.h2 ? ["Heading"] : []), "Body", "Mono"];
  const ok = {
    hero: media.hero?.w === 1440, mid: media.mid?.w === 1440, mobile: media.mobile?.w === 390,
    motion: Boolean(media.motion && media.motion.muted && media.motion.loop && media.motion.playsInline && media.motion.controls && media.motion.preload === "auto"),
    dots: details.dots === 4,
    palette: details.swatches.length >= 2 && details.swatches.every((s) => /^#[0-9a-f]{6}$/.test(s.hex) && s.bg === rgb(s.hex) && s.role),
    roles: ["Background", "Surface", "Ink"].every((r) => details.swatches.some((s) => s.role === r)),
    type: expectedLabels.join() === specLabels.join() && details.spec.every((s) => s.label === "Mono" && !expectedType.code ? !s.family : s.meta && s.family),
    link: /^https:\/\//.test(details.link.href) && details.link.target === "_blank" && /noopener/.test(details.link.rel) && /noreferrer/.test(details.link.rel),
  };
  const bad = Object.entries(ok).filter(([, v]) => !v).map(([k]) => k);
  check(combo.name, `${id}: drawer + carousel hero/mid/mobile load, motion plays (readyState ${media.motion?.readyState ?? "-"}), ${details.swatches.length} swatches, typography specimen, new-tab link`, bad.length === 0, bad.length ? `failed: ${bad.join(", ")} ${JSON.stringify({ media, details }).slice(0, 400)}` : `${details.link.href}`);
  return id;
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
    await page.goto(`${base}/judge/companies/aesthetic`);
    await page.waitForSelector("#stage .dossier");
    await page.waitForFunction(() => {
      const heroes = [...document.querySelectorAll("#stage .media-frame[data-tab=hero] img")];
      return heroes.length === 2 && heroes.every((i) => i.complete && i.naturalWidth > 0);
    });
    await page.waitForTimeout(400);
    await noteOverflow("judge");
    if (combo.name === "desktop-light" || combo.name === "desktop-dark" || combo.name === "mobile-light") await page.screenshot({ path: join(SCREENS, `${combo.name}.png`) });
    if (!combo.touch) {
      const fits = await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.querySelector(".progress-line").getBoundingClientRect().bottom <= innerHeight);
      check(combo.name, "both dossiers (collapsed), legend and progress line fit in 1440×900 without scrolling (DSN-1)", fits);
    }

    // ---- Every company, by skipping until each has been on screen ----
    const seen = new Set();
    for (let i = 0; i < 60 && seen.size < COMPANIES.size; i++) {
      for (const side of ["left", "right"]) {
        const id = await page.$eval(`#stage .card[data-side=${side}]`, (e) => e.dataset.item);
        if (seen.has(id)) continue;
        await inspectDossier(page, side, combo);
        seen.add(id);
        await noteOverflow(`dossier ${id}`);
      }
      if (seen.size === COMPANIES.size) break;
      const pair = await pairKey(page);
      if (combo.touch) await page.tap("#legend [data-action=skip]");
      else await page.keyboard.press("s");
      await nextPair(page, pair);
    }
    check(combo.name, `all ${COMPANIES.size} companies inspected`, [...COMPANIES.keys()].every((id) => seen.has(id)), [...seen].join(", "));
    check(combo.name, "skipping recorded nothing", (await log(base)).length === 0);

    if (!combo.touch) {
      // ---- Keyboard voting is never hijacked by focus on a media tab, a swatch or a playing <video> ----
      let pair = await pairKey(page);
      await ensureDrawerOpen(page, "left", combo);
      await page.click("#stage .card[data-side=left] .media-tab[data-tab=motion]");
      await page.waitForFunction(() => { const v = document.querySelector("#stage .card[data-side=left] .media-frame video"); return v?.readyState >= 2 && v.currentTime > 1; }, null, { timeout: 8000 });
      await page.screenshot({ path: join(SCREENS, combo.name === "desktop-light" ? "motion-tab.png" : `${combo.name}-motion-tab.png`) });
      await page.focus("#stage .card[data-side=left] .media-frame video");
      const t0 = await page.$eval("#stage .card[data-side=left] .media-frame video", (v) => v.currentTime);
      await page.keyboard.press("ArrowLeft");
      const judged = pair;
      pair = await nextPair(page, judged);
      let l = await log(base);
      check(combo.name, "← with a playing <video> focused casts a left vote (no seek hijack)", l.length === 1 && l[0].winner === judged.split("~")[0], `t0=${t0.toFixed(2)}`);
      await ensureDrawerOpen(page, "right", combo);
      await page.click("#stage .card[data-side=right] .media-tab[data-tab=mid]");
      await page.keyboard.press("b");
      await nextPair(page, pair);
      l = await log(base);
      check(combo.name, "B with a media tab focused casts a right vote", l.length === 2 && l[1].winner === pair.split("~")[1]);
      pair = await pairKey(page);
      await ensureDrawerOpen(page, "left", combo);
      await page.focus("#stage .card[data-side=left] .swatch");
      await page.keyboard.press("t");
      await nextPair(page, pair);
      l = await log(base);
      check(combo.name, "T with a swatch focused records a tie", l.length === 3 && l[2].tie === true);
      pair = await pairKey(page);
      await page.keyboard.press("u");
      const restored = await nextPair(page, pair);
      l = await log(base);
      check(combo.name, "U appends a retraction and restores the pair", l.length === 4 && l[3].kind === "retract" && restored === `${l[2].left}~${l[2].right}`);
      await page.keyboard.press("a");
      pair = await nextPair(page, restored);
      check(combo.name, "A chooses left", (await log(base)).at(-1).winner === restored.split("~")[0]);

      // ---- Click voting ----
      await page.click("#legend [data-action=edge-right]");
      const after = await nextPair(page, pair);
      check(combo.name, "clicking Edge Right votes right", (await log(base)).at(-1).winner === pair.split("~")[1]);

      // ---- Swatch copy ----
      await ensureDrawerOpen(page, "left", combo);
      const hex = await page.$eval("#stage .card[data-side=left] .swatch .swatch-hex", (e) => e.textContent);
      await page.click("#stage .card[data-side=left] .swatch");
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      const label = await page.$eval("#stage .card[data-side=left] .swatch .swatch-hex", (e) => e.textContent);
      check(combo.name, "clicking a swatch copies its hex", copied === hex && label === "Copied", `${hex} → clipboard ${copied}`);

      // ---- Lightbox: opens, shows the full screenshot, swallows voting keys, Esc closes ----
      const before = (await log(base)).length;
      await ensureDrawerOpen(page, "right", combo);
      await page.click("#stage .card[data-side=right] .media-expand");
      await page.waitForFunction(() => { const i = document.querySelector("#lightbox[open] img"); return i && i.complete && i.naturalWidth > 0; });
      await page.keyboard.press("a");
      await page.waitForTimeout(200);
      check(combo.name, "lightbox opens on the full screenshot and voting keys do nothing while it is open", (await log(base)).length === before && (await pairKey(page)) === after);
      await page.click("#lightbox .media-tab[data-tab=motion]");
      const lbVideo = await page.waitForFunction(() => document.querySelector("#lightbox[open] video")?.readyState >= 2, null, { timeout: 8000 }).then(() => true).catch(() => false);
      check(combo.name, "lightbox switches to the motion clip, which plays", lbVideo);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
      check(combo.name, "Esc closes the lightbox", !(await page.$eval("#lightbox", (d) => d.open)));
      await page.keyboard.press("ArrowRight");
      await nextPair(page, after);
      check(combo.name, "→ votes again once the lightbox is closed", (await log(base)).length === before + 1);
    } else {
      // ---- Phone: tap voting through the conviction bar ----
      let pair = await pairKey(page);
      await page.tap("#legend [data-action=edge-right]");
      const next = await nextPair(page, pair);
      check(combo.name, "tapping Edge Right votes right", (await log(base)).at(-1)?.winner === pair.split("~")[1]);
      await page.tap("#legend [data-action=tie]");
      await nextPair(page, next);
      check(combo.name, "Tie from the conviction bar", (await log(base)).at(-1)?.tie === true);
      await ensureDrawerOpen(page, "left", combo);
      await page.tap("#stage .card[data-side=left] .media-expand");
      await page.waitForFunction(() => { const i = document.querySelector("#lightbox[open] img"); return i && i.complete && i.naturalWidth > 0; });
      await noteOverflow("lightbox");
      await page.tap("#lightbox .lightbox-close");
      await page.waitForTimeout(250);
      check(combo.name, "lightbox opens full-screen and closes", !(await page.$eval("#lightbox", (d) => d.open)));
    }
    await noteOverflow("after voting");

    // ---- Leaderboard: thumbnails for every company ----
    await page.goto(`${base}/leaderboard/companies/aesthetic`);
    await page.waitForSelector(".board tbody tr");
    await page.waitForFunction((n) => [...document.querySelectorAll(".item-thumb")].length === n && [...document.querySelectorAll(".item-thumb")].every((i) => i.complete && i.naturalWidth > 0), COMPANIES.size, { timeout: 8000 }).catch(() => {});
    const thumbs = await page.$$eval(".item-thumb", (els) => els.map((i) => i.naturalWidth));
    check(combo.name, `leaderboard: all ${COMPANIES.size} rows show their hero screenshot`, thumbs.length === COMPANIES.size && thumbs.every((w) => w > 0), JSON.stringify(thumbs));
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
