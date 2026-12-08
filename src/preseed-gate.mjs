import { existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright-core";

const sizes = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } };
const types = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif",
  ".wasm": "application/wasm", ".woff2": "font/woff2",
};

async function serveDirectory(path) {
  const root = await realpath(path);
  if (!(await stat(root)).isDirectory()) throw new Error("Provide an HTTP(S) URL or a directory containing index.html.");
  const server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      const file = await realpath(resolve(root, `.${pathname}${pathname.endsWith("/") ? "index.html" : ""}`));
      if (!file.startsWith(root === sep ? sep : root + sep)) throw new Error("Outside preview directory");
      const content = await readFile(file);
      res.writeHead(200, { "Content-Type": types[extname(file).toLowerCase()] ?? "application/octet-stream" });
      res.end(content);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", ready);
  });
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((done) => server.close(done)) };
}

async function snapshot(page) {
  return page.evaluate(() => [
    document.body?.outerHTML,
    [...document.querySelectorAll("input, select, textarea")].map((element) => [element.value, element.checked]),
    [...document.querySelectorAll("canvas")].map((canvas) => {
      try { return canvas.toDataURL(); } catch { return null; }
    }),
  ].map((value) => JSON.stringify(value)));
}

async function inspect(page, origin, requireSelfHostedImages) {
  return page.evaluate(async ({ origin, requireSelfHostedImages }) => {
    await Promise.race([
      Promise.allSettled([...document.images].map((img) => {
        if (img.loading === "lazy") img.loading = "eager";
        return img.decode();
      })),
      new Promise((done) => setTimeout(done, 1500)),
    ]);
    const images = [...document.images];
    const broken = images.filter((img) => !img.complete || img.naturalWidth === 0)
      .map((img) => img.currentSrc || img.getAttribute("src") || "<missing src>");
    const external = requireSelfHostedImages ? images.flatMap((img) => {
      const src = img.currentSrc || img.src;
      const url = URL.canParse(src) ? new URL(src) : null;
      return url && /^https?:$/.test(url.protocol) && url.origin !== origin ? [src] : [];
    }) : [];
    const root = document.documentElement;
    return {
      images: images.length, broken, external,
      text: (document.body?.getClientRects().length ? document.body.innerText : "").replace(/\s+/g, " ").trim().length,
      overflow: Math.max(0, root.scrollWidth - root.clientWidth),
    };
  }, { origin, requireSelfHostedImages });
}

/** Run Chrome against a preview and return an ingest-ready structured report. */
export async function checkPlayability(target, { requireSelfHostedImages = false, executablePath, headless = false } = {}) {
  const local = /^https?:\/\//i.test(target) ? null : await serveDirectory(target);
  const url = local?.url ?? target;
  let browser;
  const report = {
    passed: false, checked_at: null, images_checked: 0, broken_images: 0,
    console_errors: 0, page_errors: 0, interactive_checks_passed: 0,
    desktop_overflow_px: 0, mobile_overflow_px: 0, details: [],
  };
  try {
    const binary = executablePath ?? process.env.CHROME_BIN ??
      ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(existsSync);
    browser = await chromium.launch({ executablePath: binary, headless });
    for (const [name, viewport] of Object.entries(sizes)) {
      const page = await browser.newPage({ viewport, isMobile: name === "mobile", hasTouch: name === "mobile",
        acceptDownloads: false, serviceWorkers: "block" });
      page.setDefaultTimeout(2500);
      const issue = (message) => report.details.push(`${name}: ${message}`);
      page.on("console", (event) => {
        if (event.type() !== "error") return;
        report.console_errors++;
        issue(`console.error: ${event.text()}`);
      });
      page.on("pageerror", (error) => {
        report.page_errors++;
        issue(`pageerror: ${error.message}`);
      });
      const imageRedirects = new Set();
      page.on("request", (request) => {
        if (request.resourceType() === "image" && request.redirectedFrom()) imageRedirects.add(request.url());
      });
      try {
        const response = await page.goto(url, { waitUntil: "load", timeout: 15000 });
        if (!response?.ok()) throw new Error(`preview returned HTTP ${response?.status()}`);
        const origin = new URL(url).origin;
        const initial = await inspect(page, origin, requireSelfHostedImages);
        const account = (result) => {
          report[`${name}_overflow_px`] = Math.max(report[`${name}_overflow_px`], result.overflow);
          if (result.text < 40) issue(`visible text has ${result.text} characters (minimum 40)`);
          if (name === "desktop" && result.overflow) issue(`horizontal overflow of ${result.overflow}px`);
          for (const src of result.broken) issue(`broken image: ${src}`);
          for (const src of result.external) issue(`external image: ${src}`);
        };
        account(initial);

        // Stay in the preview. Skip links, form submissions, uploads, and explicitly destructive actions.
        await page.route("**/*", (route) => {
          const request = route.request();
          return request.isNavigationRequest() || !["GET", "HEAD"].includes(request.method())
            ? route.abort() : route.continue();
        });
        const controls = await page.locator(
          'button:visible, [role="tab"]:visible, input:visible, [data-action]:visible'
        ).elementHandles();
        let checked = 0;
        let changed = false;
        let maxImages = initial.images;
        let broken = initial.broken.length;
        for (const control of controls) {
          if (checked === 5) break;
          const safe = await control.evaluate((element) => {
            if (element.matches(":disabled, [aria-disabled=true]") || element.closest("a[href], [download]")) return false;
            if (element.form && ["submit", "image"].includes(element.type)) return false;
            if (element.matches('input[type="file"], input[type="password"], input[type="hidden"]')) return false;
            return !/\b(delete|remove|purchase|buy|checkout|send|submit|sign out|log out)\b/i.test(
              [element.innerText, element.getAttribute("aria-label"), element.getAttribute("data-action"), element.value].join(" "));
          });
          if (!safe) continue;
          checked++;
          const earlier = await snapshot(page);
          await page.waitForTimeout(100);
          const before = await snapshot(page);
          try {
            await control.click({ timeout: 1200 });
            await page.waitForTimeout(250);
            const after = await snapshot(page);
            if (after.some((value, i) => earlier[i] === before[i] && value !== before[i])) changed = true;
          } catch {
            // Other controls may remain usable after a control detaches or is obstructed.
          }
          const result = await inspect(page, origin, requireSelfHostedImages);
          account(result);
          maxImages = Math.max(maxImages, result.images);
          broken = Math.max(broken, result.broken.length);
        }
        if (changed) report.interactive_checks_passed++;
        else issue(checked ? "no tested control changed DOM or state" : "no safe interactive control found");
        report.images_checked += maxImages;
        report.broken_images += broken;
        if (requireSelfHostedImages) {
          for (const src of imageRedirects) if (new URL(src).origin !== origin) issue(`external image redirect: ${src}`);
        }
      } catch (error) {
        issue(error.message);
      } finally {
        await page.close();
      }
    }
    report.checked_at = new Date().toISOString();
    report.passed = report.details.length === 0;
    return report;
  } finally {
    await browser?.close();
    await local?.close();
  }
}
