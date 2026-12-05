#!/usr/bin/env node
// Headed Chrome walkthrough of Verdict at 1440×900 and 390×844, light and dark, against a fresh local server.
//   DISPLAY=:0 node scripts/verify-browser.mjs [--headless] [--keep-open]
// Each run starts its own dev server on an in-memory D1 (node:sqlite), so it is deterministic and needs no network.
// Screenshots and a JSON report land in artifacts/browser/. Exit code 1 on any failed check.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startServer } from "../src/dev-server.mjs";
import { SEED_LISTS } from "../src/seed.mjs";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const OUT = join(root, "artifacts", "browser");
mkdirSync(OUT, { recursive: true });
const headless = process.argv.includes("--headless");

const COMBOS = [
  { name: "desktop-light", viewport: { width: 1440, height: 900 }, scheme: "light", touch: false },
  { name: "desktop-dark", viewport: { width: 1440, height: 900 }, scheme: "dark", touch: false },
  { name: "phone-light", viewport: { width: 390, height: 844 }, scheme: "light", touch: true },
  { name: "phone-dark", viewport: { width: 390, height: 844 }, scheme: "dark", touch: true },
];
const SWEEP = [320, 360, 390, 414, 600, 759, 760, 1024, 1280, 1440, 1920];
const COMPANY_COUNT = SEED_LISTS.lists.find((list) => list.id === "companies").items.length;

const results = [];
let failures = 0;

function check(combo, name, ok, detail = "") {
  results.push({ combo, name, ok: Boolean(ok), detail });
  if (!ok) failures++;
  console.log(`${ok ? "  ✔" : "  ✖"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function pairKey(page) {
  return page.evaluate(() => [...document.querySelectorAll("#stage .card")].map((c) => c.dataset.item).join("~"));
}

/** Wait for a different pair to be on screen and its keys to open (they open ~100 ms after it appears). */
async function nextPair(page, prev) {
  await page.waitForFunction((p) => {
    const cards = [...document.querySelectorAll("#stage .card")];
    return cards.length === 2 && cards.map((c) => c.dataset.item).join("~") !== p;
  }, prev, { timeout: 5000 });
  await page.waitForTimeout(260);
  return pairKey(page);
}

async function voteCount(base) {
  const text = await (await fetch(`${base}/api/lists/companies/votes.jsonl`)).text();
  return text.trim() ? text.trim().split("\n").length : 0;
}

async function overflow(page) {
  return page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth);
}

/** Visible interactive elements smaller than `min` (labels stand in for the inputs they wrap). */
async function smallTargets(page, min = 44) {
  return page.evaluate((min) => {
    const sel = "a[href], button, select, input:not([type=hidden]), textarea, [role=button], summary";
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (el.closest(".visually-hidden, .skip-link, [hidden], [inert], dialog:not([open])")) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
      const target = el.matches("input[type=checkbox], input[type=radio]") ? el.closest("label") ?? el : el;
      const r = target.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (r.width < min - 0.5 || r.height < min - 0.5) out.push(`${el.tagName.toLowerCase()}${el.className ? "." + String(el.className).split(" ")[0] : ""} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 24)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return out;
  }, min);
}

async function fontsLoaded(page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const faces = [...document.fonts];
    const fam = (f) => f.family.replace(/["']/g, "");
    const families = ["Instrument Serif", "IBM Plex Sans", "IBM Plex Mono"];
    return {
      loaded: Object.fromEntries(families.map((f) => [f, faces.some((x) => fam(x) === f && x.status === "loaded")])),
      errors: faces.filter((x) => x.status === "error").map((x) => `${fam(x)} ${x.weight}`),
      others: [...new Set(faces.map(fam))].filter((f) => !families.includes(f)),
    };
  });
}

async function shot(page, combo, label) {
  await page.screenshot({ path: join(OUT, `${combo.name}-${label}.png`) });
}

/** Choose a side, by key on desktop and by tapping on a phone. */
async function judge(page, combo, how) {
  const keys = { left: "ArrowLeft", right: "ArrowRight", tie: "t", left2: "a", right2: "b", tie2: "=", undo: "u", skip: " " };
  if (!combo.touch) return page.keyboard.press(keys[how]);
  // A brand-kit dossier is chosen with its Choose button; a plain card is itself the button.
  const target = async (side) => ((await page.$(`#stage .card[data-side=${side}] .choose`)) ? `#stage .card[data-side=${side}] .choose` : `#stage .card[data-side=${side}]`);
  if (how.startsWith("left")) return page.tap(await target("left"));
  if (how.startsWith("right")) return page.tap(await target("right"));
  return page.tap(`.thumb-bar [data-action=${how.replace(/2$/, "")}]`);
}

async function openView(page, combo, view) {
  if (combo.touch) {
    await page.tap("#menu-toggle");
    await page.tap(`#menu-sheet [data-view=${view}]`);
  } else {
    await page.click(`#primary-nav [data-view=${view}]`);
  }
}

async function run(browser, combo) {
  console.log(`\n${combo.name} (${combo.viewport.width}×${combo.viewport.height}, ${combo.scheme})`);
  const server = await startServer({ port: 0, dbPath: ":memory:" });
  const base = server.url;
  const context = await browser.newContext({
    viewport: combo.viewport, colorScheme: combo.scheme, hasTouch: combo.touch, isMobile: combo.touch,
    deviceScaleFactor: combo.touch ? 2 : 1, acceptDownloads: true,
  });
  const page = await context.newPage();
  const problems = { console: [], csp: [], http: [], failed: [], foreign: [] };
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") problems.console.push(m.text()); });
  page.on("pageerror", (e) => problems.console.push(`pageerror: ${e.message}`));
  page.on("requestfailed", (r) => problems.failed.push(`${r.url()} ${r.failure()?.errorText}`));
  page.on("request", (r) => { if (!r.url().startsWith(base) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) problems.foreign.push(r.url()); });
  page.on("response", (r) => { if (r.status() >= 400) problems.http.push(`${r.status()} ${r.url()}`); });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });

  try {
    // ---- Judging screen ----
    await page.goto(base + "/app");
    await page.waitForSelector("#stage .card");
    check(combo.name, "opens on judging: Admired companies, Aesthetic craft", page.url().endsWith("/app"), page.url());
    const question = await page.textContent("#question");
    check(combo.name, "sharpened lens question shown", question === "Which company's aesthetic craft — typography, visual restraint, motion, and surface polish — would you rather study?", question);
    const switcherTabs = await page.$$eval("#list-switcher .list-tab", (els) => els.map((e) => e.dataset.listTab));
    check(combo.name, "prominent all-lists switcher bar shows all 3 lists", switcherTabs.join(",") === "companies,names,references", switcherTabs.join(","));
    const crumb = await page.textContent("#crumb-list");
    check(combo.name, "bar names the list", crumb === "Admired companies", crumb);
    await page.waitForTimeout(400);
    await shot(page, combo, "1-judge");

    const fonts = await fontsLoaded(page);
    check(combo.name, "Instrument Serif, IBM Plex Sans and IBM Plex Mono loaded, self-hosted", Object.values(fonts.loaded).every(Boolean) && !fonts.errors.length && !fonts.others.length, JSON.stringify(fonts));

    const blind = await page.evaluate(() => document.querySelector("main").innerText);
    check(combo.name, "judging screen is blind: no rating, rank or record", !/\b1[3-7]\d\d\.\d\b|rating|\brank\b|\d+–\d+–\d+/i.test(blind));

    const cards = await page.$$eval("#stage .card", (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, title: getComputedStyle(e.querySelector(".card-title")) }; }).map(({ x, y, w, h, title }) => ({ x, y, w, h, size: title.fontSize, family: title.fontFamily })));
    if (combo.touch) {
      check(combo.name, "phone: cards stack, 366px wide at 390px", cards[0].y < cards[1].y && Math.round(cards[0].w) === 366 && Math.round(cards[1].w) === 366, JSON.stringify(cards.map((c) => [Math.round(c.w), Math.round(c.h)])));
      check(combo.name, "phone: serif titles at 28px", cards.every((c) => c.size === "28px" && c.family.startsWith('"Instrument Serif"')));
      const dossiers = await page.$$eval("#stage .dossier", (els) => els.map((e) => [e.querySelectorAll(".media-tab").length, e.querySelectorAll(".swatch").length, e.querySelectorAll(".spec-row").length]));
      check(combo.name, "phone: companies show stacked brand-kit dossiers with progressive disclosure (media, palette, type)", dossiers.length === 2 && dossiers.every(([t, s, r]) => t === 4 && s >= 2 && r >= 3), JSON.stringify(dossiers));
      const bar = await page.$eval(".thumb-bar", (e) => { const r = e.getBoundingClientRect(); return { bottom: r.bottom, buttons: [...e.querySelectorAll("button")].map((b) => [b.textContent, Math.round(b.getBoundingClientRect().height)]) }; });
      check(combo.name, "phone: thumb bar pinned at the bottom with 48px Undo · Tie · Note · Skip", Math.round(bar.bottom) === combo.viewport.height && bar.buttons.every(([, h]) => h >= 48) && bar.buttons.map(([t]) => t).join() === "Undo,Tie,Note,Skip", JSON.stringify(bar));
      // Dossiers are too rich for one phone screen: they stack and scroll, and the last one clears the pinned thumb bar.
      const clears = await page.evaluate(() => { scrollTo(0, document.documentElement.scrollHeight); const b = document.querySelector("#stage .card[data-side=right]").getBoundingClientRect(); const t = document.querySelector(".thumb-bar").getBoundingClientRect(); const ok = b.bottom <= t.top; scrollTo(0, 0); return ok; });
      check(combo.name, "phone: scrolled to the end, the second dossier clears the thumb bar", clears);
    } else {
      check(combo.name, "desktop: two 584px cards side by side, 32px gutter", Math.round(cards[0].w) === 584 && Math.round(cards[1].w) === 584 && Math.round(cards[1].x - (cards[0].x + cards[0].w)) === 32 && cards[0].y === cards[1].y, JSON.stringify(cards.map((c) => [Math.round(c.x), Math.round(c.w)])));
      check(combo.name, "desktop: serif dossier titles at 30px, equal card heights", cards.every((c) => c.size === "30px" && c.family.startsWith('"Instrument Serif"')) && cards[0].h === cards[1].h, JSON.stringify(cards.map((c) => c.size)));
      const fits = await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.querySelector(".progress-line").getBoundingClientRect().bottom <= innerHeight);
      check(combo.name, "desktop: bar, question, cards, legend and progress fit in 900px (DSN-1)", fits);
      const barH = await page.$eval(".bar", (e) => e.getBoundingClientRect().height);
      check(combo.name, "desktop: 64px top bar", barH === 64, String(barH));
    }

    // Left
    let n0 = await voteCount(base);
    let pair = await pairKey(page);
    await judge(page, combo, "left");
    let after = await nextPair(page, pair);
    const ack = await page.textContent("#legend-ack");
    check(combo.name, "choose left: judgment saved, next pair shown, quiet confirmation", (await voteCount(base)) === n0 + 1 && /over .* · u to undo$/.test(ack), ack);

    // Right (alternate keys on desktop)
    pair = after;
    await judge(page, combo, combo.touch ? "right" : "right2");
    after = await nextPair(page, pair);
    let log = (await (await fetch(`${base}/api/lists/companies/votes.jsonl`)).text()).trim().split("\n").map(JSON.parse);
    check(combo.name, `choose right${combo.touch ? " (tap Choose)" : " (b key)"}: winner is the right-hand item`, log.at(-1).winner === pair.split("~")[1] && log.at(-1).left === pair.split("~")[0]);

    // Tie
    pair = after;
    await judge(page, combo, combo.touch ? "tie" : "tie");
    after = await nextPair(page, pair);
    log = (await (await fetch(`${base}/api/lists/companies/votes.jsonl`)).text()).trim().split("\n").map(JSON.parse);
    check(combo.name, "tie: recorded as a tie", log.at(-1).tie === true && log.length === n0 + 3);

    // Note: typing letters that are also shortcuts must not judge anything
    pair = after;
    const before = await voteCount(base);
    if (combo.touch) await page.tap(".thumb-bar [data-action=note]");
    else await page.keyboard.press("n");
    await page.waitForSelector("#note-input:focus");
    await page.keyboard.type("the type does the work at last");
    await page.keyboard.press("Enter");
    const staged = await page.textContent("#staged-note");
    check(combo.name, "note: staged under the question; typing a/l/t/u/n never fired a shortcut", staged === "Note: the type does the work at last" && (await voteCount(base)) === before && (await pairKey(page)) === pair, staged);
    const noteColor = await page.$eval("#staged-note", (e) => getComputedStyle(e).color);
    check(combo.name, "note: shown in the canonical muted colour", noteColor === (combo.scheme === "dark" ? "rgb(168, 162, 158)" : "rgb(68, 64, 60)"), noteColor);
    await page.waitForTimeout(150);
    await judge(page, combo, "right");
    after = await nextPair(page, pair);
    log = (await (await fetch(`${base}/api/lists/companies/votes.jsonl`)).text()).trim().split("\n").map(JSON.parse);
    check(combo.name, "note: carried by the next judgment, then cleared", log.at(-1).note === "the type does the work at last" && (await page.isHidden("#staged-note")));

    // Undo restores the exact pair, sides and note; the log only grows
    const judgedPair = pair;
    await judge(page, combo, "undo");
    const restored = await nextPair(page, after);
    const restoredNote = await page.textContent("#staged-note");
    log = (await (await fetch(`${base}/api/lists/companies/votes.jsonl`)).text()).trim().split("\n").map(JSON.parse);
    check(combo.name, "undo: same pair on the same sides, note restored", restored === judgedPair && restoredNote === "Note: the type does the work at last", `${restored} vs ${judgedPair}`);
    check(combo.name, "undo: appended a retract record; nothing erased", log.at(-1).kind === "retract" && log.at(-1).retracts === log.at(-2).seq && log.length === n0 + 5);
    // Judge it again (alternate keys), keeping the note
    await judge(page, combo, combo.touch ? "left" : "left2");
    after = await nextPair(page, restored);

    // Skip: a different pair, nothing recorded
    const countBeforeSkip = await voteCount(base);
    if (combo.touch) await page.tap(".thumb-bar [data-action=skip]");
    else await page.keyboard.press(" ");
    const skipped = await nextPair(page, after);
    check(combo.name, "skip: new pair, nothing written to the log", skipped !== after && (await voteCount(base)) === countBeforeSkip);

    // Holding a key casts one judgment, not a burst
    if (!combo.touch) {
      const c0 = await voteCount(base);
      await page.keyboard.down("ArrowLeft");
      for (let i = 0; i < 5; i++) await page.keyboard.down("ArrowLeft");
      await page.keyboard.up("ArrowLeft");
      await nextPair(page, skipped);
      await page.waitForTimeout(200);
      check(combo.name, "a held key casts exactly one judgment ([JUDGE-3])", (await voteCount(base)) === c0 + 1);
      await page.keyboard.press("?");
      check(combo.name, "? opens the keys sheet; Esc closes it", await page.isVisible("#keys-sheet"));
      await page.keyboard.press("Escape");
      await page.waitForTimeout(100);
      check(combo.name, "keys sheet closed", !(await page.isVisible("#keys-sheet")));
    }
    await shot(page, combo, "2-judged");

    // ---- Lens switch: Product model vs Way of working unmistakably distinct ----
    await page.selectOption("#lens-select", "product");
    await page.waitForURL("**/judge/companies/product");
    await page.waitForFunction(() => document.querySelector("#question").textContent === "Which company's product & business model — what they build, how value compounds, and how they win customers — do you admire more?");
    await page.waitForSelector("#stage .card");
    check(combo.name, "lens switcher: Product model sharpened question, judging resumes", true);
    pair = await pairKey(page);
    await page.waitForTimeout(260);
    await judge(page, combo, "left");
    await nextPair(page, pair);

    // Quick lens tab switch to Way of working
    if (combo.touch) await page.tap("#lens-tabs [data-lens-tab=work]");
    else await page.click("#lens-tabs [data-lens-tab=work]");
    await page.waitForURL("**/judge/companies/work");
    const workQ = await page.textContent("#question");
    check(combo.name, "lens tabs: Way of working question is distinct and unmistakable", workQ === "Which company's way of working — org craft, engineering velocity, team size, and operating culture — do you admire more?", workQ);

    // ---- Effortless all-lists switching from top switcher bar + URL query/hash support ----
    if (combo.touch) await page.tap('#list-switcher [data-list-tab="names"]');
    else await page.click('#list-switcher [data-list-tab="names"]');
    await page.waitForURL("**/judge/names/**");
    await page.waitForSelector("#stage .card");
    check(combo.name, "top list switcher: effortless switch to Misty Step naming atlas", (await page.textContent("#crumb-list")) === "Misty Step naming atlas");
    await page.goto(`${base}/app?list=references&lens=density`);
    await page.waitForURL("**/judge/references/density");
    check(combo.name, "URL query state (?list=references&lens=density) routes cleanly", (await page.textContent("#crumb-list")) === "Aesthetic references" && /density/i.test(await page.textContent("#question")));
    await page.goto(`${base}/judge/companies/aesthetic`);
    await page.waitForSelector("#stage .card");

    // ---- Lists: Companies → Names → Aesthetic references ----
    await openView(page, combo, "lists");
    await page.waitForSelector(".list-row");
    const titles = await page.$$eval(".list-title", (els) => els.map((e) => e.firstChild.textContent));
    check(combo.name, "lists: all three seed lists", titles.join("|") === "Admired companies|Misty Step naming atlas|Aesthetic references", titles.join("|"));
    await shot(page, combo, "3-lists");
    await page.click(".list-row:nth-child(2) .list-title");
    await page.waitForURL("**/judge/names/**");
    await page.waitForSelector("#stage .card");
    check(combo.name, "switch to Misty Step naming atlas", (await page.textContent("#crumb-list")) === "Misty Step naming atlas" && /name/i.test(await page.textContent("#question")));
    const origin = await page.textContent("#stage .card .card-source");
    check(combo.name, "names show their origin vein", /^(V\d+|Seed) · /.test(origin), origin);
    await page.waitForTimeout(260);
    pair = await pairKey(page);
    await judge(page, combo, "right");
    await nextPair(page, pair);
    await shot(page, combo, "4-names");

    await openView(page, combo, "lists");
    await page.waitForSelector(".list-row");
    await page.click(".list-row:nth-child(3) .list-title");
    await page.waitForURL("**/judge/references/**");
    await page.waitForSelector("#stage .card");
    check(combo.name, "switch to Aesthetic references", (await page.textContent("#crumb-list")) === "Aesthetic references");
    if (!combo.touch) {
      await page.waitForFunction(() => [...document.querySelectorAll(".card-preview img")].every((i) => i.complete), null, { timeout: 5000 }).catch(() => {});
      const imgs = await page.$$eval(".card-preview img", (els) => els.map((i) => i.naturalWidth));
      check(combo.name, "reference previews load from the Verdict origin", imgs.every((w) => w > 0), JSON.stringify(imgs));
    }
    await page.waitForTimeout(260);
    pair = await pairKey(page);
    await judge(page, combo, "tie");
    await nextPair(page, pair);
    await shot(page, combo, "5-references");

    // ---- Leaderboard ----
    await page.goto(`${base}/leaderboard/companies/aesthetic`);
    await page.waitForSelector(".board tbody tr");
    const rows = await page.$$eval(".board tbody tr", (trs) => trs.map((tr) => ({ title: tr.querySelector(".item-name").textContent, rating: Number(tr.querySelector(".num").textContent), band: tr.querySelector(".band-label").textContent, notes: [...tr.querySelectorAll(".item-notes li")].map((l) => l.textContent) })));
    const ratingFont = await page.$eval(".board .num", (e) => getComputedStyle(e).fontFamily);
    check(combo.name, `leaderboard: ${COMPANY_COUNT} companies with Elo ratings that moved`, rows.length === COMPANY_COUNT && rows[0].rating > 1500 && rows.at(-1).rating < 1500 && rows.every((r, i) => i === 0 || rows[i - 1].rating >= r.rating), rows.map((r) => `${r.title} ${r.rating}`).join(", "));
    check(combo.name, "leaderboard: ratings in IBM Plex Mono with confidence bands", ratingFont.startsWith('"IBM Plex Mono"') && rows.every((r) => ["uncalibrated", "settling", "settled"].includes(r.band)));
    check(combo.name, "leaderboard: the note shows on its items", rows.some((r) => r.notes.includes("the type does the work at last")));
    const summary = await page.innerText(".meta-line");
    const exported = (await (await fetch(`${base}/api/lists/companies/votes.jsonl`)).text()).trim().split("\n").map(JSON.parse);
    const retracted = new Set(exported.filter((r) => r.kind === "retract").map((r) => r.retracts));
    const liveAesthetic = exported.filter((r) => r.kind === "vote" && r.lens === "aesthetic" && !retracted.has(r.seq)).length;
    check(combo.name, "leaderboard: judgments counted from the live log (retraction excluded)", summary.includes(`${liveAesthetic} judgments`) && liveAesthetic === (combo.touch ? 4 : 5), `${liveAesthetic} live · ${summary.replace(/\s+/g, " ")}`);
    await shot(page, combo, "6-leaderboard");

    // Exports
    const dl = async (label) => {
      const [download] = await Promise.all([page.waitForEvent("download"), page.click(`a.button:has-text("${label}")`)]);
      const path = join(OUT, `${combo.name}-${download.suggestedFilename()}`);
      await download.saveAs(path);
      return readFileSync(path, "utf8");
    };
    const votesFile = await dl("Export votes.jsonl");
    const lines = votesFile.trim().split("\n").map(JSON.parse);
    check(combo.name, "export votes.jsonl: verdict.vote/v1, gap-free seq, retraction kept", lines.every((l, i) => l.schema === "verdict.vote/v1" && l.seq === i + 1) && lines.some((l) => l.kind === "retract") && lines.some((l) => l.note === "the type does the work at last"), `${lines.length} records`);
    if (!combo.touch) {
      const trial = (await dl("Export eval-trial/v1")).trim().split("\n").map(JSON.parse);
      check(combo.name, "export eval-trial/v1: two rows per live judgment", trial.length === 2 * liveAesthetic && trial.every((r) => r.schema === "eval-trial/v1"), `${trial.length} rows`);
      const deck = JSON.parse(await dl("Export elo/v1"));
      check(combo.name, "export elo/v1: a supercortex.elo/v1 deck", deck.schema === "supercortex.elo/v1" && deck.votes.length === liveAesthetic && deck.items.length === COMPANY_COUNT);
    }
    await page.selectOption("#lens-select", "product");
    await page.waitForURL("**/leaderboard/companies/product");
    await page.waitForFunction(() => /(^|\s)1 judgment(\s|$)/.test(document.querySelector(".meta-line")?.innerText ?? ""));
    check(combo.name, "leaderboard: per-lens switching (Product model has its own 1 judgment)", true);

    // ---- Import ----
    await openView(page, combo, "lists");
    await page.waitForSelector("#import-text");
    await page.fill("#import-text", "# Typefaces\n\n- **[Söhne](https://klim.co.nz/retail-fonts/soehne/)** — Klim's grotesk\n- **IBM Plex** — open, technical\n- **Instrument Serif** — condensed display serif\n");
    await page.fill("#import-lens-question", "Which face would you rather set a product in?");
    await page.click("#import-form button[type=submit]");
    await page.waitForSelector(".preview-row");
    const detected = await page.$$eval(".preview-row", (r) => r.length);
    await page.click(".preview-row:nth-child(3) label");
    const addLabel = await page.textContent(".preview .button.primary");
    check(combo.name, "import: preview detects items and the button states the count", detected === 3 && addLabel === "Add 2 items", `${detected} detected, "${addLabel}"`);
    await shot(page, combo, "7-import");
    await page.click(".preview .button.primary");
    await page.waitForSelector(".import-status a");
    const listTitles = await page.$$eval(".list-title", (els) => els.map((e) => e.firstChild.textContent));
    check(combo.name, "import: new list appears beside the seeds", listTitles.includes("Typefaces"));
    await page.click(".import-status a");
    await page.waitForURL("**/judge/typefaces/**");
    await page.waitForSelector("#stage .card");
    check(combo.name, "import: judging the new list with its own question", (await page.textContent("#question")) === "Which face would you rather set a product in?");

    // ---- Explicit themes and return to System ----
    const themeOf = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim());
    const selectTheme = async (value) => {
      if (combo.touch && await page.isHidden("#menu-sheet")) await page.tap("#menu-toggle");
      await page.selectOption(combo.touch ? "#menu-theme" : "#theme-toggle", value);
      await page.waitForTimeout(300);
    };
    const start = await themeOf();
    const opposite = combo.scheme === "dark" ? "light" : "dark";
    await selectTheme(opposite);
    const flipped = await themeOf();
    const override = await page.evaluate(() => [document.documentElement.dataset.theme ?? null, localStorage.getItem("verdict.theme")]);
    check(combo.name, "theme toggle flips the theme on the first press and remembers it", flipped !== start && override[0] === opposite && override[1] === opposite, `${start} → ${flipped} ${JSON.stringify(override)}`);
    await shot(page, combo, "8-theme-flipped");
    await selectTheme("system");
    if (combo.touch) await page.tap("#menu-toggle");
    const back = await themeOf();
    const cleared = await page.evaluate(() => [document.documentElement.dataset.theme ?? null, localStorage.getItem("verdict.theme")]);
    check(combo.name, "flipping back returns to following the system theme", back === start && cleared[0] === null && cleared[1] === null, `${back} ${JSON.stringify(cleared)}`);

    // ---- Layout: overflow and touch targets on every screen ----
    const screens = ["/judge/companies/aesthetic", "/leaderboard/companies/aesthetic", "/lists"];
    for (const path of screens) {
      await page.goto(base + path);
      await page.waitForSelector(path === "/lists" ? ".list-row" : path.startsWith("/leaderboard") ? ".board" : "#stage .card");
      await page.waitForTimeout(250);
      const ov = await overflow(page);
      check(combo.name, `0px horizontal overflow on ${path}`, ov <= 0, `${ov}px`);
      if (combo.touch) {
        const small = await smallTargets(page, 44);
        check(combo.name, `touch targets ≥ 44px on ${path}`, small.length === 0, small.join("; "));
        if (path.startsWith("/judge")) {
          const primary = await page.$$eval("#stage .choose, .thumb-bar button", (els) => els.map((e) => Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height)));
          check(combo.name, "primary targets (Choose buttons, thumb bar) ≥ 48px", primary.length === 6 && primary.every((x) => x >= 48), JSON.stringify(primary.map(Math.round)));
        }
      }
    }
    if (combo.name === "desktop-light" || combo.name === "phone-dark") {
      const bad = [];
      for (const w of SWEEP) {
        await page.setViewportSize({ width: w, height: combo.viewport.height });
        for (const path of screens) {
          await page.goto(base + path);
          await page.waitForSelector(path === "/lists" ? ".list-row" : path.startsWith("/leaderboard") ? ".board" : "#stage .card");
          await page.waitForTimeout(120);
          const ov = await overflow(page);
          if (ov > 0) bad.push(`${w}px ${path}: ${ov}px`);
        }
      }
      check(combo.name, `0px overflow at every width ${SWEEP[0]}–${SWEEP.at(-1)}px on every screen (DSN-2)`, bad.length === 0, bad.join("; "));
      await page.setViewportSize(combo.viewport);
    }
  } catch (err) {
    check(combo.name, "walkthrough completed", false, err.stack?.split("\n").slice(0, 3).join(" | "));
    await shot(page, combo, "error").catch(() => {});
  }

  problems.csp.push(...(await page.evaluate(() => window.__csp ?? []).catch(() => [])));
  check(combo.name, "zero console errors or warnings", problems.console.length === 0, problems.console.join(" | "));
  check(combo.name, "zero CSP violations", problems.csp.length === 0, problems.csp.join(" | "));
  check(combo.name, "zero 4xx/5xx responses", problems.http.length === 0, problems.http.join(" | "));
  check(combo.name, "zero failed requests", problems.failed.length === 0, problems.failed.join(" | "));
  check(combo.name, "every request went to the Verdict origin (EDGE-2)", problems.foreign.length === 0, problems.foreign.join(" | "));
  await context.close();
  await server.close();
}

async function reducedMotion(browser) {
  const name = "reduced-motion";
  console.log(`\n${name} (1440×900, prefers-reduced-motion: reduce)`);
  const server = await startServer({ port: 0, dbPath: ":memory:" });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto(server.url + "/app");
  await page.waitForSelector("#stage .card");
  await page.waitForTimeout(200);
  const anim = await page.$eval("#stage .card", (e) => getComputedStyle(e).animationName);
  check(name, "cards crossfade instead of sliding", anim === "crossfade", anim);
  const pair = await pairKey(page);
  await page.keyboard.press("ArrowRight");
  const next = await nextPair(page, pair);
  check(name, "judging still works with reduced motion", next !== pair);
  await context.close();
  await server.close();
}

const browser = await chromium.launch({ channel: "chrome", headless, args: ["--no-first-run", "--no-default-browser-check"] });
try {
  for (const combo of COMBOS) await run(browser, combo);
  await reducedMotion(browser);
} finally {
  await browser.close();
}

const passed = results.filter((r) => r.ok).length;
writeFileSync(join(OUT, "report.json"), JSON.stringify({ at: new Date().toISOString(), headless, passed, failed: failures, results }, null, 2) + "\n");
console.log(`\n${passed}/${results.length} checks passed${failures ? `, ${failures} failed` : ""} · screenshots and report in artifacts/browser/`);
process.exitCode = failures ? 1 : 0;
