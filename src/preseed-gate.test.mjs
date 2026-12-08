import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { checkPlayability } from "./preseed-gate.mjs";
import { playabilityProblems } from "./playability-proof.mjs";

const exec = promisify(execFile);
const headless = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
const prefix = '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">';
const copy = '<p>Compare the layout options using this interactive preview.</p>';
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>';
const action = '<button onclick="this.classList.toggle(\'active\')">Preview layout</button>';

async function fixture(t, html) {
  const dir = await mkdtemp(join(tmpdir(), "verdict-preseed-"));
  t.after(() => rm(dir, { force: true, recursive: true }));
  await writeFile(join(dir, "index.html"), prefix + html);
  await writeFile(join(dir, "hero.svg"), svg);
  return dir;
}

test("Chrome preseed gate checks a local bundle on desktop and mobile", async (t) => {
  const dir = await fixture(t, copy + '<img loading="lazy" src="/hero.svg">' + action);
  const proof = await checkPlayability(dir, { headless, requireSelfHostedImages: true });
  assert.deepEqual(proof.details, []);
  assert.deepEqual(playabilityProblems(proof), []);
  assert.equal(proof.images_checked, 2);
  assert.equal(proof.interactive_checks_passed, 2);
  assert.equal(proof.mobile_overflow_px, 0);
  if (!headless) {
    const { stdout } = await exec(new URL("../bin/verdict-preseed-gate.mjs", import.meta.url).pathname,
      ["--require-self-hosted-images", dir]);
    assert.deepEqual(playabilityProblems(JSON.parse(stdout).playability_proof), []);
  }
});

test("Chrome preseed gate detects missing images, errors, empty text, overflow and no-op controls", async (t) => {
  const dir = await fixture(t, '<style>aside{width:1600px}</style><aside>Short</aside><img src="/missing.png">' +
    '<button>Inert</button><script>console.error("fixture error"); throw new Error("fixture page error")</script>');
  const proof = await checkPlayability(dir, { headless });
  assert.equal(proof.passed, false);
  assert.equal(proof.broken_images, 2);
  assert.ok(proof.console_errors >= 2);
  assert.equal(proof.page_errors, 2);
  assert.equal(proof.interactive_checks_passed, 0);
  assert.ok(proof.desktop_overflow_px > 0);
  assert.ok(proof.mobile_overflow_px > 0);
  assert.match(proof.details.join("\n"), /visible text has .*no tested control changed DOM or state/s);
  if (!headless) {
    await assert.rejects(exec(new URL("../bin/verdict-preseed-gate.mjs", import.meta.url).pathname, [dir]), (error) => {
      assert.equal(error.code, 1);
      assert.equal(JSON.parse(error.stdout).playability_proof.passed, false);
      return true;
    });
  }
});

test("Chrome preseed gate fails when horizontal overflow is confined to mobile", async (t) => {
  const dir = await fixture(t, '<style>aside{width:500px}</style><aside>' + copy + action + '</aside>');
  const proof = await checkPlayability(dir, { headless });
  assert.equal(proof.desktop_overflow_px, 0);
  assert.ok(proof.mobile_overflow_px > 0);
  assert.equal(proof.passed, false);
  assert.ok(proof.details.includes(`mobile: horizontal overflow of ${proof.mobile_overflow_px}px`));
});

test("Chrome preseed gate checks post-click images and rejects cross-origin hotlinks on demand", async (t) => {
  const external = createServer((req, res) => res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(svg));
  await new Promise((ready) => external.listen(0, "127.0.0.1", ready));
  t.after(() => new Promise((done) => external.close(done)));
  const hotlink = `http://127.0.0.1:${external.address().port}/hero.svg`;
  const preview = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" }).end(prefix + copy +
      `<button onclick="document.querySelector('img').src='${hotlink}'">Load preview</button><img src="data:image/svg+xml,${encodeURIComponent(svg)}">`);
  });
  await new Promise((ready) => preview.listen(0, "127.0.0.1", ready));
  t.after(() => new Promise((done) => preview.close(done)));
  const url = `http://127.0.0.1:${preview.address().port}/`;
  assert.equal((await checkPlayability(url, { headless })).passed, true);
  const proof = await checkPlayability(url, { headless, requireSelfHostedImages: true });
  assert.equal(proof.passed, false);
  assert.equal(proof.broken_images, 0);
  assert.ok(proof.details.every((detail) => detail.includes(`external image: ${hotlink}`)));
});
