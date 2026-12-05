// Stage the pinned Mirari renderer's output for Verdict's same-origin CSP.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const manifest = JSON.parse(read("gallery/manifest.json"));
const html = read("gallery/index.html");
const style = html.match(/<style>\n([\s\S]+?)\n<\/style>/);
if (!style || !html.includes('<link rel="icon" href="data:,">')) throw new Error("Unexpected Mirari gallery template.");

const assets = ["gallery/manifest.json",
  ...manifest.screens.flatMap((screen) => [screen.viewport_desktop.path, screen.viewport_mobile.path]),
  ...manifest.stories.flatMap((story) => [story.video.path_or_url, story.poster].filter(Boolean)),
];
const output = join(root, "public/gallery");
for (const path of assets) {
  if (!/^gallery\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:json|png|webp|mp4)$/.test(path)) throw new Error("Expected a local gallery asset.");
}
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
for (const path of new Set(assets)) {
  const file = join(output, relative("gallery", path));
  mkdirSync(dirname(file), { recursive: true });
  copyFileSync(join(root, path), file);
}

const css = style[1].replace(/^@font-face.*data:font\/woff2.*\n/gm, "")
  .replaceAll('"Geist Mono", monospace', "var(--mono)").replaceAll('"Geist", sans-serif', "var(--sans)");
writeFileSync(join(output, "gallery.css"), `${css}\n.gallery-brand img { width: 40px; margin-bottom: 16px; border: 0; }\n`);
writeFileSync(join(output, "index.html"), html
  .replace('<html lang="en">', '<html lang="en" data-brand="misty-step">')
  .replace(/^<meta http-equiv="Content-Security-Policy"[^\n]*\n/m, "")
  .replace('<link rel="icon" href="data:,">', '<link rel="icon" href="/brand/logo-mark.svg">')
  .replace(style[0], '<link rel="stylesheet" href="/brand/tokens.css">\n<link rel="stylesheet" href="/app.css">\n<link rel="stylesheet" href="/gallery/gallery.css">')
  .replace("<header>", '<header>\n<a class="gallery-brand" href="/" aria-label="Verdict home"><img src="/brand/logo-mark.svg" alt="" width="40" height="40"></a>')
  .replace(/href="\.\.\/intent\/foundations\/([^" ]+)"/g,
    'href="https://github.com/misty-step/mirari/blob/ce2d2e18bb35e2a5c279fa6cc25d45e25117feb7/foundations/$1" target="_blank" rel="noopener noreferrer"'));
