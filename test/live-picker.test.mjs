import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { chromium } from "playwright-core";
import { startServer } from "../src/dev-server.mjs";
import { comparisonDetails } from "../src/judging-content.mjs";

test("comparison metadata exposes only safe human-readable fields", () => {
  assert.deepEqual(comparisonDetails({
    axis: "Navigation density",
    tradeoffs: ["Fewer links", "Claude Sonnet", "xhigh", "high", "Orchid Press", "Larger targets"],
    parent: "&#120;high",
  }, ["Orchid Press"]), {
    axis: "Navigation density",
    tradeoffs: ["Fewer links", "Larger targets"],
  });
  assert.deepEqual(comparisonDetails({ axis: { model: "Gemini" }, parent: "Quiet Harbor" }, []),
    { parent: "Quiet Harbor" });
});

test("Axes & Tradeoffs payload strips standalone GPT from every comparison field", () => {
  for (const value of ["vs GPT", "Bolder than GPT", "GPT"]) {
    assert.deepEqual(comparisonDetails({
      axis: value,
      parent: value,
      tradeoffs: ["Fewer links", value],
    }, []), { tradeoffs: ["Fewer links"] }, value);
  }
});

test("Chromium flips two interactive full-size prototypes instantly and exports a blind riff brief", async (t) => {
  const app = await startServer({ port: 0 });
  const fixtures = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end('<button onclick="this.textContent = Number(this.textContent) + 1">0</button>'
      + '<style>button {position:absolute;top:40%;left:30%;padding:20px}</style>');
  });
  t.after(async () => { await app.close(); await new Promise((resolve) => fixtures.close(resolve)); });
  await new Promise((resolve) => fixtures.listen(0, "127.0.0.1", resolve));
  const prototype = `http://127.0.0.1:${fixtures.address().port}`;
  const post = async (path, body) => {
    const response = await fetch(app.url + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status, 201, JSON.stringify(data));
    return data;
  };
  const makeDuel = () => post("/api/duels", {
    title: "Navigation density", varied_factor: "effort",
    arm_a_manifest: { builder_family: "anthropic", builder_model: "Claude Sonnet", factors: { effort: "high" },
      payload: { title: "Compact navigation", liveUrl: prototype + "/compact", axis: "Navigation density",
        tradeoffs: ["Fewer links", "Claude Sonnet high"], parent: "Quiet Harbor" } },
    arm_b_manifest: { builder_family: "anthropic", builder_model: "Claude Sonnet", factors: { effort: "xhigh" },
      payload: { title: "Open navigation", artifactUrl: prototype + "/open", axis: "Navigation density",
        tradeoffs: ["More links", "xhigh"], parent: "Claude Sonnet" } },
  });
  await post("/api/decks", { id: "forever-footers", title: "Forever footers", cadence: "forever" });
  await post("/api/lists/forever-footers/items", { candidates: [
    { title: "Compact footer", media: { desktop: "/brand-kits/factory/hero-desktop.webp" } },
    { title: "Open footer", media: { desktop: "/brand-kits/warp/hero-desktop.webp" } },
  ] });
  await post("/api/decks", { id: "prototype-studies", kind: "text", title: "Prototype studies" });
  await post("/api/lists/prototype-studies/items", { candidates: [
    { id: "compact", title: "Compact", url: prototype + "/compact", axis: "Navigation density" },
    { id: "open", title: "Open", liveUrl: prototype + "/open", tradeoffs: ["More links", "high"] },
  ] });
  const listApi = "/api/lists/prototype-studies/lenses/default";
  const { pair } = await (await fetch(app.url + listApi + "/pair")).json();
  assert.equal(pair.left.media.preview_url, prototype + "/" + pair.left.id);
  assert.equal(pair.right.media.preview_url, prototype + "/" + pair.right.id);
  assert.doesNotMatch(JSON.stringify(pair), /\bhigh\b/);
  await post(listApi + "/votes", { left: pair.left.id, right: pair.right.id, outcome: "left", taste_note: "Keep it compact" });
  const { rows } = await (await fetch(app.url + listApi + "/rank")).json();
  assert.deepEqual(rows.find(({ id }) => id === pair.left.id).riff, { url: pair.left.media.preview_url, note: "Keep it compact" });
  assert.equal(rows.find(({ id }) => id === pair.right.id).riff, undefined);

  const headless = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
  const browser = await chromium.launch({ channel: "chrome", headless });
  t.diagnostic(headless ? "Headless Chromium (no display available)" : "Headed Chromium");
  try {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const duel = await makeDuel();
      assert.doesNotMatch(JSON.stringify(duel), /claude|sonnet|\bx?high\b/i);
      const context = await browser.newContext({ viewport: { width, height }, isMobile: width === 390,
        hasTouch: width === 390, permissions: ["clipboard-read", "clipboard-write"] });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(`${app.url}/app/judge/duels/${duel.id}`);
      const frames = page.locator("#stage iframe");
      await frames.nth(1).waitFor({ state: "attached" });
      const assertFlip = async (active) => {
        const stats = await frames.evaluateAll((iframes) => iframes.map((frame) => {
          const layer = frame.parentElement;
          const style = getComputedStyle(frame);
          const layerStyle = getComputedStyle(layer);
          const rect = frame.getBoundingClientRect();
          return [layer.dataset.slot, rect.width, rect.height, style.visibility, style.pointerEvents,
            style.transitionDuration, style.animationDuration, layerStyle.transitionDuration, layerStyle.animationDuration];
        }));
        assert.deepEqual(stats, ["A", "B"].map((slot) => [slot, width, height,
          slot === active ? "visible" : "hidden", slot === active ? "auto" : "none", "0s", "0s", "0s", "0s"]));
        assert.equal(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth), 0);
      };
      await assertFlip("A");
      const button = (slot) => page.frameLocator(`[data-slot="${slot}"] iframe`).getByRole("button");
      await button("B").waitFor({ state: "attached" });
      await button("A").click();
      await page.locator("#stage").focus();
      await page.keyboard.press("2");
      await assertFlip("B");
      await button("B").click();
      await page.locator("#stage").focus();
      await page.keyboard.press("Space");
      await assertFlip("A");
      assert.equal(await button("A").textContent(), "1");
      await page.keyboard.press("Tab");
      await assertFlip("B");
      assert.equal(await button("B").textContent(), "1");
      await page.keyboard.press("a");
      await assertFlip("A");
      await page.keyboard.press("b");
      await assertFlip("B");
      await page.keyboard.press("1");
      await assertFlip("A");
      await page.keyboard.press("f");
      assert.deepEqual(await frames.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).visibility)), ["visible", "visible"]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      await button("A").click();
      await button("B").click();
      await page.getByRole("button", { name: "Full size" }).click();
      await assertFlip("A");
      const link = page.getByRole("link", { name: /Open Live/ });
      assert.equal(await link.getAttribute("target"), "_blank");
      assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("button", { name: "Axes & Tradeoffs" }).click();
      await page.getByRole("heading", { name: "Axes & Tradeoffs" }).waitFor();
      assert.match(await page.getByRole("dialog").innerText(), /Fewer links/);
      assert.match(await page.getByRole("dialog").innerText(), /Quiet Harbor/);
      assert.doesNotMatch(await page.locator("#main").evaluate((node) => node.innerHTML), /claude|sonnet|\bx?high\b/i);
      await page.getByRole("button", { name: "Close" }).click();
      await page.keyboard.press("n");
      await page.getByRole("textbox", { name: "Taste note" }).fill("Keep the navigation rhythm");
      await page.getByRole("button", { name: width === 390 ? "Tie (Equal)" : "Clear A", exact: true }).click();
      await page.getByRole("link", { name: "View Rankings" }).click();
      await page.getByRole("button", { name: "Copy Riff Brief" }).click();
      await page.getByRole("button", { name: "Riff brief copied" }).waitFor();
      const brief = await page.evaluate(() => navigator.clipboard.readText());
      for (const { slot, payload } of duel.arms.filter(({ slot }) => width === 390 || slot === "A")) {
        assert.match(payload.codename, /^\S+ \S+$/);
        assert.ok(brief.includes(`${payload.codename} — ${payload.media.preview_url}`), slot);
      }
      assert.equal(brief.split("\n")[0], "# Next Generation (Riff)");
      assert.match(brief, /Keep the navigation rhythm/);
      assert.doesNotMatch(brief, /claude|sonnet|\bx?high\b/i);

      await page.goto(app.url + "/app/judge/forever-footers/default");
      await page.locator("#stage img").first().waitFor({ state: "attached" });
      await page.waitForFunction(() => [...document.querySelectorAll("#stage img")].every((img) => img.naturalWidth));
      assert.equal(await frames.count(), 0);
      assert.equal(await page.locator("#stage img").count(), 2);
      assert.deepEqual(await page.locator("#legend button").allTextContents(), ["A++", "A", "Weak", "B", "B++"]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      await context.close();
    }
  } finally { await browser.close(); }
});
