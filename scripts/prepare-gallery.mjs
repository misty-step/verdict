// Stage the pinned Mirari renderer's output for Verdict's same-origin CSP.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const manifest = JSON.parse(read("gallery/manifest.json"));
const html = read("gallery/index.html");
const style = html.match(/<style>\n([\s\S]+?)\n<\/style>/);
const layout = style?.[1].indexOf("@media (prefers-reduced-motion: no-preference)") ?? -1;
if (layout < 0 || !html.includes('<link rel="icon" href="data:,">')) throw new Error("Unexpected Mirari gallery template.");

const assets = [{ path: "gallery/manifest.json" },
  ...manifest.screens.flatMap((screen) => [screen.viewport_desktop, screen.viewport_mobile]),
  ...manifest.stories.flatMap((story) => [
    { path: story.video.path_or_url, sha256: story.video.sha256 },
    ...(story.poster ? [{ path: story.poster }] : []),
  ]),
];
const output = join(root, "public/gallery");
for (const { path, sha256 } of assets) {
  if (!/^gallery\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:json|png|webp|mp4)$/.test(path)) throw new Error("Expected a local gallery asset.");
  if (sha256 && createHash("sha256").update(readFileSync(join(root, path))).digest("hex") !== sha256) {
    throw new Error(`Gallery asset does not match the manifest: ${path}`);
  }
}
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
for (const path of new Set(assets.map((asset) => asset.path))) {
  const file = join(output, relative("gallery", path));
  mkdirSync(dirname(file), { recursive: true });
  copyFileSync(join(root, path), file);
}

const css = style[1].slice(layout)
  .replaceAll('"Geist Mono", monospace', "var(--mono)").replaceAll('"Geist", sans-serif', "var(--sans)");
writeFileSync(join(output, "gallery.css"), `:root {
  --paper: var(--canvas);
  --hairline: var(--border);
  --spacing-phone-margin: var(--space-md);
  --spacing-target: 44px;
  --spacing-measure: 720px;
  color-scheme: light dark;
}
${css}
.gallery-brand img { width: 40px; margin-bottom: var(--space-md); border: 0; }
article[data-stale] :is(.shots, .links, video) { display: none; }
`);
let page = html
  .replace('<html lang="en">', '<html lang="en" data-brand="misty-step">')
  .replace(/^<meta http-equiv="Content-Security-Policy"[^\n]*\n/m, "")
  .replace('<link rel="icon" href="data:,">', '<link rel="icon" href="/brand/logo-mark.svg">')
  .replace(style[0], '<link rel="stylesheet" href="/brand/tokens.css">\n<link rel="stylesheet" href="/app.css">\n<link rel="stylesheet" href="/gallery/gallery.css">')
  .replace("<header>", '<header>\n<a class="gallery-brand" href="/" aria-label="Verdict home"><img src="/brand/logo-mark.svg" alt="" width="40" height="40"></a>')
  .replace(/href="\.\.\/intent\/foundations\/([^" ]+)"/g,
    'href="https://github.com/misty-step/mirari/blob/ce2d2e18bb35e2a5c279fa6cc25d45e25117feb7/foundations/$1" target="_blank" rel="noopener noreferrer"');

for (const [prefix, entries] of [["screen", manifest.screens], ["story", manifest.stories]]) {
  for (const { id, commit, covers } of entries) {
    if (!covers?.length || !/^[a-f0-9]{7,64}$/.test(commit)) continue;
    const diff = spawnSync("git", ["diff", "--quiet", commit, "--", ...covers], { cwd: root, stdio: "ignore" });
    if (diff.status !== 1) continue;
    const marker = `<article id="${prefix}-${id}"`;
    page = page.replace(marker, `${marker} data-stale`);
    page = page.replace(`<h3 id="${prefix}-${id}-title">`, `<p>Capture is stale. The covered files have changed.</p>\n<h3 id="${prefix}-${id}-title">`);
  }
}
writeFileSync(join(output, "index.html"), page);
