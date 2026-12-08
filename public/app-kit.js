// Shared cockpit helpers: the element builder, the JSON client, CSSOM presentation rules (strict style CSP), icons
// and the Entry media primitives (screenshots, motion, palette swatches, type specimens). Text only, never innerHTML.

export const $ = (sel, root = document) => root.querySelector(sel);
export const enc = encodeURIComponent;
export const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Tiny element builder: attributes, event handlers (on*), and text or node children. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

export const lineageOrigin = { survivor: "Survivor", mutation: "Mutation", wildcard: "Wildcard" };

export function lineageTags({ generation, origin, parent_id }) {
  return h("span", { class: "lineage-tags" },
    h("span", { class: "lineage-tag lineage-generation" }, `Gen ${generation}`),
    origin ? h("span", { class: "lineage-tag" }, lineageOrigin[origin]) : null,
    parent_id ? h("span", { class: "lineage-parent" }, `from ${parent_id}`) : null);
}

// Captured swatches, type specimens, bars and bands use CSSOM rules under the strict style CSP (no style="").
const presentationSheet = new CSSStyleSheet();
document.adoptedStyleSheets = [...document.adoptedStyleSheets, presentationSheet];
const presentationRules = new Map();

export function presentation(properties) {
  const key = JSON.stringify(properties);
  if (!presentationRules.has(key)) {
    const name = `presentation-${presentationRules.size}`;
    const index = presentationSheet.insertRule(`.${name} {}`, presentationSheet.cssRules.length);
    for (const [property, value] of Object.entries(properties)) presentationSheet.cssRules[index].style.setProperty(property, value);
    presentationRules.set(key, name);
  }
  return presentationRules.get(key);
}

export async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error(data?.error ?? `The server answered ${res.status}.`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const store = {
  get(key) { try { return localStorage.getItem(`verdict.${key}`); } catch { return null; } },
  set(key, value) { try { if (value === null) localStorage.removeItem(`verdict.${key}`); else localStorage.setItem(`verdict.${key}`, value); } catch {} },
};

const live = () => $("#live");
export function announce(text) {
  const el = live();
  if (!el) return;
  el.textContent = "";
  requestAnimationFrame(() => { el.textContent = text; });
}

// ---- Icons (SVG: the self-hosted Plex Mono subset has no arrow glyphs) ----

export function svgEl(viewBox, d, extra = {}) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  for (const [k, v] of Object.entries({ fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linecap": "round", "stroke-linejoin": "round", ...extra })) path.setAttribute(k, v);
  svg.append(path);
  return svg;
}
export const externalIcon = () => svgEl("0 0 12 12", "M4.5 2.5h5v5M9.5 2.5 3 9");
export const expandIcon = () => svgEl("0 0 14 14", "M8.5 2h3.5v3.5M12 2 8 6M5.5 12H2V8.5M2 12l4-4");
export const chevronDownIcon = () => svgEl("0 0 14 14", "M3.5 5.25 7 8.75l3.5-3.5");
export const prevIcon = () => svgEl("0 0 14 14", "M8.75 3.5 5.25 7l3.5 3.5");
export const nextIcon = () => svgEl("0 0 14 14", "M5.25 3.5 8.75 7l-3.5 3.5");
export const playIcon = () => svgEl("0 0 14 14", "M4.5 3v8l6.5-4z", { fill: "currentColor", stroke: "none" });

export function arrow(dir) {
  return svgEl("0 0 12 12",
    dir === "left" ? "M10 6H2.5M5.5 3 2.5 6l3 3" : dir === "right" ? "M2 6h7.5M6.5 3l3 3-3 3" : "M6 2v7.5M3 6.5l3 3 3-3",
    { "stroke-width": "1.3" });
}

export function keyCap(key) {
  if (key === "←") return h("kbd", { "aria-label": "Left arrow" }, arrow("left"));
  if (key === "→") return h("kbd", { "aria-label": "Right arrow" }, arrow("right"));
  if (key === "↓") return h("kbd", { "aria-label": "Down arrow" }, arrow("down"));
  return h("kbd", {}, key);
}

// ---- Entry media ----

/** The Entry's captured views: Hero, Dark (or Mid-page), Mobile, and the looping Motion clip. */
export function mediaTabs(kit) {
  const dark = kit.midTheme === "dark";
  return [
    { id: "hero", label: "Hero", alt: "desktop hero screenshot" },
    dark ? { id: "mid", label: "Dark", alt: "dark mode screenshot" } : { id: "mid", label: "Mid-page", alt: "desktop mid-page screenshot" },
    { id: "mobile", label: "Mobile", alt: "mobile screenshot" },
    { id: "motion", label: "Motion", alt: "motion walkthrough" },
  ].filter((tab) => kit.media[tab.id]);
}

export const siteHost = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

/** "Zalando Sans-c8107d83ff0d568d" → "Zalando Sans"; "__Inter_a1b2c3" → "Inter". */
export function fontName(family) {
  return String(family ?? "").replace(/["']/g, "").replace(/^_+/, "").replace(/[-_][0-9a-f]{6,}$/i, "").replace(/_/g, " ").trim() || "Unnamed";
}

/** background → Background, ink-primary → Ink, ink-secondary → Muted ink, accent-2 → Accent 2. */
export function roleLabel(role) {
  const map = { background: "Background", surface: "Surface", "ink-primary": "Ink", ink: "Ink", "ink-secondary": "Muted ink", accent: "Accent", border: "Border" };
  if (map[role]) return map[role];
  const words = String(role).split("-");
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

/** A muted, looping H.264 clip. Never keeps keyboard focus after a pointer interaction: keys belong to judging. */
const isClip = (url) => /\.(?:mp4|webm|mov)(?:[?#]|$)/i.test(url ?? "");
export const darkPreviews = matchMedia("(prefers-color-scheme: dark)");
const usesDarkPreview = () => document.documentElement.dataset.theme === "dark"
  || (document.documentElement.dataset.theme !== "light" && darkPreviews.matches);

export function duelScreenshot(item, mode, fallback = true) {
  const links = item.links?.filter((link) => link.kind === "image" ||
    (link.kind === "link" && /^https:/i.test(link.href) && /\.(?:webp|png|jpe?g|gif|avif|svg)(?:[?#]|$)/i.test(link.href))) ?? [];
  const media = item.media;
  const mobile = media?.mobile ?? links.find((link) => /\bmobile\b/i.test(link.label) || /[-_/]mobile(?:[.\-_/]|$)/i.test(link.href))?.href;
  const desktop = (usesDarkPreview() ? media?.desktop_dark : null) ?? media?.desktop ?? media?.desktop_dark
    ?? media?.images?.[0] ?? (isClip(media?.preview_url) ? null : media?.preview_url)
    ?? links.find((link) => /\bdesktop preview\b/i.test(link.label))?.href
    ?? links.find((link) => link.href !== mobile)?.href ?? item.preview;
  if (mode === "mobile") return mobile ?? (fallback ? desktop : null);
  return desktop ?? (fallback ? mobile : null);
}

export function duelClip(item) {
  return item.media?.video ?? (isClip(item.media?.preview_url) ? item.media.preview_url : null)
    ?? item.links?.find((link) => link.kind === "video" || (/^https:/i.test(link.href) && isClip(link.href)))?.href;
}

export function judgeAssets(item, { previews = true } = {}) {
  const { brandKit: kit, media } = item;
  const mobile = kit?.media.mobile ?? duelScreenshot(item, "mobile", false);
  // Ranking lists can carry an HTML preview URL alongside a separate screenshot.
  const primary = duelScreenshot(previews ? item : { ...item, media: { ...media, preview_url: undefined } }, "hero");
  const links = item.links?.filter((link) => link.kind === "image" && link.href !== mobile) ?? [];
  const desktopLink = links.find((link) => /\bdesktop\b/i.test(link.label));
  const linkLabels = new Map();
  const linkedStills = links.map(({ href, label }) => {
    const index = linkLabels.get(label) ?? 0;
    linkLabels.set(label, index + 1);
    return { id: `link:${label}:${index}`, src: href, label };
  });
  const stills = [
    { id: "desktop", src: kit?.media.hero ?? media?.desktop ?? desktopLink?.href,
      label: media?.desktop_dark ? "Light" : "Desktop" },
    { id: "dark", src: media?.desktop_dark, label: "Dark" },
    ...media?.images?.map((src, index) => ({ id: `image-${index}`, src, label: String(index + 1) })) ?? [],
    ...linkedStills,
  ].filter(({ src }) => src);
  if (!stills.length && primary && primary !== mobile) stills.push({ id: "image", src: primary, label: "Image" });
  const assets = stills.filter(({ src }, index) => stills.findIndex((asset) => asset.src === src) === index);
  if (mobile) assets.push({ id: "mobile", src: mobile, label: "Mobile" });
  const clip = kit?.media.motion ?? duelClip(item);
  if (clip) assets.splice(1, 0, { id: "video", src: clip, label: "Video", poster: assets[0]?.src, video: true });
  return assets;
}

export function judgeAsset(assets, view) {
  return assets.find((asset) => asset.id === view) ?? assets[0];
}

export function proxyMediaUrl(url) {
  if (url?.startsWith("https://artifacts.mistystep.io/a/") || url?.startsWith("https://evoke.mistystep.io/v1/blobs/")) {
    return `/api/media?url=${encodeURIComponent(url)}`;
  }
  return url;
}

export function motionVideo(src, { poster, label, controls = true, autoplay = false, preload = autoplay ? "auto" : "metadata", className = "media-video" } = {}) {
  const video = h("video", {
    class: className, src: proxyMediaUrl(src), muted: true, loop: true, playsinline: true, controls, preload,
    poster: proxyMediaUrl(poster), "aria-label": label, disablepictureinpicture: true, controlslist: "nodownload noremoteplayback",
  });
  video.muted = true; // the attribute alone does not mute a node created from script
  video.addEventListener("pointerup", () => setTimeout(() => video.blur(), 0));
  if (autoplay && !reduceMotion.matches) {
    video.autoplay = true;
    video.addEventListener("loadeddata", () => video.play().catch(() => {}), { once: true });
  }
  return video;
}

export function judgeAssetNode(asset, label, className = "judge-visual") {
  if (!asset.video) return h("img", { class: className, src: proxyMediaUrl(asset.src), alt: label, decoding: "async", draggable: "false" });
  const video = motionVideo(asset.src, { poster: asset.poster, label, controls: false, preload: "auto", className });
  video.classList.add("judge-video");
  return video;
}

export function toggleVideo(video) {
  if (!video) return;
  if (video.paused) video.play().catch(() => {});
  else video.pause();
}

let judgePlaybackRate = 1;
const judgeRates = [0.5, 0.75, 1];

export function judgePlaybackControls() {
  let video;
  const play = h("button", { type: "button", "aria-keyshortcuts": "P", onclick: () => toggleVideo(video) });
  const speeds = judgeRates.map((rate) => h("button", { type: "button", onclick: () => {
    judgePlaybackRate = rate;
    video.playbackRate = rate;
    update();
  } }, `${rate}×`));
  const element = h("div", { class: "judge-playback", role: "group", "aria-label": "Walkthrough playback", hidden: true },
    play, h("div", { class: "judge-playback-speeds", role: "group", "aria-label": "Playback speed" }, speeds));

  function update() {
    const playing = !video.paused;
    play.setAttribute("aria-label", playing ? "Pause walkthrough" : "Play walkthrough");
    play.setAttribute("aria-pressed", String(playing));
    play.replaceChildren(playing ? svgEl("0 0 14 14", "M5 3.5v7m4-7v7", { "stroke-width": "1.8" }) : playIcon());
    speeds.forEach((speed, index) => speed.setAttribute("aria-pressed", String(video.playbackRate === judgeRates[index])));
  }

  const events = ["play", "pause", "ratechange"];
  return { element, show(next) {
    if (video !== next) {
      for (const event of events) {
        video?.removeEventListener(event, update);
        next?.addEventListener(event, update);
      }
      video = next;
      element.hidden = !video;
    }
    if (!video) return;
    video.playbackRate = judgePlaybackRate;
    update();
  } };
}

export function mediaNode(kit, { id, alt }, title) {
  const src = kit.media[id];
  if (id === "motion") return motionVideo(src, { poster: kit.media.hero, label: `${title} ${alt}`, autoplay: true });
  return h("img", { class: `media-img${id === "mobile" ? " is-mobile" : ""}`, src: proxyMediaUrl(src), alt: `${title}: ${alt}`, decoding: "async", draggable: "false" });
}

export function swatchEl(color, title, onCopy) {
  const hex = color.hex;
  const hexLabel = h("span", { class: "swatch-hex" }, hex);
  const btn = h("button", {
    class: `swatch ${presentation({ "--swatch": hex })}`, type: "button",
    title: `${roleLabel(color.role)} ${hex}${color.usage ? ` · ${color.usage}` : ""} · click to copy`,
    "aria-label": `${title} ${roleLabel(color.role)} ${hex}. Copy hex.`,
  },
    h("span", { class: "swatch-chip", "aria-hidden": "true" }),
    h("span", { class: "swatch-role" }, roleLabel(color.role)),
    hexLabel);
  let timer = 0;
  btn.addEventListener("click", async (e) => {
    e.stopPropagation();
    let ok = false;
    try { await navigator.clipboard.writeText(hex); ok = true; } catch {}
    clearTimeout(timer);
    btn.classList.add("copied");
    hexLabel.textContent = ok ? "Copied" : hex;
    announce(ok ? `Copied ${hex}` : `Couldn't copy; the hex is ${hex}`);
    onCopy?.(ok, hex, color);
    timer = setTimeout(() => { btn.classList.remove("copied"); hexLabel.textContent = hex; }, 1200);
  });
  return h("li", {}, btn);
}

export function specimenRow(label, face, cap) {
  if (!face) {
    return h("div", { class: "spec-row is-empty" },
      h("dt", {}, h("span", { class: "spec-label" }, label)),
      h("dd", {}, h("span", { class: "spec-none" }, "None on the captured page")));
  }
  const size = Math.round(face.size_px * 10) / 10;
  const lh = face.line_height_px ? `/${Math.round(face.line_height_px * 10) / 10}` : "";
  const shown = Math.min(face.size_px, cap);
  const properties = { "font-family": face.stack || `"${face.family}"`, "font-weight": String(face.weight), "font-size": `${shown}px` };
  const ls = /^(-?[\d.]+)px$/.exec(face.letter_spacing ?? "");
  if (ls) properties["letter-spacing"] = `${(Number(ls[1]) * shown / face.size_px).toFixed(2)}px`;
  if (face.text_transform && face.text_transform !== "none") properties["text-transform"] = face.text_transform;
  const sample = h("span", { class: `spec-sample ${presentation(properties)}` }, (face.sample || "The quick brown fox jumps over the lazy dog").trim());
  const stackLine = face.stack ? h("span", { class: "spec-stack", title: face.stack }, face.stack) : null;
  return h("div", { class: "spec-row" },
    h("dt", {}, h("span", { class: "spec-label" }, label), h("span", { class: "spec-meta" }, `${fontName(face.family)} · ${face.weight} · ${size}${lh}px`)),
    h("dd", {}, sample, stackLine));
}

export function metadataRows(item) {
  const rows = [];
  const d = item.details ?? {};
  const kit = item.brandKit;
  if (item.origin) rows.push(["Origin", item.origin]);
  if (d.fit) rows.push(["Fit", d.fit]);
  if (d.group) rows.push(["Group", d.group]);
  if (kit?.theme) rows.push(["Captured theme", kit.theme === "dark" ? "Dark" : "Light"]);
  if (kit?.capturedAt) rows.push(["Captured", kit.capturedAt.slice(0, 10)]);
  if (d.status) rows.push(["Status", d.status]);
  if (d.provenance) rows.push(["Provenance", d.provenance.replace(/_/g, " ")]);
  if (d.section) rows.push(["Section", d.section]);
  if (Array.isArray(d.tags) && d.tags.length) rows.push(["Tags", d.tags.join(", ")]);
  if (kit?.note) rows.push(["Capture note", kit.note]);
  return rows;
}

/** A live preview link: always a new tab, never an opener or referrer. */
export function liveLink(url, label, className = "site-link") {
  return h("a", { class: className, href: url, target: "_blank", rel: "noopener noreferrer", title: `Open ${url} in a new tab` },
    h("span", {}, label), externalIcon(), h("span", { class: "visually-hidden" }, " (opens in a new tab)"));
}

const kindLabels = { live_code: "Live Code", visual_concept: "Visual Concept" };

/** Whether a candidate is a page you can open and use, or a still or clip of an idea. */
export function kindBadge(item) {
  const kind = item?.candidate_kind === "live_code" ? "live_code" : "visual_concept";
  return h("span", { class: "kind-badge", "data-kind": kind }, kindLabels[kind]);
}

/** The live page behind a Live Code candidate, when the server lets this judge open it. */
export function liveUrl(item) {
  const url = item?.media?.preview_url;
  return item?.candidate_kind === "live_code" && typeof url === "string" && /^https?:\/\/[^\s\\]+$/i.test(url) ? url : null;
}

/** Punch out to the running page: always a new tab, never an opener or referrer. */
export function openLive(url, name) {
  return h("a", { class: "open-live", href: url, target: "_blank", rel: "noopener noreferrer", title: name ? `Open ${name} in a new tab` : "Open in a new tab" },
    "Open Live", h("span", { class: "open-live-arrow", "aria-hidden": "true" }, " ↗"), h("span", { class: "visually-hidden" }, name ? ` ${name} (opens in a new tab)` : " (opens in a new tab)"));
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const syncedStages = new WeakMap();

export function syncVideoControls(stage) {
  const videos = [...stage.querySelectorAll("video")];
  const duration = (video) => Number.isFinite(video.duration) ? video.duration : Infinity;
  const leader = () => videos.reduce((shortest, video) => duration(video) < duration(shortest) ? video : shortest);
  const propagatedPauses = new WeakSet();
  const pause = () => {
    for (const video of videos) {
      if (video.paused) continue;
      propagatedPauses.add(video);
      video.pause();
    }
  };
  const align = (video, time) => {
    if (Math.abs(video.currentTime - time) > 0.06) video.currentTime = time;
  };
  const play = (source) => {
    const time = source.currentTime < duration(leader()) - 0.1 ? source.currentTime : 0;
    for (const video of videos) {
      align(video, time);
      if (video.paused) video.play().catch(() => {});
    }
  };
  for (const video of videos) {
    video.addEventListener("play", () => { if (!video.paused && videos.some((peer) => peer.paused)) play(video); });
    video.addEventListener("ratechange", () => {
      for (const peer of videos) {
        if (peer.playbackRate !== video.playbackRate) peer.playbackRate = video.playbackRate;
      }
    });
    video.addEventListener("pause", () => {
      if (!propagatedPauses.delete(video) && video.paused) pause();
    });
    video.addEventListener("timeupdate", () => {
      if (!stage.isConnected || !stage.contains(video)) { pause(); return; }
      if (video !== leader() || video.paused) return;
      for (const peer of videos) if (peer !== video && !peer.seeking) align(peer, video.currentTime);
    });
  }
  syncedStages.set(stage, () => {
    if (!videos.length) return;
    if (videos.some((video) => !video.paused)) pause();
    else play(leader());
  });
}

export function toggleSyncedVideos(stage) {
  const synced = syncedStages.get(stage);
  if (synced) return synced();
  const videos = [...stage.querySelectorAll("video")].filter((video) => video.getClientRects().length > 0);
  if (!videos.length) return;
  if (videos.some((video) => !video.paused)) {
    for (const video of videos) video.pause();
    return;
  }
  const duration = (video) => video.duration || Infinity;
  const leader = videos.reduce((shortest, video) => duration(video) < duration(shortest) ? video : shortest);
  const start = leader.currentTime < duration(leader) - 0.1 ? leader.currentTime : 0;
  for (const video of videos) {
    video.currentTime = start;
    video.play().catch(() => {});
  }
  if (videos.length < 2) return;

  // Anchor the shared timeline to the shortest clip, including when it loops.
  const followers = videos.filter((video) => video !== leader);
  const playing = new AbortController();
  const options = { signal: playing.signal };
  for (const video of videos) video.addEventListener("pause", () => playing.abort(), options);
  leader.addEventListener("timeupdate", () => {
    if (!leader.isConnected) return playing.abort();
    for (const video of followers) {
      if (!video.seeking && Math.abs(video.currentTime - leader.currentTime) > 0.1) video.currentTime = leader.currentTime;
    }
  }, options);
}

export function copyRiffButton(survivors, note) {
  const brief = [
    "# Riff Winner · Generation gen+1",
    "",
    "## Survivors",
    ...survivors.map(({ codename, url }) => `- ${codename} — ${url}`),
    "",
    "## Judge's note",
    note || "No note recorded.",
    "",
    "## Genetic crossover / mutation",
    survivors.length > 1
      ? "Inspect the live survivors and combine their strongest traits in one crossover. Produce one focused mutation of that crossover."
      : "Inspect the live survivor. Preserve its strongest traits and produce two focused mutations, each changing a different design axis.",
    "Use the judge's note to guide what to retain. For each new candidate, provide a live URL, the parent codename(s), the changed axis, and its tradeoffs.",
  ].join("\n");
  return h("button", { class: "pill", type: "button", onclick: async (event) => {
    const button = event.currentTarget;
    try {
      await navigator.clipboard.writeText(brief);
      button.textContent = "Riff brief copied";
    } catch {
      button.textContent = "Couldn’t copy. Try again";
    }
    announce(button.textContent);
  } }, "Copy Riff Brief");
}
