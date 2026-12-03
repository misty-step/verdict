// Verdict web app. Dependency-free ES module; every value it shows comes from the JSON API (src/app.mjs).
// User data is only ever set as text (never innerHTML), and the page loads nothing but its own origin.

const $ = (sel, root = document) => root.querySelector(sel);
const main = $("#main");
const live = $("#live");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const phone = window.matchMedia("(max-width: 759.98px)");

/** Tiny element builder: attributes, event handlers (on*), and text or node children. */
function h(tag, attrs = {}, ...children) {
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enc = encodeURIComponent;

const store = {
  get(key) { try { return localStorage.getItem(`verdict.${key}`); } catch { return null; } },
  set(key, value) { try { if (value === null) localStorage.removeItem(`verdict.${key}`); else localStorage.setItem(`verdict.${key}`, value); } catch {} },
};

async function api(path, { method = "GET", body } = {}) {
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

function announce(text) {
  live.textContent = "";
  requestAnimationFrame(() => { live.textContent = text; });
}

// ---- State ----

const state = {
  session: null,
  lists: [],
  listId: null,
  lensId: null,
  view: null,
  pair: null,
  progress: null,
  note: "",
  locked: false,
  inFlight: false,
  shownAt: 0,
  skipSalt: 0,
  ackTimer: 0,
  boardJudge: "me",
  lastLensIndex: 0,
  mediaTab: { left: "hero", right: "hero" },
};

const currentList = () => state.lists.find((l) => l.id === state.listId) ?? null;
const currentLens = () => currentList()?.lenses.find((l) => l.id === state.lensId) ?? null;

function resolve(listId, lensId) {
  const list = state.lists.find((l) => l.id === listId) ?? state.lists.find((l) => l.id === store.get("list")) ?? state.lists[0] ?? null;
  if (!list) return { list: null, lens: null };
  const lens = list.lenses.find((l) => l.id === lensId) ?? list.lenses.find((l) => l.id === store.get(`lens.${list.id}`)) ?? list.lenses[0] ?? null;
  return { list, lens };
}

function remember() {
  if (!state.listId) return;
  store.set("list", state.listId);
  if (state.lensId) store.set(`lens.${state.listId}`, state.lensId);
}

// ---- Routing ----

function parse(pathname) {
  const parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "lists") return { view: "lists" };
  if (parts[0] === "leaderboard") return { view: "leaderboard", list: parts[1], lens: parts[2] };
  if (parts[0] === "judge") return { view: "judge", list: parts[1], lens: parts[2] };
  return { view: "judge" };
}

const judgePath = (list, lens) => `/judge/${enc(list)}/${enc(lens)}`;
const boardPath = (list, lens) => `/leaderboard/${enc(list)}/${enc(lens)}`;

function navigate(path, { replace = false, motion = null } = {}) {
  if (replace) history.replaceState({}, "", path);
  else if (path !== location.pathname) history.pushState({}, "", path);
  route({ motion });
}

async function route({ motion = null } = {}) {
  closeMenu();
  const r = parse(location.pathname);
  const { list, lens } = resolve(r.list, r.lens);
  const previousView = state.view;
  state.view = r.view;
  state.listId = list?.id ?? null;
  state.lensId = lens?.id ?? null;
  remember();
  if (r.view !== "lists" && list && lens && (r.list !== list.id || r.lens !== lens.id)) {
    history.replaceState({}, "", r.view === "leaderboard" ? boardPath(list.id, lens.id) : judgePath(list.id, lens.id));
  }
  if (!list && r.view !== "lists") { history.replaceState({}, "", "/lists"); state.view = "lists"; }
  renderBar();
  if (state.view === "judge") await showJudge({ motion, fresh: previousView !== "judge" });
  else if (state.view === "leaderboard") await showLeaderboard();
  else await showLists();
}

// ---- Bar ----

function renderBar() {
  const list = currentList();
  const lens = currentLens();
  $("#crumb-list").textContent = list ? list.title : "";
  document.title = list ? `${state.view === "leaderboard" ? "Leaderboard" : state.view === "lists" ? "Lists" : "Judging"} · ${list.title} · Verdict` : "Verdict";
  const picker = $("#lens-picker");
  const select = $("#lens-select");
  picker.hidden = !list || !list.lenses.length;
  if (list) {
    select.replaceChildren(...list.lenses.map((l) => h("option", { value: l.id, selected: l.id === lens?.id }, l.title)));
    select.value = lens?.id ?? "";
  }
  const links = document.querySelectorAll("[data-view]");
  for (const a of links) {
    const v = a.dataset.view;
    if (list && lens) {
      if (v === "leaderboard") a.setAttribute("href", boardPath(list.id, lens.id));
      if (v === "judge") a.setAttribute("href", judgePath(list.id, lens.id));
    }
    if (v === state.view) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (list && lens) $(".brand").setAttribute("href", judgePath(list.id, lens.id));
}

function onLensChange(e) {
  const list = currentList();
  if (!list) return;
  const from = list.lenses.findIndex((l) => l.id === state.lensId);
  const to = list.lenses.findIndex((l) => l.id === e.target.value);
  const lens = list.lenses[to];
  if (!lens) return;
  const motion = to >= from ? "slide-next" : "slide-prev";
  if (state.view === "leaderboard") navigate(boardPath(list.id, lens.id));
  else navigate(judgePath(list.id, lens.id), { motion });
}

// ---- Theme ----

// The toggle always flips what you see. Landing back on the system's own theme drops the override, so Verdict
// follows prefers-color-scheme again (DSN-5).
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const systemTheme = () => (systemDark.matches ? "dark" : "light");
const effectiveTheme = () => document.documentElement.dataset.theme ?? systemTheme();

function applyTheme(theme) {
  if (theme === systemTheme()) theme = "system";
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  store.set("theme", theme === "system" ? null : theme);
  const label = `Switch to ${effectiveTheme() === "dark" ? "light" : "dark"} theme`;
  $("#theme-toggle").setAttribute("aria-label", label);
  $("#theme-toggle").title = `${label}${theme === "system" ? " (now following the system)" : ""}`;
  $("#menu-theme").textContent = label;
}
const cycleTheme = () => applyTheme(effectiveTheme() === "dark" ? "light" : "dark");

// ---- Menu (phone) ----

function closeMenu() {
  $("#menu-sheet").hidden = true;
  $("#menu-toggle").setAttribute("aria-expanded", "false");
}
function toggleMenu() {
  const sheet = $("#menu-sheet");
  sheet.hidden = !sheet.hidden;
  $("#menu-toggle").setAttribute("aria-expanded", String(!sheet.hidden));
  if (!sheet.hidden) sheet.querySelector("a")?.focus();
}

// ---- Judging ----

let els = null;

/** Arrow key caps drawn as SVG: the self-hosted Plex Mono subset has no U+2190/U+2192 glyphs. */
function arrow(dir) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", dir === "left" ? "M10 6H2.5M5.5 3 2.5 6l3 3" : dir === "right" ? "M2 6h7.5M6.5 3l3 3-3 3" : "M6 2v7.5M3 6.5l3 3 3-3");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.3");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

function keyCap(key) {
  if (key === "←") return h("kbd", { "aria-label": "Left arrow" }, arrow("left"));
  if (key === "→") return h("kbd", { "aria-label": "Right arrow" }, arrow("right"));
  if (key === "↓") return h("kbd", { "aria-label": "Down arrow" }, arrow("down"));
  return h("kbd", {}, key);
}

function keyHint(key, label, action) {
  return h("button", { class: "key-hint", type: "button", "data-action": action, onclick: () => act(action) }, keyCap(key), label);
}

function buildJudge() {
  const noteInput = h("input", { id: "note-input", type: "text", maxlength: "500", autocomplete: "off", enterkeyhint: "done", placeholder: "Note for this pair · Enter to stage · Esc to discard" });
  const noteForm = h("form", { class: "note-form", id: "note-form", hidden: true }, h("label", { class: "visually-hidden", for: "note-input" }, "Note for this pair"), noteInput);
  noteForm.addEventListener("submit", (e) => { e.preventDefault(); stageNote(noteInput.value); });
  noteInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setNote(""); closeNote(); acknowledge("Note discarded"); }
  });
  noteInput.addEventListener("blur", () => { if (!noteForm.hidden) setTimeout(() => { if (document.activeElement !== noteInput) closeNote(); }, 0); });

  const view = h("section", { class: "judge", "aria-labelledby": "question" },
    h("div", { class: "prompt" },
      h("h1", { class: "question", id: "question" }),
      h("p", { class: "staged-note", id: "staged-note", hidden: true }),
      noteForm,
      h("p", { class: "error-line", id: "error-line", role: "alert", hidden: true })),
    h("div", { class: "stage-wrap" }, h("div", { class: "stage", id: "stage", role: "group", "aria-labelledby": "question" })),
    h("footer", { class: "legend", id: "legend" },
      h("div", { class: "legend-keys" },
        keyHint("←", "left", "left"), keyHint("→", "right", "right"), keyHint("t", "tie", "tie"), keyHint("u", "undo", "undo"),
        keyHint("n", "note", "note"), keyHint("s", "skip", "skip"), keyHint("?", "keys", "keys")),
      h("p", { class: "legend-ack", id: "legend-ack", "aria-hidden": "true" }),
      h("p", { class: "progress-line", id: "progress-line" })),
    h("div", { class: "thumb-bar", role: "toolbar", "aria-label": "Judging actions" },
      h("button", { type: "button", "data-action": "undo", onclick: () => act("undo") }, "Undo"),
      h("button", { type: "button", class: "tie", "data-action": "tie", onclick: () => act("tie") }, "Tie"),
      h("button", { type: "button", class: "note-btn", "data-action": "note", onclick: () => act("note") }, "Note"),
      h("button", { type: "button", "data-action": "skip", onclick: () => act("skip") }, "Skip")));
  main.replaceChildren(view);
  els = {
    view, question: $("#question"), stage: $("#stage"), stagedNote: $("#staged-note"), noteForm, noteInput,
    error: $("#error-line"), legend: $("#legend"), ack: $("#legend-ack"), progress: $("#progress-line"), noteBtn: $(".note-btn", view),
  };
}

async function showJudge({ motion = null, fresh = true } = {}) {
  const list = currentList();
  const lens = currentLens();
  if (!els || fresh || !els.view.isConnected) buildJudge();
  if (!list || !lens) return;
  if (els.question.textContent !== lens.question) {
    els.question.textContent = lens.question;
    if (motion) { els.question.classList.remove("switching"); void els.question.offsetWidth; els.question.classList.add("switching"); }
  }
  setNote("");
  hideError();
  state.locked = true;
  try {
    const data = await api(`/api/lists/${enc(list.id)}/lenses/${enc(lens.id)}/pair`);
    if (state.view !== "judge" || state.lensId !== lens.id || state.listId !== list.id) return;
    state.progress = data.progress;
    renderProgress();
    if (!data.pair) return renderEmpty(data.empty);
    showPair(data.pair, motion ?? "arrive");
  } catch (err) {
    renderEmpty(`Couldn't load a pair. ${err.message}`);
  }
}

function renderEmpty(message) {
  state.pair = null;
  els.stage.className = "stage";
  els.view.classList.remove("has-dossiers");
  els.stage.replaceChildren(h("div", { class: "empty-state", style: "grid-column: 1 / -1" },
    h("p", {}, message),
    h("a", { class: "button primary", href: "/lists#import", "data-link": true }, "Import")));
}

function cardEl(item, side) {
  const bodyId = `card-body-${side}`;
  const preview = item.preview
    ? h("span", { class: "card-preview" }, h("img", { src: item.preview, alt: "", decoding: "async", draggable: "false" }))
    : null;
  const card = h("button", {
    class: `card${item.preview ? " has-preview" : ""}`,
    type: "button",
    "data-side": side,
    "data-item": item.id,
    "aria-label": `Choose ${item.title}`,
    "aria-describedby": item.body ? bodyId : null,
  },
    preview,
    h("span", { class: "card-title" }, item.title),
    item.domain || item.origin ? h("span", { class: "card-source" }, item.domain ?? item.origin) : null,
    item.body ? h("span", { class: "card-body", id: bodyId }, item.body) : null,
    h("span", { class: "card-side", "aria-hidden": "true" }, arrow(side)));
  // A preview that fails to load falls back to the text form, with no error mark (DSN-8).
  preview?.querySelector("img").addEventListener("error", () => { preview.remove(); card.classList.remove("has-preview"); });
  card.addEventListener("click", () => choose(side));
  return card;
}

// ---- Brand-kit dossier ----
// An item with a brand kit is judged on what it looks like: screenshots, a motion clip, its palette and its type.
// The dossier is an <article>, not a button, so its media switcher, swatches and link stay real controls; choosing is
// the explicit Choose button (or the keys). Every control here is a plain button, so ← → A B T S U never get eaten:
// the key handler runs in the capture phase and claims the shortcut before a focused <video> or button sees it.

const MEDIA_TABS = [
  { id: "hero", label: "Hero", alt: "desktop hero screenshot" },
  { id: "motion", label: "Motion", alt: "motion walkthrough" },
  { id: "mid", label: "Mid-page", alt: "desktop mid-page screenshot" },
  { id: "mobile", label: "Mobile", alt: "mobile screenshot" },
];

const svgEl = (viewBox, d, extra = {}) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  for (const [k, v] of Object.entries({ fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linecap": "round", "stroke-linejoin": "round", ...extra })) path.setAttribute(k, v);
  svg.append(path);
  return svg;
};
const externalIcon = () => svgEl("0 0 12 12", "M4.5 2.5h5v5M9.5 2.5 3 9");
const expandIcon = () => svgEl("0 0 14 14", "M8.5 2h3.5v3.5M12 2 8 6M5.5 12H2V8.5M2 12l4-4");

/** "Zalando Sans-c8107d83ff0d568d" → "Zalando Sans"; "__Inter_a1b2c3" → "Inter". */
function fontName(family) {
  return String(family ?? "").replace(/["']/g, "").replace(/^_+/, "").replace(/[-_][0-9a-f]{6,}$/i, "").replace(/_/g, " ").trim() || "Unnamed";
}

/** background → Background, ink-primary → Ink, ink-secondary → Muted ink, accent-2 → Accent 2. */
function roleLabel(role) {
  const map = { background: "Background", surface: "Surface", "ink-primary": "Ink", ink: "Ink", "ink-secondary": "Muted ink", accent: "Accent", border: "Border" };
  if (map[role]) return map[role];
  const words = String(role).split("-");
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

const siteHost = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

function mediaNode(kit, tab, title) {
  const src = kit.media[tab];
  const meta = MEDIA_TABS.find((t) => t.id === tab);
  if (tab === "motion") {
    const video = h("video", {
      class: "media-video", src, muted: true, loop: true, playsinline: true, controls: true, preload: "metadata",
      autoplay: reduceMotion.matches ? null : true, poster: kit.media.hero, "aria-label": `${title} ${meta.alt}`,
      disablepictureinpicture: true, controlslist: "nodownload noremoteplayback",
    });
    video.muted = true; // the attribute alone does not mute a node created from script
    // Never let a video keep keyboard focus after a pointer interaction: the shortcut keys belong to judging.
    video.addEventListener("pointerup", () => setTimeout(() => video.blur(), 0));
    return video;
  }
  return h("img", { class: `media-img${tab === "mobile" ? " is-mobile" : ""}`, src, alt: `${title}: ${meta.alt}`, decoding: "async", draggable: "false" });
}

function swatchEl(color, title) {
  const hex = color.hex;
  const hexLabel = h("span", { class: "swatch-hex" }, hex);
  const btn = h("button", {
    class: "swatch", type: "button", style: `--swatch: ${hex}`,
    title: `${roleLabel(color.role)} ${hex}${color.usage ? ` · ${color.usage}` : ""} · click to copy`,
    "aria-label": `${title} ${roleLabel(color.role)} ${hex}. Copy hex.`,
  }, h("span", { class: "swatch-chip", "aria-hidden": "true" }), h("span", { class: "swatch-role" }, roleLabel(color.role)), hexLabel);
  let timer = 0;
  btn.addEventListener("click", async (e) => {
    e.stopPropagation();
    let ok = false;
    try { await navigator.clipboard.writeText(hex); ok = true; } catch {}
    clearTimeout(timer);
    btn.classList.add("copied");
    hexLabel.textContent = ok ? "Copied" : hex;
    announce(ok ? `Copied ${hex}` : `Couldn't copy; the hex is ${hex}`);
    if (els) acknowledge(ok ? `Copied ${hex} · ${title} ${roleLabel(color.role).toLowerCase()}` : `Couldn't copy ${hex}`, 1600);
    timer = setTimeout(() => { btn.classList.remove("copied"); hexLabel.textContent = hex; }, 1200);
  });
  return h("li", {}, btn);
}

function specimenRow(label, face, cap) {
  if (!face) {
    return h("div", { class: "spec-row is-empty" },
      h("dt", {}, h("span", { class: "spec-label" }, label)),
      h("dd", {}, h("span", { class: "spec-none" }, "None on the captured page")));
  }
  const size = Math.round(face.size_px * 10) / 10;
  const shown = Math.min(face.size_px, cap);
  const sample = h("span", { class: "spec-sample" }, (face.sample || "The quick brown fox jumps over the lazy dog").trim());
  sample.style.fontFamily = face.stack || `"${face.family}"`;
  sample.style.fontWeight = String(face.weight);
  sample.style.fontSize = `${shown}px`;
  const ls = /^(-?[\d.]+)px$/.exec(face.letter_spacing ?? "");
  if (ls) sample.style.letterSpacing = `${(Number(ls[1]) * shown / face.size_px).toFixed(2)}px`;
  if (face.text_transform && face.text_transform !== "none") sample.style.textTransform = face.text_transform;
  return h("div", { class: "spec-row" },
    h("dt", {},
      h("span", { class: "spec-label" }, label),
      h("span", { class: "spec-meta" }, `${fontName(face.family)} · ${face.weight} · ${size}px`)),
    h("dd", {}, sample));
}

function dossierEl(item, side) {
  const kit = item.brandKit;
  const titleId = `dossier-title-${side}`;
  const bodyId = `card-body-${side}`;
  const tabs = MEDIA_TABS.filter((t) => kit.media[t.id]);
  let current = tabs.some((t) => t.id === state.mediaTab[side]) ? state.mediaTab[side] : "hero";
  const frame = h("div", { class: "media-frame", "data-tab": current });
  const tabButtons = tabs.map((t) => h("button", { class: "media-tab", type: "button", "data-tab": t.id, "aria-pressed": String(t.id === current) }, t.label));
  const cache = new Map();

  const show = (tab) => {
    current = tab;
    state.mediaTab[side] = tab;
    frame.dataset.tab = tab;
    for (const b of tabButtons) b.setAttribute("aria-pressed", String(b.dataset.tab === tab));
    for (const v of frame.querySelectorAll("video")) v.pause();
    let node = cache.get(tab);
    if (!node) {
      node = mediaNode(kit, tab, item.title);
      cache.set(tab, node);
    }
    const open = tab === "motion" ? null : h("button", { class: "media-open", type: "button", "aria-label": `Expand ${item.title} ${MEDIA_TABS.find((t) => t.id === tab).alt}`, onclick: () => openLightbox(item, tab) }, node);
    frame.replaceChildren(open ?? node);
    if (tab === "motion" && !reduceMotion.matches) node.play?.().catch(() => {});
  };
  tabButtons.forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));

  const site = kit.site;
  const article = h("article", {
    class: "card dossier",
    "data-side": side,
    "data-item": item.id,
    "data-theme-captured": kit.theme,
    "aria-labelledby": titleId,
    "aria-describedby": item.body ? bodyId : null,
  },
    h("header", { class: "dossier-head" },
      h("div", { class: "dossier-id" },
        h("h2", { class: "card-title", id: titleId }, item.title),
        h("a", { class: "site-link", href: site, target: "_blank", rel: "noopener noreferrer", title: `Open ${site} in a new tab` },
          h("span", {}, siteHost(site)), externalIcon(), h("span", { class: "visually-hidden" }, " (opens in a new tab)"))),
      h("button", { class: "choose", type: "button", "data-action": side, "aria-label": `Choose ${item.title}` },
        h("span", {}, "Choose"), side === "left" ? keyCap("A") : keyCap("B"))),
    item.body ? h("p", { class: "card-body", id: bodyId }, item.body) : null,
    h("section", { class: "dossier-media", "aria-label": `${item.title} screenshots and motion` },
      h("div", { class: "media-bar" },
        h("div", { class: "media-tabs", role: "group", "aria-label": `${item.title} media` }, ...tabButtons),
        h("button", { class: "media-expand", type: "button", "aria-label": `Expand ${item.title} media`, title: "Expand (Esc to close)", onclick: () => openLightbox(item, current) }, expandIcon())),
      frame),
    h("section", { class: "dossier-palette", "aria-label": `${item.title} colour scheme` },
      h("ul", { class: "swatches" }, ...kit.colors.map((c) => swatchEl(c, item.title)))),
    h("section", { class: "dossier-type", "aria-label": `${item.title} typography` },
      h("dl", { class: "specimen" },
        specimenRow("Display", kit.type.display, 24),
        specimenRow("Body", kit.type.body, 15),
        specimenRow("Mono", kit.type.mono, 13))));
  $(".choose", article).addEventListener("click", () => choose(side));
  // A screenshot that fails to load shows the muted frame rather than a broken-image mark (DSN-8).
  frame.addEventListener("error", (e) => { if (e.target instanceof HTMLImageElement) e.target.classList.add("failed"); }, true);
  show(current);
  return article;
}

// ---- Lightbox ----

let lightbox = null;

function buildLightbox() {
  const media = h("div", { class: "lightbox-media" });
  const caption = h("p", { class: "lightbox-caption", id: "lightbox-caption" });
  const tabs = h("div", { class: "media-tabs", role: "group", "aria-label": "Media" });
  const close = h("button", { class: "button lightbox-close", type: "button" }, "Close ", h("kbd", {}, "Esc"));
  const dialog = h("dialog", { class: "lightbox", id: "lightbox", "aria-labelledby": "lightbox-caption" },
    h("div", { class: "lightbox-bar" }, caption, tabs, close),
    media);
  close.addEventListener("click", () => dialog.close());
  // A click on the scrim (the dialog box itself, outside its content) closes it.
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => { for (const v of media.querySelectorAll("video")) v.pause(); media.replaceChildren(); });
  document.body.append(dialog);
  lightbox = { dialog, media, caption, tabs };
  return lightbox;
}

function openLightbox(item, tab) {
  const lb = lightbox ?? buildLightbox();
  const kit = item.brandKit;
  const render = (t) => {
    const node = mediaNode(kit, t, item.title);
    node.classList.add("lightbox-node");
    lb.media.replaceChildren(node);
    lb.media.dataset.tab = t;
    lb.caption.textContent = `${item.title} · ${MEDIA_TABS.find((x) => x.id === t).label}`;
    for (const b of lb.tabs.children) b.setAttribute("aria-pressed", String(b.dataset.tab === t));
    if (t === "motion" && !reduceMotion.matches) node.play?.().catch(() => {});
  };
  lb.tabs.replaceChildren(...MEDIA_TABS.filter((t) => kit.media[t.id]).map((t) => h("button", { class: "media-tab", type: "button", "data-tab": t.id, onclick: () => render(t.id) }, t.label)));
  render(tab);
  if (!lb.dialog.open) lb.dialog.showModal();
  lb.tabs.querySelector('[aria-pressed="true"]')?.focus();
}

/** Put a pair on screen. Keys open once it is at least half visible ([JUDGE-3]); earlier presses are dropped. */
function showPair(pair, motion = "arrive") {
  state.pair = pair;
  const dossier = Boolean(pair.left.brandKit && pair.right.brandKit);
  els.stage.className = dossier ? "stage dossiers" : "stage";
  els.view.classList.toggle("has-dossiers", dossier);
  const render = (item, side) => (dossier ? dossierEl(item, side) : cardEl(item, side));
  els.stage.replaceChildren(render(pair.left, "left"), render(pair.right, "right"));
  if (motion) { void els.stage.offsetWidth; els.stage.classList.add(motion); }
  state.shownAt = performance.now();
  state.locked = true;
  const halfVisible = reduceMotion.matches ? 60 : 100;
  setTimeout(() => { if (state.pair === pair) state.locked = false; }, motion ? halfVisible : 0);
}

function renderProgress() {
  if (els?.progress) els.progress.textContent = state.progress?.text ?? "";
}

function acknowledge(text, ms = 2200) {
  if (!els) return;
  clearTimeout(state.ackTimer);
  els.ack.textContent = text;
  els.legend.classList.add("acknowledging");
  state.ackTimer = setTimeout(() => els.legend.classList.remove("acknowledging"), ms);
}

function showError(text) {
  els.error.hidden = true;
  els.error.textContent = text;
  void els.error.offsetWidth;
  els.error.hidden = false;
}
function hideError() { if (els) els.error.hidden = true; }

function setNote(text) {
  state.note = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (!els) return;
  els.stagedNote.hidden = !state.note;
  els.stagedNote.textContent = state.note ? `Note: ${state.note}` : "";
  els.noteBtn?.classList.toggle("staged", Boolean(state.note));
}
function openNote() {
  if (!state.pair) return;
  els.noteForm.hidden = false;
  els.stagedNote.hidden = true;
  els.noteInput.value = state.note;
  els.noteInput.focus();
}
function closeNote() {
  els.noteForm.hidden = true;
  els.stagedNote.hidden = !state.note;
}
function stageNote(text) {
  setNote(text);
  closeNote();
  if (state.note) { acknowledge("Note staged for this pair"); announce(`Note staged: ${state.note}`); }
}

const apiLens = () => `/api/lists/${enc(state.listId)}/lenses/${enc(state.lensId)}`;

/** Cast a judgment for the pair on screen now. */
async function choose(outcome) {
  if (state.locked || state.inFlight || !state.pair) return;
  const pair = state.pair;
  state.inFlight = true;
  state.locked = true;
  const ms = Math.round(performance.now() - state.shownAt);
  const [leftCard, rightCard] = els.stage.children;
  if (outcome === "tie") { leftCard.classList.add("chosen"); rightCard.classList.add("chosen"); }
  else {
    (outcome === "left" ? leftCard : rightCard).classList.add("chosen");
    (outcome === "left" ? rightCard : leftCard).classList.add("dimmed");
  }
  hideError();
  const started = performance.now();
  try {
    const res = await api(`${apiLens()}/votes`, { method: "POST", body: { left: pair.left.id, right: pair.right.id, outcome, note: state.note || undefined, ms } });
    await sleep(Math.max(0, 80 - (performance.now() - started)));
    setNote("");
    const [w, l] = outcome === "right" ? [pair.right, pair.left] : [pair.left, pair.right];
    const said = outcome === "tie" ? `${pair.left.title} and ${pair.right.title} tied` : `${w.title} over ${l.title}`;
    acknowledge(`${said} · u to undo`);
    state.progress = res.next.progress;
    renderProgress();
    bumpJudgments(1);
    if (!res.next.pair) { renderEmpty(res.next.empty); announce(`${said}.`); return; }
    showPair(res.next.pair, "arrive");
    announce(`${outcome === "tie" ? said : `Chose ${said}`}. Press U to undo. New pair: ${res.next.pair.left.title} or ${res.next.pair.right.title}.`);
  } catch (err) {
    leftCard.classList.remove("chosen", "dimmed");
    rightCard.classList.remove("chosen", "dimmed");
    showError("Couldn't save that judgment. It's back on screen; try again.");
    announce("Couldn't save that judgment. It's back on screen; try again.");
    state.locked = false;
  } finally {
    state.inFlight = false;
  }
}

/** Undo: the server appends a retraction; the retracted pair returns with the same sides and note ([JUDGE-5]). */
async function undo() {
  if (state.inFlight) return;
  state.inFlight = true;
  state.locked = true;
  try {
    const res = await api(`${apiLens()}/undo`, { method: "POST", body: {} });
    if (!res.retracted) { acknowledge("Nothing to undo in this lens"); state.locked = !state.pair; return; }
    hideError();
    showPair({ left: res.restored.left, right: res.restored.right }, "return");
    setNote(res.restored.note);
    state.progress = res.progress;
    renderProgress();
    bumpJudgments(-1);
    acknowledge("Judgment undone");
    announce(`Judgment undone. Back to ${res.restored.left.title} or ${res.restored.right.title}.`);
  } catch (err) {
    showError("Couldn't undo that judgment. Nothing changed; try again.");
    if (state.pair) state.locked = false;
  } finally {
    state.inFlight = false;
  }
}

/** Skip: show a different pair without recording anything. */
async function skip() {
  if (state.locked || state.inFlight || !state.pair) return;
  const pair = state.pair;
  state.inFlight = true;
  state.locked = true;
  state.skipSalt += 1;
  try {
    const res = await api(`${apiLens()}/pair?skip=${enc(`${pair.left.id}~${pair.right.id}`)}&salt=${state.skipSalt}`);
    if (!res.pair) return renderEmpty(res.empty);
    showPair(res.pair, "arrive");
    acknowledge("Skipped, nothing recorded");
    announce(`Skipped. New pair: ${res.pair.left.title} or ${res.pair.right.title}.`);
  } catch {
    showError("Couldn't load another pair. Try again.");
    state.locked = false;
  } finally {
    state.inFlight = false;
  }
}

function bumpJudgments(delta) {
  const list = currentList();
  if (list) list.judgments = Math.max(0, (list.judgments ?? 0) + delta);
}

function act(action) {
  if (action === "left" || action === "right" || action === "tie") return choose(action);
  if (action === "undo") return undo();
  if (action === "skip") return skip();
  if (action === "note") return openNote();
  if (action === "keys") return $("#keys-sheet").showModal();
}

const KEYMAP = {
  ArrowLeft: "left", 1: "left", a: "left", A: "left",
  ArrowRight: "right", 2: "right", b: "right", B: "right", l: "right", L: "right",
  t: "tie", T: "tie", "=": "tie", ArrowDown: "tie",
  u: "undo", U: "undo", z: "undo", Z: "undo",
  n: "note", N: "note",
  " ": "skip", s: "skip", S: "skip",
  "?": "keys",
};

function inTextField(target) {
  return target instanceof Element && Boolean(target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']"));
}

function onKeyDown(e) {
  if (e.key === "Escape" && !$("#menu-sheet").hidden) { closeMenu(); $("#menu-toggle").focus(); return; }
  if (state.view !== "judge" || !els) return;
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  if (inTextField(e.target) || $("#keys-sheet").open || lightbox?.dialog.open) return; // never while typing ([JUDGE-1])
  const action = KEYMAP[e.key];
  if (!action) return;
  // Claimed in the capture phase: a focused <video> (seek/play) or button never sees a judging key.
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat) return; // holding a key casts one judgment, not a burst ([JUDGE-3])
  act(action);
}

// Space and Enter on a focused button would otherwise also "click" it on keyup.
function onKeyUp(e) {
  if (state.view === "judge" && e.key === " " && !inTextField(e.target) && (e.target instanceof HTMLButtonElement || e.target instanceof HTMLMediaElement)) e.preventDefault();
}

// ---- Leaderboard ----

function skeletonRows(n = 6) {
  return h("div", { "aria-busy": "true", "aria-label": "Loading" }, ...Array.from({ length: n }, () => h("div", { class: "skeleton" })));
}

async function showLeaderboard() {
  els = null;
  const list = currentList();
  const lens = currentLens();
  if (!list || !lens) return showLists();
  const base = `/api/lists/${enc(list.id)}/lenses/${enc(lens.id)}`;
  const judgeQ = state.boardJudge === "me" ? "" : `?judge=${enc(state.boardJudge)}`;
  const exports = h("div", { class: "page-actions" },
    h("a", { class: "button", href: `/api/lists/${enc(list.id)}/votes.jsonl`, download: `${list.id}.votes.jsonl` }, "Export votes.jsonl"),
    h("a", { class: "button", href: `${base}/export/eval-trial.jsonl${judgeQ}`, download: `${list.id}.${lens.id}.eval-trial.jsonl` }, "Export eval-trial/v1"),
    h("a", { class: "button", href: `${base}/export/elo.json${judgeQ}`, download: `${list.id}.${lens.id}.elo.json` }, "Export elo/v1"));
  const body = h("div", { class: "board-wrap" }, skeletonRows());
  const meta = h("div", { class: "meta-line" });
  main.replaceChildren(h("section", { class: "page", "aria-labelledby": "board-title" },
    h("div", { class: "page-head" },
      h("div", {},
        h("h1", { class: "page-title", id: "board-title" }, `${lens.title}`),
        h("p", { class: "page-sub" }, `${list.title} · ${lens.question}`)),
      exports),
    meta,
    body,
    h("p", { class: "board-foot" }, "Elo replayed from the vote log: K 32 for an item's first 10 judgments, then 16. The band is a 95% interval; ",
      h("span", { class: "band-label" }, "uncalibrated"), " under 3 judgments, ", h("span", { class: "band-label settled" }, "settled"), " within ±100 points.")));
  let data;
  const thumbs = new Map();
  try {
    const [board, items] = await Promise.all([api(`${base}/leaderboard${judgeQ}`), api(`/api/lists/${enc(list.id)}`).catch(() => null)]);
    data = board;
    // Visual lists rank what they look like: each row carries its hero screenshot or preview.
    for (const it of items?.items ?? []) { const src = it.brandKit?.media.hero ?? it.preview; if (src) thumbs.set(it.id, src); }
  } catch (err) {
    body.replaceChildren(h("p", { class: "import-status error" }, `Couldn't load the leaderboard. ${err.message}`));
    return;
  }
  if (state.view !== "leaderboard" || state.lensId !== lens.id) return;

  meta.replaceChildren(...[
    h("span", { class: "model" }, "Elo"),
    h("span", {}, `${data.judgments} ${data.judgments === 1 ? "judgment" : "judgments"}${data.judge === "all" ? " from every judge" : ""}`),
    data.progress?.text && data.judge !== "all" ? h("span", {}, data.progress.text) : null,
    data.judges.length > 1 ? judgePicker(data) : null,
    h("a", { class: "button quiet", href: judgePath(list.id, lens.id), "data-link": true }, "Judge this lens")].filter(Boolean));

  const lo = Math.min(...data.rows.map((r) => r.low));
  const hi = Math.max(...data.rows.map((r) => r.high));
  const span = Math.max(1, hi - lo);
  const pct = (x) => `${(((x - lo) / span) * 100).toFixed(2)}%`;
  const rows = data.rows.map((r, i) => h("tr", { style: `animation-delay: ${Math.min(i, 12) * 12}ms` },
    h("td", { class: "col-rank" }, r.rank),
    h("td", { class: "col-item" },
      h("div", { class: "item-line" },
        thumbs.has(r.id) ? h("img", { class: "item-thumb", src: thumbs.get(r.id), alt: "", decoding: "async", draggable: "false" }) : null,
        h("div", { class: "item-text" },
          h("div", { class: "item-name" }, r.title),
          h("span", { class: "item-sub" },
            h("span", { class: "record-inline" }, [r.wins, r.losses, r.ties].join("\u2060–\u2060"), h("span", { class: "visually-hidden" }, " wins, losses, ties"), " · "),
            `${r.games}\u00a0${r.games === 1 ? "judgment" : "judgments"}`),
          r.notes.length ? h("ul", { class: "item-notes", "aria-label": "Notes" }, ...r.notes.map((n) => h("li", {}, n))) : null))),
    h("td", { class: "col-rating" },
      h("div", { class: "rating-cell" },
        h("span", { class: "num" }, r.rating.toFixed(1)),
        h("div", { class: "band", role: "img", "aria-label": `95% interval ${Math.round(r.low)} to ${Math.round(r.high)}, ${r.band}` },
          h("span", { class: "band-axis" }),
          h("span", { class: "band-range", style: `left: ${pct(r.low)}; width: calc(${pct(r.high)} - ${pct(r.low)})` }),
          h("span", { class: `band-dot ${r.band}`, style: `left: ${pct(r.rating)}` })),
        h("span", { class: `band-label ${r.band}` }, r.band))),
    h("td", { class: "col-record" }, `${r.wins}–${r.losses}–${r.ties}`)));
  body.replaceChildren(h("table", { class: "board" },
    h("caption", { class: "visually-hidden" }, `${list.title}, ${lens.title}: Elo leaderboard`),
    h("thead", {}, h("tr", {},
      h("th", { class: "col-rank", scope: "col" }, "Rank"),
      h("th", { scope: "col" }, "Item"),
      h("th", { class: "col-rating", scope: "col" }, "Rating"),
      h("th", { class: "col-record", scope: "col" }, "W–L–T"))),
    h("tbody", {}, ...rows)));
}

function judgePicker(data) {
  const me = state.session?.judge;
  const select = h("select", { "aria-label": "Judge" },
    h("option", { value: "me", selected: state.boardJudge === "me" }, `You (${me})`),
    h("option", { value: "all", selected: state.boardJudge === "all" }, "All judges"),
    ...data.judges.filter((j) => j !== me).map((j) => h("option", { value: j, selected: state.boardJudge === j }, j)));
  select.addEventListener("change", () => { state.boardJudge = select.value; showLeaderboard(); });
  return select;
}

// ---- Lists & Import ----

async function refreshLists() {
  state.lists = (await api("/api/lists")).lists;
}

async function showLists() {
  els = null;
  try { await refreshLists(); } catch {}
  renderBar();
  const rows = state.lists.map((list) => {
    const lensId = list.id === state.listId ? state.lensId : store.get(`lens.${list.id}`) ?? list.lenses[0]?.id;
    const lens = list.lenses.find((l) => l.id === lensId) ?? list.lenses[0];
    const current = list.id === state.listId;
    return h("li", { class: "list-row" },
      h("div", {},
        h("a", { class: "list-title", href: lens ? judgePath(list.id, lens.id) : "/lists", "data-link": true }, list.title, current ? h("span", { class: "list-current" }, "current") : null),
        h("p", { class: "list-meta" }, `${list.itemCount} items · ${list.lenses.length} ${list.lenses.length === 1 ? "lens" : "lenses"} · ${list.judgments} ${list.judgments === 1 ? "judgment" : "judgments"}`),
        list.description ? h("p", { class: "list-desc" }, list.description) : null,
        h("div", { class: "lens-links", role: "group", "aria-label": `${list.title} lenses` },
          ...list.lenses.map((l) => h("a", { class: "lens-link", href: judgePath(list.id, l.id), "data-link": true, "aria-current": current && l.id === state.lensId ? "true" : null, title: l.question }, l.title)))),
      h("div", { class: "list-actions" },
        lens ? h("a", { class: "button", href: boardPath(list.id, lens.id), "data-link": true }, "Leaderboard") : null));
  });
  main.replaceChildren(h("section", { class: "page page-narrow", "aria-labelledby": "lists-title" },
    h("div", { class: "page-head" },
      h("div", {},
        h("h1", { class: "page-title", id: "lists-title" }, "Lists & Import"),
        h("p", { class: "page-sub" }, "Choose the list and lens to judge, or bring in a new list.")),
      h("div", { class: "page-actions" }, h("a", { class: "button", href: "#import" }, "Import a list"))),
    state.lists.length ? h("ul", { class: "lists" }, ...rows) : h("p", { class: "page-sub" }, "No lists yet. Import one below."),
    importForm()));
  if (location.hash === "#import") $("#import")?.scrollIntoView();
}

function importForm() {
  const text = h("textarea", { id: "import-text", spellcheck: "false", placeholder: "- **[Stripe](https://stripe.com)** — editorial product craft\n- **[Linear](https://linear.app)** — disciplined dark surfaces\n\nor JSON: [{\"title\": \"…\", \"body\": \"…\", \"url\": \"…\"}]" });
  const file = h("input", { type: "file", id: "import-file", accept: ".md,.markdown,.txt,.json,.jsonl,text/markdown,text/plain,application/json" });
  const fileName = h("span", { class: "file-name" });
  const dest = h("select", { id: "import-dest" }, h("option", { value: "" }, "A new list"), ...state.lists.map((l) => h("option", { value: l.id }, `Add to ${l.title}`)));
  const title = h("input", { type: "text", id: "import-title", maxlength: "200", placeholder: "Taken from the file's first heading" });
  const titleField = h("label", { class: "field" }, h("span", {}, "List title"), title);
  const lensTitle = h("input", { type: "text", id: "import-lens-title", maxlength: "80", placeholder: "Overall" });
  const lensQuestion = h("input", { type: "text", id: "import-lens-question", maxlength: "200", placeholder: "Which is better?" });
  const status = h("p", { class: "import-status", role: "status" });
  const preview = h("div", { class: "preview", id: "import-preview", hidden: true });
  const previewBtn = h("button", { class: "button", type: "submit" }, "Preview items");
  let detected = null;
  let section = "";

  const readFile = async (f) => {
    if (!f) return;
    if (f.size > 1_500_000) { status.className = "import-status error"; status.textContent = "That file is larger than 1.5 MB."; return; }
    text.value = await f.text();
    fileName.textContent = f.name;
    invalidate();
  };
  file.addEventListener("change", () => readFile(file.files[0]));
  text.addEventListener("dragover", (e) => { e.preventDefault(); text.classList.add("dragging"); });
  text.addEventListener("dragleave", () => text.classList.remove("dragging"));
  text.addEventListener("drop", (e) => { e.preventDefault(); text.classList.remove("dragging"); readFile(e.dataTransfer.files[0]); });
  text.addEventListener("input", () => invalidate());
  dest.addEventListener("change", () => { titleField.hidden = Boolean(dest.value); });

  function invalidate() {
    if (detected) { detected = null; preview.hidden = true; status.className = "import-status"; status.textContent = "Source changed. Preview again to see what will be added."; }
  }

  async function runPreview() {
    status.className = "import-status";
    status.textContent = "Reading…";
    try {
      detected = await api("/api/lists/import", { method: "POST", body: { text: text.value, preview: true, section: section || undefined } });
    } catch (err) {
      detected = null;
      preview.hidden = true;
      status.className = "import-status error";
      status.textContent = err.message;
      return;
    }
    if (!title.value && detected.title) title.placeholder = detected.title;
    status.textContent = "";
    renderPreview();
  }

  function renderPreview() {
    const boxes = detected.items.map((it) => h("input", { type: "checkbox", checked: true, value: String(it.index), "aria-describedby": `pv-${it.index}` }));
    const addBtn = h("button", { class: "button primary", type: "button" });
    const sync = () => {
      const n = boxes.filter((b) => b.checked).length;
      addBtn.textContent = n ? `Add ${n} ${n === 1 ? "item" : "items"}` : "Choose items to add";
      addBtn.disabled = n === 0;
    };
    boxes.forEach((b) => b.addEventListener("change", sync));
    const sectionPick = detected.sections.length
      ? h("select", { "aria-label": "Markdown section", class: "section-pick" },
        h("option", { value: "" }, "Every section"),
        ...detected.sections.map((s) => h("option", { value: s.title, selected: s.title === section }, `${"  ".repeat(Math.max(0, s.level - 2))}${s.title}`)))
      : null;
    sectionPick?.addEventListener("change", () => { section = sectionPick.value; runPreview(); });
    const all = h("button", { class: "button quiet", type: "button", onclick: () => { const on = boxes.some((b) => !b.checked); boxes.forEach((b) => { b.checked = on; }); sync(); } }, "Select all or none");
    addBtn.addEventListener("click", async () => {
      const select = boxes.filter((b) => b.checked).map((b) => Number(b.value));
      addBtn.disabled = true;
      status.className = "import-status";
      status.textContent = "Adding…";
      try {
        const res = await api("/api/lists/import", {
          method: "POST",
          body: {
            text: text.value, section: section || undefined, select,
            list: dest.value || undefined,
            title: title.value.trim() || detected.title || undefined,
            lens: lensTitle.value.trim() || lensQuestion.value.trim() ? { title: lensTitle.value.trim(), question: lensQuestion.value.trim() } : undefined,
            source: fileName.textContent || "pasted",
          },
        });
        await refreshLists();
        const lens = res.lenses.at(-1) ?? res.lenses[0];
        const parts = [`${res.added} added`, res.updated ? `${res.updated} updated` : null, res.unchanged ? `${res.unchanged} unchanged` : null].filter(Boolean).join(", ");
        status.replaceChildren(`${res.list.title}: ${parts}.`, " ", h("a", { href: judgePath(res.listId, (lens ?? {}).id ?? ""), "data-link": true }, "Start judging"));
        if (res.missing?.length) status.append(` ${res.missing.length} existing ${res.missing.length === 1 ? "item isn't" : "items aren't"} in this source; kept as they are.`);
        preview.hidden = true;
        detected = null;
        text.value = "";
        fileName.textContent = "";
        announce(`${res.list.title}: ${parts}.`);
        const keep = status.cloneNode(true);
        await showLists();
        const fresh = $("#import .import-status");
        if (fresh) { fresh.replaceWith(keep); keep.querySelector("a")?.focus(); }
      } catch (err) {
        status.className = "import-status error";
        status.textContent = err.message;
        addBtn.disabled = false;
      }
    });
    sync();
    preview.replaceChildren(
      h("div", { class: "preview-head" },
        h("span", {}, `${detected.items.length} ${detected.items.length === 1 ? "item" : "items"} detected · ${detected.format === "json" ? "JSON" : "Markdown"}`),
        h("div", { class: "page-actions" }, sectionPick, all)),
      h("ul", { class: "preview-list" }, ...detected.items.map((it, i) => h("li", { class: "preview-row" },
        h("label", {},
          boxes[i],
          h("span", { class: "preview-text" },
            h("span", { class: "preview-title" }, it.title),
            it.body || it.url ? h("span", { class: "preview-body", id: `pv-${it.index}` }, it.url ? new URL(it.url).hostname.replace(/^www\./, "") + (it.body ? ` · ${it.body}` : "") : it.body) : null),
          h("span", { class: "preview-kind" }, it.kind))))),
      h("div", { class: "preview-head" }, h("span", {}, "Nothing is written until you add."), addBtn));
    preview.hidden = false;
  }

  const form = h("form", { class: "import", id: "import-form" },
    h("label", { class: "field" }, h("span", {}, "Paste a list"), text, h("small", {}, "Markdown bullets (bold or linked titles, text after — becomes the description), Markdown tables, one item per line, or JSON / JSONL items.")),
    h("div", { class: "file-pick" }, h("label", { class: "button", for: "import-file" }, "Choose a file"), file, fileName),
    h("div", { class: "field-row" }, h("label", { class: "field" }, h("span", {}, "Destination"), dest), titleField),
    h("div", { class: "field-row" },
      h("label", { class: "field" }, h("span", {}, "Lens title"), lensTitle),
      h("label", { class: "field" }, h("span", {}, "Lens question"), lensQuestion)),
    h("div", { class: "import-actions" }, previewBtn, status),
    preview);
  form.addEventListener("submit", (e) => { e.preventDefault(); section = ""; runPreview(); });
  return h("section", { class: "import-section", id: "import", "aria-labelledby": "import-title" },
    h("h2", { class: "section-title", id: "import-title" }, "Import a list"),
    h("p", { class: "page-sub", style: "margin-bottom: 24px" }, "You'll see every detected item, and can leave any out, before anything is added."),
    form);
}

// ---- Boot ----

function wire() {
  window.addEventListener("keydown", onKeyDown, { capture: true });
  window.addEventListener("keyup", onKeyUp, { capture: true });
  document.addEventListener("click", (e) => {
    const a = e.target instanceof Element ? e.target.closest("a[data-link]") : null;
    if (a && !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      const url = new URL(a.href, location.href);
      if (url.origin === location.origin) {
        e.preventDefault();
        navigate(url.pathname + url.hash);
        if (url.hash) requestAnimationFrame(() => $(url.hash)?.scrollIntoView());
        else window.scrollTo(0, 0);
      }
    }
    const sheet = $("#menu-sheet");
    if (!sheet.hidden && e.target instanceof Element && !e.target.closest("#menu-sheet, #menu-toggle")) closeMenu();
  });
  window.addEventListener("popstate", () => route());
  $("#lens-select").addEventListener("change", onLensChange);
  $("#theme-toggle").addEventListener("click", cycleTheme);
  $("#menu-theme").addEventListener("click", cycleTheme);
  $("#menu-toggle").addEventListener("click", toggleMenu);
  phone.addEventListener("change", () => closeMenu());
  applyTheme(document.documentElement.dataset.theme ?? "system");
  systemDark.addEventListener("change", () => applyTheme(document.documentElement.dataset.theme ?? "system"));
  for (const k of document.querySelectorAll("#keys-sheet kbd")) if (["←", "→", "↓"].includes(k.textContent)) k.replaceWith(keyCap(k.textContent));
}

async function boot() {
  wire();
  try {
    const [session, lists] = await Promise.all([api("/api/session"), api("/api/lists")]);
    state.session = session;
    state.lists = lists.lists;
  } catch (err) {
    main.replaceChildren(h("div", { class: "empty-state" }, h("h1", { class: "page-title" }, "Verdict"), h("p", {}, `Couldn't reach Verdict. ${err.message}`)));
    return;
  }
  await route();
}

boot();
