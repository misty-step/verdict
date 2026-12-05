#!/usr/bin/env node
// Brand-kit capture for the seeded Companies list.
//   node scripts/capture-brand-kits.mjs                 capture every company that has no complete kit yet
//   node scripts/capture-brand-kits.mjs --only warp     (re)capture just these slugs (comma-separated or repeated)
//   node scripts/capture-brand-kits.mjs --force         recapture every company (still one pass each)
//
// For each company this visits the real public brand site once, and writes to public/brand-kits/<slug>/:
//   hero-desktop.webp (1440×900), mid-desktop.webp (1440×900), hero-mobile.webp (390×844),
//   motion.mp4 (6 s scroll/hover clip, H.264 yuv420p +faststart, 960 px wide, ≤ 1 MB) and kit.json
//   (computed colour swatches with usage roles, and an h1/h2/body/code typography specimen).
//
// Rules this script keeps:
//   - Resumable: complete kits are skipped; a slug's files are replaced only after its new capture fully succeeds,
//     so a failed or timed-out run never wipes an earlier kit.
//   - One pass per company, 45 s hard budget per site. No retry loops.
//   - Anti-bot challenges (CAPTCHA, Cloudflare Turnstile, "verify you are human", 403/429/503) are never solved,
//     clicked, waited out or bypassed. A challenged root falls back ONCE to the company's seed URL from
//     seed/lists.json; if that is gated too, the kit records an honest `capture_note` and no media.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const OUT = join(root, "public", "brand-kits");
const PW = process.env.PLAYWRIGHT_CORE ?? (existsSync("/tmp/pw/node_modules/playwright-core/index.mjs") ? "/tmp/pw/node_modules/playwright-core/index.mjs" : "playwright-core");
const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
const SITE_BUDGET_MS = 45_000;
const CONCURRENCY = Number(process.env.KIT_CONCURRENCY ?? 2);
const MOTION_SECONDS = 6;
const MAX_MP4_BYTES = 1_000_000;
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };
const VIDEO = { width: 960, height: 600 }; // recorded at the delivery size: less encoder load while capturing
const MEDIA = ["hero-desktop.webp", "mid-desktop.webp", "hero-mobile.webp", "motion.mp4"];

// The real public brand site for each seeded company. The seed URL (docs/research page) is the single fallback.
const BRAND_SITES = {
  flexport: "https://www.flexport.com/",
  peregrine: "https://peregrine.io/",
  palantir: "https://www.palantir.com/",
  anthropic: "https://www.anthropic.com/",
  openai: "https://openai.com/",
  "google-deepmind": "https://deepmind.google/",
  warp: "https://www.warp.dev/",
  factory: "https://factory.ai/",
  "chai-discovery": "https://www.chaidiscovery.com/",
  superlogical: "https://www.superlogical.com/",
  slopcannon: "https://slop.cc",
};

const CHALLENGE_TITLE = /just a moment|attention required|access denied|verify(ing)? you are (a )?human|are you a robot|security check|captcha|request blocked|pardon our interruption/i;
const CHALLENGE_DOM = [
  'iframe[src*="challenges.cloudflare.com"]',
  'iframe[src*="captcha"]',
  "#challenge-form",
  "#challenge-running",
  ".cf-turnstile",
  ".g-recaptcha",
  ".h-captcha",
  "#px-captcha",
];

// ---------------------------------------------------------------------------------------------------------------
function args(argv) {
  const only = new Set();
  let force = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--only") for (const s of String(argv[++i] ?? "").split(",")) s && only.add(s.trim());
    else if (argv[i].startsWith("--only=")) for (const s of argv[i].slice(7).split(",")) s && only.add(s.trim());
    else if (argv[i] === "--force") force = true;
    else throw new Error(`unknown argument ${argv[i]} (use --only <slug>[,<slug>] or --force)`);
  }
  return { only, force };
}

const complete = (slug) => [...MEDIA, "kit.json"].every((f) => existsSync(join(OUT, slug, f)) && statSync(join(OUT, slug, f)).size > 0);

const ffmpeg = (...a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a], { stdio: ["ignore", "ignore", "pipe"] });

function toWebp(png, webp) {
  ffmpeg("-i", png, "-c:v", "libwebp", "-quality", "82", "-compression_level", "4", webp);
  rmSync(png, { force: true });
}

/** Trim the recording to the motion window and fit it under 1 MB: 960 px wide H.264, yuv420p, +faststart. */
function toMp4(webm, mp4, startSec) {
  for (const [crf, rate] of [[28, "1100k"], [33, "800k"], [38, "550k"]]) {
    ffmpeg(
      "-ss", startSec.toFixed(2), "-i", webm, "-t", String(MOTION_SECONDS),
      "-vf", "scale=960:-2:flags=lanczos,fps=25", "-c:v", "libx264", "-preset", "slow", "-crf", String(crf),
      "-maxrate", rate, "-bufsize", "1600k", "-pix_fmt", "yuv420p", "-profile:v", "high", "-movflags", "+faststart", "-an", mp4,
    );
    if (statSync(mp4).size <= MAX_MP4_BYTES) return;
  }
  throw new Error(`motion.mp4 still over ${MAX_MP4_BYTES} bytes`);
}

const withTimeout = (promise, ms, label) => {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: exceeded ${ms / 1000}s budget`)), ms); }),
  ]);
};

// ---------------------------------------------------------------------------------------------------------------
/** Is this response/page an anti-bot gate? Looks only; never interacts with the challenge. */
async function challenged(page, response) {
  const status = response?.status() ?? 0;
  if ([401, 403, 429, 503].includes(status)) return `HTTP ${status}`;
  const title = await page.title().catch(() => "");
  if (CHALLENGE_TITLE.test(title)) return `challenge page ("${title}")`;
  for (const sel of CHALLENGE_DOM) if (await page.$(sel).catch(() => null)) return `anti-bot widget (${sel})`;
  if (!status || status >= 400) return `HTTP ${status || "no response"}`;
  return null;
}

async function settle(page, { heroMedia = false } = {}) {
  await page.waitForLoadState("load", { timeout: 10_000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  // Wait for above-the-fold images to finish decoding.
  await page.waitForFunction(() => {
    const vh = innerHeight;
    const imgs = [...document.querySelectorAll("img")].filter((img) => {
      const r = img.getBoundingClientRect();
      return r.width > 16 && r.height > 16 && r.top < vh * 1.2 && r.bottom > 0;
    });
    return imgs.every((img) => img.complete && img.naturalWidth > 0);
  }, null, { timeout: 4_000 }).catch(() => {});
  if (heroMedia) {
    // Wait for any above-the-fold hero <video> to reach a decoded frame (or poster) and settle cleanly.
    await page.waitForFunction(() => {
      const vh = innerHeight;
      const vids = [...document.querySelectorAll("video")].filter((v) => {
        const r = v.getBoundingClientRect();
        return r.width > 80 && r.height > 80 && r.top < vh && r.bottom > 0;
      });
      if (!vids.length) return true;
      return vids.every((v) => {
        if (v.readyState >= 2 && v.videoWidth > 0) return v.paused || v.currentTime >= 1.2;
        return Boolean(v.poster);
      });
    }, null, { timeout: 6_000 }).catch(() => {});
    await page.waitForTimeout(2_500);
  } else {
    await page.waitForTimeout(900);
  }
}

/** Close an ordinary cookie/consent banner so it doesn't cover the hero. Never touches anti-bot widgets. */
async function dismissConsent(page) {
  const names = /^(accept( all)?( cookies)?|allow all( cookies)?|agree|i agree|got it|understood|i understand|ok(ay)?|reject( all)?( non-essential)?|decline|only necessary|necessary only)$/i;
  for (const frame of [page.mainFrame()]) {
    const button = frame.getByRole("button", { name: names }).first();
    if (await button.isVisible({ timeout: 300 }).catch(() => false)) {
      await button.click({ timeout: 1_000 }).catch(() => {});
      await page.waitForTimeout(400);
      return true;
    }
  }
  return false;
}

/** Visit the brand root; on an anti-bot gate, fall back once to the seed URL. */
async function open(page, brandUrl, seedUrl) {
  const visits = [];
  for (const url of [brandUrl, seedUrl].filter((u, i, a) => u && a.indexOf(u) === i)) {
    let response = null, error = null;
    try {
      response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 });
      await settle(page, { heroMedia: true });
    } catch (e) { error = e.message.split("\n")[0]; }
    const gate = error ? `navigation failed (${error})` : await challenged(page, response);
    visits.push({ url, status: response?.status() ?? null, gate });
    if (!gate) return { url, finalUrl: page.url(), status: response.status(), visits };
  }
  return { url: null, visits };
}

async function scrollToMid(page) {
  return page.evaluate(async () => {
    const vh = innerHeight;
    const doc = document.scrollingElement || document.documentElement;
    let el = doc;
    if (doc.scrollHeight <= vh + 40) {
      // Some sites scroll an inner container instead of the document.
      el = [...document.querySelectorAll("body *")]
        .filter((n) => n.scrollHeight > n.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(n).overflowY))
        .sort((a, b) => b.scrollHeight - a.scrollHeight)[0] ?? doc;
    }
    const max = el.scrollHeight - (el === doc ? vh : el.clientHeight);
    const target = Math.max(0, Math.min(max, Math.max(vh * 1.1, max * 0.42)));
    el.scrollTo({ top: target, behavior: "instant" });
    return Math.round(target);
  });
}

async function scrollToFooter(page, duration) {
  return page.locator("footer").evaluate(async (footer, duration) => {
    let container = footer.parentElement;
    while (container && !(container.scrollHeight > container.clientHeight && /auto|scroll/.test(getComputedStyle(container).overflowY))) {
      container = container.parentElement;
    }
    container ??= document.scrollingElement;
    const bottom = container === document.scrollingElement
      ? innerHeight
      : container.getBoundingClientRect().top + container.clientTop + container.clientHeight;
    const start = container.scrollTop;
    const end = start + footer.getBoundingClientRect().bottom - bottom;
    const started = performance.now();
    await new Promise((resolve) => {
      const step = (now) => {
        const progress = Math.min(1, (now - started) / duration);
        const eased = progress * progress * (3 - 2 * progress);
        container.scrollTo({ top: start + (end - start) * eased, behavior: "instant" });
        if (progress < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    return Math.round(container.scrollTop);
  }, duration);
}

// ---------------------------------------------------------------------------------------------------------------
// Runs in the page: computed colours by usage, and the typography specimen.
function extractTokens() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const cache = new Map();
  /** Any CSS colour (rgb, oklch, color(), hsl…) → [r,g,b,a] via the canvas. */
  const rgba = (css) => {
    if (!css || css === "transparent" || css === "none") return null;
    if (cache.has(css)) return cache.get(css);
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000";
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    const v = d[3] === 0 ? null : [d[0], d[1], d[2], d[3] / 255];
    cache.set(css, v);
    return v;
  };
  const hex = ([r, g, b]) => "#" + [r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");
  const over = (fg, bg) => fg[3] >= 0.999 ? fg : [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const sat = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx === 0 ? 0 : (mx - mn) / mx; };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  const vh = innerHeight, vw = innerWidth;
  const visible = (el, r = el.getBoundingClientRect()) => {
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > vh * 3 || r.right < 0 || r.left > vw) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
  };

  // Page background: html/body, else what is painted at the centre of the hero.
  let page = null;
  for (const el of [document.body, document.documentElement]) {
    const c = rgba(getComputedStyle(el).backgroundColor);
    if (c && c[3] > 0.5) { page = c; break; }
  }
  const painted = (x, y) => {
    for (const el of document.elementsFromPoint(x, y)) {
      const c = rgba(getComputedStyle(el).backgroundColor);
      if (c && c[3] > 0.5) return c;
    }
    return null;
  };
  page ??= painted(vw / 2, vh / 2) ?? [255, 255, 255, 1];
  const base = page.slice(0, 3);

  const bgs = new Map(), inks = new Map(), accents = new Map();
  const add = (map, rgb, w, role) => {
    const k = hex(rgb);
    const e = map.get(k) ?? { rgb, weight: 0, roles: new Map() };
    e.weight += w;
    e.roles.set(role, (e.roles.get(role) ?? 0) + w);
    map.set(k, e);
  };
  const all = [...document.querySelectorAll("body *")].slice(0, 6000);
  for (const el of all) {
    if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
    const r = el.getBoundingClientRect();
    if (!visible(el, r)) continue;
    const s = getComputedStyle(el);
    const area = Math.min(r.width, vw) * Math.min(r.height, vh);
    const bg = rgba(s.backgroundColor);
    if (bg && bg[3] > 0.3) {
      const solid = over(bg, base);
      add(bgs, solid, area, el.tagName.toLowerCase());
      const interactive = el.matches("a, button, [role=button], input[type=submit]");
      if (sat(solid) > 0.25 || interactive) add(accents, solid, interactive ? area * 4 + 4000 : area, interactive ? "button / CTA fill" : "fill");
    }
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join("");
    if (own.length) {
      const fg = rgba(s.color);
      if (fg) {
        const solid = over(fg, painted(r.left + 1, r.top + 1)?.slice(0, 3) ?? base);
        const w = own.length * parseFloat(s.fontSize);
        add(inks, solid, w, el.tagName.toLowerCase());
        if (el.closest("a, button") && sat(solid) > 0.25) add(accents, solid, w * 3, "link / interactive text");
        else if (sat(solid) > 0.35) add(accents, solid, w, "highlighted text");
      }
    }
    if (el.tagName.toLowerCase() === "svg" || el instanceof SVGElement) {
      for (const p of [s.fill, s.stroke]) {
        const c = rgba(p);
        if (c && c[3] > 0.5 && sat(c) > 0.3) add(accents, c.slice(0, 3), Math.min(area, 40000) * 0.3, "icon / illustration");
      }
    }
    for (const side of ["Top", "Bottom"]) {
      if (parseFloat(s[`border${side}Width`]) >= 1) {
        const c = rgba(s[`border${side}Color`]);
        if (c && c[3] > 0.3) add(bgs, over(c, base), r.width * 0.5, "hairline / border");
      }
    }
  }

  const ranked = (map) => [...map.entries()].map(([k, e]) => ({ hex: k, ...e })).sort((a, b) => b.weight - a.weight);
  const topRole = (e) => [...e.roles.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const swatches = [];
  const taken = [];
  const free = (rgb, min = 18) => taken.every((t) => dist(t, rgb) >= min);
  const push = (role, e, usage) => { swatches.push({ role, hex: e.hex, usage }); taken.push(e.rgb); };

  push("background", { hex: hex(base), rgb: base }, "page background");
  const surface = ranked(bgs).find((e) => free(e.rgb) && topRole(e) !== "hairline / border");
  if (surface) push("surface", surface, `panel / section fill (${topRole(surface)})`);
  const inkList = ranked(inks);
  const primary = inkList.find((e) => contrast(e.rgb, base) >= 3) ?? inkList[0];
  if (primary) push("ink-primary", primary, `primary text (${topRole(primary)}), ${contrast(primary.rgb, base).toFixed(1)}:1 on background`);
  const secondary = inkList.find((e) => e !== primary && free(e.rgb, 24));
  if (secondary) push("ink-secondary", secondary, `secondary / muted text (${topRole(secondary)}), ${contrast(secondary.rgb, base).toFixed(1)}:1 on background`);
  let n = 0;
  for (const e of ranked(accents)) {
    if (n >= 3) break;
    if (!free(e.rgb, 40)) continue;
    if (n > 0 && sat(e.rgb) < 0.2) continue; // after the first, only chromatic accents
    push(n === 0 ? "accent" : `accent-${n + 1}`, e, topRole(e));
    n++;
  }
  const border = ranked(bgs).find((e) => topRole(e) === "hairline / border" && free(e.rgb, 10));
  if (border) push("border", border, "hairline / divider");

  // Typography specimen.
  const spec = (el, how) => {
    if (!el) return null;
    const s = getComputedStyle(el);
    const lh = s.lineHeight === "normal" ? null : parseFloat(s.lineHeight);
    const size = parseFloat(s.fontSize);
    return {
      selector: how,
      family: s.fontFamily.split(",")[0].replace(/["']/g, "").trim(),
      stack: s.fontFamily,
      weight: Number(s.fontWeight) || s.fontWeight,
      style: s.fontStyle,
      size_px: Math.round(size * 100) / 100,
      line_height_px: lh === null ? null : Math.round(lh * 100) / 100,
      line_height: lh === null ? "normal" : Math.round((lh / size) * 100) / 100,
      letter_spacing: s.letterSpacing,
      text_transform: s.textTransform,
      color: (() => { const c = rgba(s.color); return c ? hex(over(c, base)) : null; })(),
      sample: (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
    };
  };
  const firstVisible = (sel) => [...document.querySelectorAll(sel)].find((el) => visible(el) && (el.innerText || "").trim().length > 1);
  const textEls = all.filter((el) => {
    const own = [...el.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim().length > 1);
    return own && visible(el);
  });
  const largest = [...textEls].sort((a, b) => parseFloat(getComputedStyle(b).fontSize) - parseFloat(getComputedStyle(a).fontSize));
  const h1 = firstVisible("h1");
  const h2 = firstVisible("h2");
  // Body: the paragraph style that carries the most running text (so a promo banner's <p> doesn't win).
  const paras = [...document.querySelectorAll("p, li")].filter((el) => visible(el) && (el.innerText || "").trim().length >= 30);
  const groups = new Map();
  for (const el of paras) {
    const s = getComputedStyle(el);
    const k = `${s.fontFamily}|${s.fontSize}|${s.fontWeight}`;
    const g = groups.get(k) ?? { el, chars: 0 };
    g.chars += (el.innerText || "").trim().length;
    groups.set(k, g);
  }
  const bodyEl = [...groups.values()].sort((a, b) => b.chars - a.chars)[0]?.el ?? firstVisible("p") ?? document.body;
  const mono = /mono|code|courier|consolas|menlo|monaco/i;
  const codeEl = firstVisible("pre, code, kbd, samp") ?? textEls.find((el) => mono.test(getComputedStyle(el).fontFamily));
  const typography = {
    h1: h1 ? spec(h1, "h1") : spec(largest[0], "largest display text (no visible h1)"),
    h2: h2 ? spec(h2, "h2") : spec(largest.find((el) => parseFloat(getComputedStyle(el).fontSize) < parseFloat(getComputedStyle(largest[0]).fontSize)), "second-largest display text (no visible h2)"),
    body: spec(bodyEl, bodyEl === document.body ? "body" : `${bodyEl.tagName.toLowerCase()} (most running text)`),
    code: codeEl ? spec(codeEl, codeEl.matches("pre, code, kbd, samp") ? codeEl.tagName.toLowerCase() : "monospace-styled text") : null,
  };
  const loaded = [...(document.fonts ?? [])].filter((f) => f.status === "loaded").map((f) => `${f.family.replace(/["']/g, "")} ${f.weight}${f.style === "normal" ? "" : " " + f.style}`);
  return {
    colors: swatches,
    typography,
    fonts_loaded: [...new Set(loaded)].slice(0, 24),
    color_scheme: getComputedStyle(document.documentElement).colorScheme || "normal",
    theme: lum(base) < 0.2 ? "dark" : "light",
    page_title: document.title,
  };
}

// ---------------------------------------------------------------------------------------------------------------
async function captureOne(browser, item) {
  const slug = item.id;
  const captureFooter = slug === "slopcannon";
  const t = Date.now();
  const mark = (label) => process.env.KIT_DEBUG && console.log(`  ${slug} ${((Date.now() - t) / 1000).toFixed(1)}s ${label}`);
  const brandUrl = BRAND_SITES[slug] ?? item.url;
  const work = mkdtempSync(join(tmpdir(), `kit-${slug}-`));
  const contexts = [];
  const started = Date.now();
  try {
    const run = async () => {
      // Desktop: hero, tokens, 6 s motion, mid-page.
      const desk = await browser.newContext({ viewport: DESKTOP, deviceScaleFactor: 1, recordVideo: { dir: work, size: VIDEO }, locale: "en-US", colorScheme: "light" });
      contexts.push(desk);
      const page = await desk.newPage();
      const videoT0 = Date.now();
      const nav = await open(page, brandUrl, item.url);
      mark("opened");
      if (!nav.url) return { gated: nav.visits };
      await dismissConsent(page);
      await page.evaluate(() => scrollTo(0, 0));
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(work, "hero-desktop.png") });
      mark("hero shot");
      const tokens = await page.evaluate(extractTokens);
      mark("tokens");

      // Motion: hover the first visible call to action, then a smooth wheel scroll down the page.
      const motionStart = (Date.now() - videoT0) / 1000;
      const cta = await page.evaluateHandle(() => [...document.querySelectorAll("main a, main button, header a, a, button")]
        .find((el) => { const r = el.getBoundingClientRect(); return r.top > 60 && r.bottom < innerHeight - 20 && r.width > 40 && r.height > 20; }) ?? null);
      const box = await cta.asElement()?.boundingBox().catch(() => null);
      await page.mouse.move(DESKTOP.width / 2, DESKTOP.height / 2);
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      await page.waitForTimeout(700);
      await page.mouse.move(DESKTOP.width * 0.62, DESKTOP.height * 0.55, { steps: 8 });
      // Deadline-based so a slow machine shortens the scroll instead of stretching the capture past its budget.
      const motionEnd = videoT0 + motionStart * 1000 + MOTION_SECONDS * 1000;
      let footerY;
      if (captureFooter) {
        footerY = await scrollToFooter(page, 3_600);
      } else {
        while (Date.now() < motionEnd - 250) {
          await page.mouse.wheel(0, 26);
          await page.waitForTimeout(45);
        }
      }
      if (Date.now() < motionEnd + 200) await page.waitForTimeout(motionEnd + 200 - Date.now());

      mark("motion");
      const midY = footerY ?? await scrollToMid(page);
      if (captureFooter) await page.locator("footer img").evaluate((img) => img.decode());
      await page.waitForTimeout(900);
      await dismissConsent(page); // some banners only appear after the first scroll
      await page.screenshot({ path: join(work, "mid-desktop.png") });
      const video = page.video();
      await desk.close();
      const webm = await video.path();
      mark("desktop closed");

      // Mobile hero on the same URL the desktop pass used (no extra fallbacks).
      const mob = await browser.newContext({ viewport: MOBILE, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: "en-US", colorScheme: "light",
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
      contexts.push(mob);
      const mpage = await mob.newPage();
      let mobileNote = null;
      try {
        const res = await mpage.goto(nav.finalUrl, { waitUntil: "domcontentloaded", timeout: 12_000 });
        await settle(mpage, { heroMedia: true });
        const gate = await challenged(mpage, res);
        if (gate) mobileNote = `mobile view gated (${gate}); not bypassed`;
        else await dismissConsent(mpage);
      } catch (e) { mobileNote = `mobile navigation: ${e.message.split("\n")[0]}`; }
      if (!mobileNote) await mpage.screenshot({ path: join(work, "hero-mobile.png") });
      await mob.close();
      mark("mobile");
      return { nav, tokens, webm, motionStart, midY, mobileNote };
    };

    const r = await withTimeout(run(), SITE_BUDGET_MS, slug);
    const capturedAt = new Date().toISOString();
    const dir = join(OUT, slug);
    if (r.gated) {
      const note = `Not captured: ${r.gated.map((v) => `${v.url} → ${v.gate}`).join("; ")}. Challenges are never solved or bypassed.`;
      // Record the gate honestly, but never overwrite an earlier successful kit.
      if (!complete(slug)) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "kit.json"), JSON.stringify({ slug, title: item.title, captured_at: capturedAt, source: { brand_url: brandUrl, seed_url: item.url, visits: r.gated }, capture_note: note, assets: {}, colors: [], typography: {} }, null, 2) + "\n");
      }
      return { slug, ok: false, note };
    }
    if (r.mobileNote) throw new Error(r.mobileNote);

    toWebp(join(work, "hero-desktop.png"), join(work, "hero-desktop.webp"));
    toWebp(join(work, "mid-desktop.png"), join(work, "mid-desktop.webp"));
    toWebp(join(work, "hero-mobile.png"), join(work, "hero-mobile.webp"));
    toMp4(r.webm, join(work, "motion.mp4"), Math.max(0, r.motionStart));

    const fallback = r.nav.url !== brandUrl;
    const notes = [];
    if (fallback) notes.push(`Brand root ${brandUrl} was gated (${r.nav.visits[0].gate}); captured the public seed URL instead. The challenge was not solved or bypassed.`);
    if (!r.tokens.typography.code) notes.push("No code/pre or monospace text on the captured page, so the code specimen is empty.");
    if (!r.tokens.typography.h1 || r.tokens.typography.h1.selector !== "h1") notes.push("No visible h1; the display specimen is the largest visible text.");
    if (captureFooter) notes.push("The second desktop still shows the illustrated footer.");
    if (r.midY === 0) notes.push("The desktop page fits a single viewport (nothing to scroll), so the mid-page shot is the same view a moment later and the motion clip shows the page's own animation.");
    const kit = {
      slug,
      title: item.title,
      captured_at: capturedAt,
      source: { url: r.nav.url, final_url: r.nav.finalUrl, status: r.nav.status, brand_url: brandUrl, seed_url: item.url, used_fallback: fallback, page_title: r.tokens.page_title },
      capture_note: notes.join(" ") || null,
      theme: r.tokens.theme,
      assets: Object.fromEntries(MEDIA.map((f) => [f.replace(/\.\w+$/, "").replace(/-/g, "_"), `/brand-kits/${slug}/${f}`])),
      viewports: { desktop: DESKTOP, mobile: MOBILE, mid_scroll_y: r.midY, motion: { seconds: MOTION_SECONDS, width: 960, codec: "h264", pix_fmt: "yuv420p" } },
      colors: r.tokens.colors,
      typography: r.tokens.typography,
      fonts_loaded: r.tokens.fonts_loaded,
    };
    writeFileSync(join(work, "kit.json"), JSON.stringify(kit, null, 2) + "\n");

    // Commit: move the finished files over the old kit only now that everything succeeded.
    mkdirSync(dir, { recursive: true });
    for (const f of [...MEDIA, "kit.json"]) renameSync(join(work, f), join(dir, f));
    return { slug, ok: true, note: kit.capture_note, seconds: ((Date.now() - started) / 1000).toFixed(1), mp4: statSync(join(dir, "motion.mp4")).size };
  } catch (e) {
    return { slug, ok: false, note: `capture failed, earlier kit (if any) kept: ${e.message.split("\n")[0]}` };
  } finally {
    await Promise.all(contexts.map((c) => c.close().catch(() => {})));
    rmSync(work, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------------------------
async function main() {
  const { only, force } = args(process.argv.slice(2));
  const seed = JSON.parse(readFileSync(join(root, "seed", "lists.json"), "utf8"));
  const companies = seed.lists.find((l) => l.id === "companies").items;
  for (const slug of only) if (!companies.some((c) => c.id === slug)) throw new Error(`--only ${slug}: not a seeded company (${companies.map((c) => c.id).join(", ")})`);
  const todo = companies.filter((c) => (only.size ? only.has(c.id) : force || !complete(c.id)));
  const skipped = companies.filter((c) => !todo.includes(c) && complete(c.id)).map((c) => c.id);
  if (skipped.length) console.log(`skip (already captured): ${skipped.join(", ")}`);
  if (!todo.length) { console.log("nothing to capture"); return; }

  const { chromium } = await import(PW);
  const headless = !process.env.DISPLAY;
  const browser = await chromium.launch({ executablePath: CHROME, headless, args: ["--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--mute-audio"] });
  mkdirSync(OUT, { recursive: true });
  const t0 = Date.now();
  const results = [];
  const queue = [...todo];
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (let item; (item = queue.shift()); ) {
      console.log(`→ ${item.id}`);
      const r = await captureOne(browser, item);
      results.push(r);
      console.log(`${r.ok ? "✓" : "✗"} ${r.slug}${r.seconds ? ` ${r.seconds}s` : ""}${r.mp4 ? ` mp4=${(r.mp4 / 1024).toFixed(0)}KB` : ""}${r.note ? ` — ${r.note}` : ""}`);
    }
  }));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s: ${results.length - failed.length} captured, ${failed.length} not captured`);
  process.exitCode = failed.length ? 1 : 0;
}

await main();
