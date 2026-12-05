import { showAnalyze } from "./analyze.js";
import { showDuels } from "./duels.js";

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

// Captured swatches, type and rating intervals use CSSOM rules under the strict style CSP.
const presentationSheet = new CSSStyleSheet();
document.adoptedStyleSheets = [...document.adoptedStyleSheets, presentationSheet];
const presentationRules = new Map();

function presentation(properties) {
  const key = JSON.stringify(properties);
  if (!presentationRules.has(key)) {
    const name = `presentation-${presentationRules.size}`;
    const index = presentationSheet.insertRule(`.${name} {}`, presentationSheet.cssRules.length);
    for (const [property, value] of Object.entries(properties)) {
      presentationSheet.cssRules[index].style.setProperty(property, value);
    }
    presentationRules.set(key, name);
  }
  return presentationRules.get(key);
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
  decks: [],
  listId: null,
  lensId: null,
  view: null,
  pair: null,
  progress: null,
  note: "",
  locked: false,
  inFlight: false,
  inFlightToken: null,
  navGen: 0,
  requestSeq: 0,
  shownAt: 0,
  skipSalt: 0,
  ackTimer: 0,
  boardJudge: "me",
  lastLensIndex: 0,
};

const currentList = () => state.lists.find((l) => l.id === state.listId) ?? null;
const currentLens = () => currentList()?.lenses.find((l) => l.id === state.lensId) ?? null;
const isCurrentView = (gen, view, listId = state.listId, lensId = state.lensId) =>
  state.navGen === gen && state.view === view && state.listId === listId && state.lensId === lensId;
const lensPath = (listId, lensId) => `/api/lists/${enc(listId)}/lenses/${enc(lensId)}`;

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

// ---- Routing (path + ?list=&lens= query + #list=&lens= / #listId hash) ----

function parseUrlParams(search, hash) {
  const out = { list: null, lens: null };
  const qs = new URLSearchParams(search || "");
  if (qs.get("list")) out.list = qs.get("list");
  if (qs.get("lens")) out.lens = qs.get("lens");
  const rawHash = (hash || "").replace(/^#/, "");
  if (rawHash && rawHash !== "import") {
    if (rawHash.includes("=")) {
      const hs = new URLSearchParams(rawHash);
      if (!out.list && hs.get("list")) out.list = hs.get("list");
      if (!out.lens && hs.get("lens")) out.lens = hs.get("lens");
    } else if (!out.list) {
      const [hList, hLens] = rawHash.split("/").map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
      if (state.lists.some((l) => l.id === hList)) {
        out.list = hList;
        if (hLens) out.lens = hLens;
      }
    }
  }
  return out;
}

function parse(pathname, search = location.search, hash = location.hash) {
  const parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const extra = parseUrlParams(search, hash);
  if (parts[0] === "app" && parts[1] === "duels") return { view: "duels" };
  if (parts[0] === "app" && ["analyze", "science"].includes(parts[1])) return { view: "analyze" };
  if (parts[0] === "app" && parts[1] === "rank") return { view: "leaderboard", list: extra.list, lens: extra.lens };
  if (parts[0] === "lists" || parts[1] === "lists") return { view: "lists" };
  if (parts[0] === "leaderboard") return { view: "leaderboard", list: parts[1] ?? extra.list, lens: parts[2] ?? extra.lens };
  if (parts[0] === "judge") return { view: "judge", list: parts[1] ?? extra.list, lens: parts[2] ?? extra.lens };
  return { view: "judge", list: extra.list, lens: extra.lens };
}

const judgePath = (list, lens) => `/judge/${enc(list)}/${enc(lens)}`;
const boardPath = (list, lens) => `/leaderboard/${enc(list)}/${enc(lens)}`;

function navigate(path, { replace = false, motion = null } = {}) {
  const current = location.pathname + location.search + location.hash;
  if (replace) history.replaceState({}, "", path);
  else if (path !== current) history.pushState({}, "", path);
  route({ motion });
}

const duelSelection = { lane: "human", ids: {} };
const experimentView = () => ["duels", "analyze"].includes(state.view);

async function route({ motion = null } = {}) {
  closeMenu();
  state.navGen += 1;
  state.requestSeq += 1;
  state.inFlight = false;
  state.inFlightToken = null;
  const r = parse(location.pathname, location.search, location.hash);
  const { list, lens } = resolve(r.list, r.lens);
  const previousView = state.view;
  state.view = r.view;
  state.listId = list?.id ?? null;
  state.lensId = lens?.id ?? null;
  remember();
  if (!experimentView() && r.view !== "lists" && list && lens && (location.pathname !== "/app" || location.search || location.hash)) {
    const canonical = r.view === "leaderboard" ? boardPath(list.id, lens.id) : judgePath(list.id, lens.id);
    if (location.pathname !== canonical || location.search) {
      history.replaceState({}, "", canonical);
    }
  }
  if (!list && !experimentView() && r.view !== "lists") { history.replaceState({}, "", "/lists"); state.view = "lists"; }
  renderBar();
  if (state.view === "judge") await showJudge({ motion, fresh: previousView !== "judge" });
  else if (state.view === "leaderboard") await showLeaderboard();
  else if (experimentView()) {
    const panel = h("div", { class: "vx-workspace" });
    main.replaceChildren(panel);
    if (state.view === "duels") {
      if (previousView !== "duels") refreshDecks({ soon: true });
      await showDuels(panel, api, state.session, duelSelection);
    }
    else await showAnalyze(panel, api);
  } else await showLists();
}

// ---- Top bar & All-Lists Switcher ----

function listTargetHref(list) {
  const remembered = list.id === state.listId ? state.lensId : store.get(`lens.${list.id}`);
  const lens = list.lenses.find((l) => l.id === remembered) ?? list.lenses[0];
  if (!lens) return "/lists";
  return state.view === "leaderboard" ? boardPath(list.id, lens.id) : judgePath(list.id, lens.id);
}

/** Decks from the server, or (offline from /api/decks) one deck per list × question with no counts. */
function deckRows() {
  if (state.decks.length) return state.decks;
  return state.lists.flatMap((l) => l.lenses.map((lens) => ({
    id: `${l.id}/${lens.id}`, kind: "list", list: l.id, lens: lens.id, title: l.title, label: lens.title,
    question: lens.question, entries: l.itemCount, pairs: (l.itemCount * (l.itemCount - 1)) / 2, judged: 0, unjudged: null,
  })));
}

let decksTimer = 0;
async function refreshDecks({ soon = false } = {}) {
  clearTimeout(decksTimer);
  const run = async () => {
    try { state.decks = (await api("/api/decks")).decks; } catch { return; }
    renderListSwitcher();
  };
  if (soon) decksTimer = setTimeout(run, 250);
  else await run();
}

/**
 * The Deck Queue: every list × question is one flat deck with a single question. Decks with unjudged pairs come first.
 * Deck chips keep data-list-tab so a list stays one click away from any mode.
 */
function renderListSwitcher() {
  const bar = $("#list-switcher-bar");
  const container = $("#list-switcher");
  if (!bar || !container) return;
  const showQueue = state.lists.length && ["judge", "leaderboard", "duels"].includes(state.view);
  if (!showQueue) {
    bar.hidden = true;
    container.replaceChildren();
    return;
  }
  bar.hidden = false;
  const rows = deckRows().filter((d) => d.kind !== "duels" || state.view !== "leaderboard");
  const open = rows.reduce((n, d) => n + (d.unjudged ?? 0), 0);
  $("#deck-queue-meta").textContent = state.decks.length
    ? `${rows.length} decks · ${open.toLocaleString("en")} unjudged ${open === 1 ? "pair" : "pairs"}`
    : `${rows.length} decks`;
  const tabs = rows.map((d) => {
    const duels = d.kind === "duels";
    const active = duels ? state.view === "duels" : d.list === state.listId && d.lens === state.lensId && state.view !== "duels";
    const href = duels ? "/app/duels" : state.view === "leaderboard" ? boardPath(d.list, d.lens) : judgePath(d.list, d.lens);
    const done = d.unjudged === 0;
    const count = d.unjudged === null ? `${d.entries} entries`
      : duels ? (d.unjudged ? `${d.unjudged} open` : "Nothing open")
        : done ? "All pairs judged" : `${d.unjudged.toLocaleString("en")} unjudged`;
    const share = d.pairs ? Math.min(1, d.judged / d.pairs) : 0;
    return h("a", {
      class: `list-tab deck-tab${active ? " is-active" : ""}${done ? " is-done" : ""}`,
      href,
      role: "listitem",
      "data-link": true,
      "data-list-tab": duels ? null : d.list,
      "data-deck": d.id,
      "aria-current": active ? "page" : null,
      title: d.question,
    },
      h("span", { class: "deck-tab-kicker" }, duels ? "Twin duels" : d.title),
      h("span", { class: "list-tab-name" }, d.label),
      h("span", { class: "deck-tab-foot" },
        h("span", { class: `deck-meter ${presentation({ "--share": share.toFixed(3) })}`, "aria-hidden": "true" }),
        h("span", { class: "list-tab-count" }, count)));
  });
  container.replaceChildren(...tabs);
  const activeEl = container.querySelector(".list-tab.is-active");
  if (activeEl && typeof activeEl.scrollIntoView === "function") {
    activeEl.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

const VERB_OF = { judge: "judge", duels: "judge", leaderboard: "rank", analyze: "analyze", lists: null };

function renderBar() {
  const list = currentList();
  const lens = currentLens();
  const crumb = state.view === "duels" ? "Twin duels" : state.view === "analyze" ? "Analyze"
    : state.view === "lists" ? "Decks & import" : list ? `${list.title} · ${lens?.title ?? ""}` : "";
  $("#crumb-list").textContent = crumb;
  document.title = state.view === "duels" || state.view === "analyze" || state.view === "lists" ? `${crumb} · Verdict`
    : list ? `${state.view === "leaderboard" ? "Rank" : "Judge"} · ${list.title} · Verdict` : "Verdict";
  const verb = VERB_OF[state.view] ?? null;
  for (const a of document.querySelectorAll("[data-view]")) {
    const v = a.dataset.view;
    if (list && lens) {
      if (v === "leaderboard") a.setAttribute("href", boardPath(list.id, lens.id));
      if (v === "judge") a.setAttribute("href", judgePath(list.id, lens.id));
    }
    const current = a.dataset.verb ? a.dataset.verb === verb : v === state.view || (v === "judge" && state.view === "duels");
    if (current) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  renderListSwitcher();
}

function switchLens(lensId) {
  const list = currentList();
  if (!list || lensId === state.lensId) return;
  const from = list.lenses.findIndex((l) => l.id === state.lensId);
  const to = list.lenses.findIndex((l) => l.id === lensId);
  const lens = list.lenses[to];
  if (!lens) return;
  const motion = to >= from ? "slide-next" : "slide-prev";
  if (state.view === "leaderboard") navigate(boardPath(list.id, lens.id));
  else navigate(judgePath(list.id, lens.id), { motion });
}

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

// ---- SVG Icons ----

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
const chevronDownIcon = () => svgEl("0 0 14 14", "M3.5 5.25 7 8.75l3.5-3.5");
const prevIcon = () => svgEl("0 0 14 14", "M8.75 3.5 5.25 7l3.5 3.5");
const nextIcon = () => svgEl("0 0 14 14", "M5.25 3.5 8.75 7l-3.5 3.5");

/** Arrow key caps drawn as SVG: the self-hosted Plex Mono subset has no U+2190/U+2192 glyphs. */
function arrow(dir) {
  return svgEl("0 0 12 12",
    dir === "left" ? "M10 6H2.5M5.5 3 2.5 6l3 3" : dir === "right" ? "M2 6h7.5M6.5 3l3 3-3 3" : "M6 2v7.5M3 6.5l3 3 3-3",
    { "stroke-width": "1.3" });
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

function chooseButton(side, titleId) {
  const left = side === "left";
  const label = left ? "Choose Left" : "Choose Right";
  return h("button", {
    class: "choose", type: "button", "data-action": side,
    "aria-label": label, "aria-describedby": titleId,
    "aria-keyshortcuts": left ? "ArrowLeft A" : "ArrowRight B",
    onclick: (e) => { e.stopPropagation(); choose(side); },
  }, h("span", {}, label), h("span", { class: "choose-keys" }, keyCap(left ? "←" : "→"), keyCap(left ? "A" : "B")));
}

// ---- Judging ----

let els = null;

/**
 * Render the explicit ranking question cleanly with emphasis on the dimension being judged (never innerHTML).
 * Preserves exact plain textContent while making dimensions like "product & business model" vs "way of working"
 * immediately unmistakable at a glance.
 */
function renderQuestionNode(el, question) {
  const text = String(question ?? "").trim();
  const focusMatch = /^(Which company's |Which reference |Which name )(.+?)(\s+—\s+.+)$/.exec(text);
  if (focusMatch) {
    el.replaceChildren(
      focusMatch[1],
      h("strong", { class: "question-focus" }, focusMatch[2]),
      focusMatch[3],
    );
    return;
  }
  const simpleMatch = /^(Which (?:company's|reference|name)\s+)([^?]+?)(\?)$/.exec(text);
  if (simpleMatch && simpleMatch[2].length <= 80) {
    el.replaceChildren(simpleMatch[1], simpleMatch[2], simpleMatch[3]);
    return;
  }
  el.textContent = text;
}

function renderArenaLenses(list, activeLens) {
  if (!els?.lensTabs) return;
  if (!list || list.lenses.length <= 1) {
    els.lensTabs.hidden = true;
    els.lensTabs.replaceChildren();
    return;
  }
  els.lensTabs.hidden = false;
  els.lensTabs.replaceChildren(
    ...list.lenses.map((l) => h("button", {
      class: `lens-tab${l.id === activeLens?.id ? " is-active" : ""}`,
      type: "button",
      "data-lens-tab": l.id,
      "aria-pressed": String(l.id === activeLens?.id),
      title: l.question,
      onclick: () => switchLens(l.id),
    }, l.title)),
  );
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
      h("p", { class: "prompt-meta" },
        h("span", { class: "prompt-deck", id: "prompt-deck" }),
        h("span", { class: "judge-chip", id: "judge-chip" })),
      h("h1", { class: "question", id: "question" }),
      h("div", { class: "lens-tabs", id: "lens-tabs", role: "group", "aria-label": "Other questions for these entries" }),
      h("p", { class: "staged-note", id: "staged-note", hidden: true }),
      noteForm,
      h("p", { class: "error-line", id: "error-line", role: "alert", hidden: true })),
    h("div", { class: "stage-wrap" }, h("div", { class: "stage", id: "stage", role: "group", "aria-labelledby": "question" })),
    h("footer", { class: "legend", id: "legend" },
      h("div", { class: "legend-keys" },
        keyHint("←", "left", "left"), keyHint("→", "right", "right"), keyHint("t", "tie", "tie"), keyHint("u", "undo", "undo"),
        keyHint("n", "gut note", "note"), keyHint("i", "inspect", "inspect"), keyHint("s", "skip", "skip"), keyHint("?", "keys", "keys")),
      h("p", { class: "legend-ack", id: "legend-ack", "aria-hidden": "true" }),
      h("p", { class: "progress-line", id: "progress-line" })),
    h("div", { class: "thumb-bar", role: "toolbar", "aria-label": "Judging actions" },
      h("button", { type: "button", "data-action": "undo", onclick: () => act("undo") }, "Undo"),
      h("button", { type: "button", class: "tie", "data-action": "tie", onclick: () => act("tie") }, "Tie"),
      h("button", { type: "button", class: "note-btn", "data-action": "note", onclick: () => act("note") }, "Note"),
      h("button", { type: "button", "data-action": "skip", onclick: () => act("skip") }, "Skip")));
  main.replaceChildren(view);
  els = {
    view, lensTabs: $("#lens-tabs"), question: $("#question"), deck: $("#prompt-deck"), judgeChip: $("#judge-chip"), stage: $("#stage"), stagedNote: $("#staged-note"), noteForm, noteInput,
    error: $("#error-line"), legend: $("#legend"), ack: $("#legend-ack"), progress: $("#progress-line"), noteBtn: $(".note-btn", view),
  };
}

async function showJudge({ motion = null, fresh = true } = {}) {
  const list = currentList();
  const lens = currentLens();
  if (!els || fresh || !els.view.isConnected) buildJudge();
  if (!list || !lens) return;
  const gen = state.navGen;
  const reqSeq = ++state.requestSeq;
  const listId = list.id;
  const lensId = lens.id;
  renderArenaLenses(list, lens);
  els.deck.textContent = `${list.title} · ${list.itemCount} ${list.itemCount === 1 ? "entry" : "entries"}`;
  const seat = state.session?.frontier_seat;
  els.judgeChip.textContent = seat ? `Frontier judge · ${seat.judge_model ?? "assigned seat"}` : "Human judge · blind";
  els.judgeChip.dataset.judge = seat ? "frontier" : "human";
  if (els.question.textContent !== lens.question) {
    renderQuestionNode(els.question, lens.question);
    if (motion) { els.question.classList.remove("switching"); void els.question.offsetWidth; els.question.classList.add("switching"); }
  }
  setNote("");
  hideError();
  state.pair = null;
  state.locked = true;
  try {
    const data = await api(`${lensPath(listId, lensId)}/pair`);
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    if (data.lens?.question && els.question.textContent !== data.lens.question) {
      renderQuestionNode(els.question, data.lens.question);
    }
    state.progress = data.progress;
    renderProgress();
    if (!data.pair) return renderEmpty(data.empty);
    showPair(data.pair, motion ?? "arrive");
  } catch (err) {
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    renderEmpty(`Couldn't load a pair. ${err.message}`);
  }
}

function renderEmpty(message) {
  state.pair = null;
  els.stage.className = "stage";
  els.view.classList.remove("has-dossiers");
  els.stage.replaceChildren(h("div", { class: "empty-state empty-stage" },
    h("p", {}, message),
    h("a", { class: "button primary", href: "/lists#import", "data-link": true }, "Import")));
}

// ---- Tight Comparison Cards + Progressive Disclosure (Carousel & Drawer) ----

function mediaTabs(kit) {
  const dark = kit.midTheme === "dark";
  return [
    { id: "hero", label: "Hero", alt: "desktop hero screenshot" },
    dark ? { id: "mid", label: "Dark", alt: "dark mode screenshot" }
      : { id: "mid", label: "Mid-page", alt: "desktop mid-page screenshot" },
    { id: "mobile", label: "Mobile", alt: "mobile screenshot" },
    { id: "motion", label: "Motion", alt: "motion walkthrough" },
  ].filter((tab) => kit.media[tab.id]);
}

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

function mediaNode(kit, { id, alt }, title) {
  const src = kit.media[id];
  if (id === "motion") {
    const video = h("video", {
      class: "media-video", src, muted: true, loop: true, playsinline: true, controls: true, preload: "metadata",
      poster: kit.media.hero, "aria-label": `${title} ${alt}`,
      disablepictureinpicture: true, controlslist: "nodownload noremoteplayback",
    });
    video.muted = true; // the attribute alone does not mute a node created from script
    // Never let a video keep keyboard focus after a pointer interaction: the shortcut keys belong to judging.
    video.addEventListener("pointerup", () => setTimeout(() => video.blur(), 0));
    return video;
  }
  return h("img", { class: `media-img${id === "mobile" ? " is-mobile" : ""}`, src, alt: `${title}: ${alt}`, decoding: "async", draggable: "false" });
}

function swatchEl(color, title) {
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
  const lh = face.line_height_px ? `/${Math.round(face.line_height_px * 10) / 10}` : "";
  const shown = Math.min(face.size_px, cap);
  const properties = {
    "font-family": face.stack || `"${face.family}"`,
    "font-weight": String(face.weight),
    "font-size": `${shown}px`,
  };
  const ls = /^(-?[\d.]+)px$/.exec(face.letter_spacing ?? "");
  if (ls) properties["letter-spacing"] = `${(Number(ls[1]) * shown / face.size_px).toFixed(2)}px`;
  if (face.text_transform && face.text_transform !== "none") properties["text-transform"] = face.text_transform;
  const sample = h("span", { class: `spec-sample ${presentation(properties)}` }, (face.sample || "The quick brown fox jumps over the lazy dog").trim());
  const stackLine = face.stack ? h("span", { class: "spec-stack", title: face.stack }, face.stack) : null;
  return h("div", { class: "spec-row" },
    h("dt", {},
      h("span", { class: "spec-label" }, label),
      h("span", { class: "spec-meta" }, `${fontName(face.family)} · ${face.weight} · ${size}${lh}px`)),
    h("dd", {}, sample, stackLine));
}

function buildMetadataRows(item) {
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

/**
 * Attach smooth progressive disclosure (CSS grid-row accordion) to a card.
 * Keeps collapsed content `inert` so keyboard focus never lands inside a closed drawer.
 */
function buildDrawer({ side, label, hint, content, onToggle }) {
  const drawerId = `drawer-${side}`;
  const inner = h("div", { class: "drawer-inner" }, content);
  const panel = h("div", { class: "disclosure-drawer", id: drawerId, "aria-hidden": "true" }, inner);
  panel.inert = true;
  const toggle = h("button", {
    class: "disclosure-toggle",
    type: "button",
    "aria-expanded": "false",
    "aria-controls": drawerId,
    "data-disclosure-toggle": side,
  },
    h("span", { class: "disclosure-label" }, label),
    h("span", { class: "disclosure-cue" },
      hint ? h("span", { class: "disclosure-hint" }, hint) : null,
      h("span", { class: "disclosure-chevron", "aria-hidden": "true" }, chevronDownIcon())));

  let open = false;
  const setOpen = (next) => {
    open = Boolean(next);
    toggle.setAttribute("aria-expanded", String(open));
    panel.classList.toggle("is-open", open);
    panel.setAttribute("aria-hidden", String(!open));
    panel.inert = !open;
    if (!open) {
      for (const v of panel.querySelectorAll("video")) v.pause();
    }
    onToggle?.(open);
  };
  toggle.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(!open);
  });
  return { toggle, panel, setOpen, isOpen: () => open };
}

function dossierEl(item, side) {
  const kit = item.brandKit;
  const titleId = `dossier-title-${side}`;
  const bodyId = `card-body-${side}`;
  const tabs = mediaTabs(kit);
  let current = "hero";

  const frame = h("div", { class: "media-frame", "data-tab": current });
  // The motion clip loops right on the card face, muted, in a corner inset; reduced motion shows its poster only.
  let inset = null;
  if (kit.media.motion) {
    const clip = h("video", {
      class: "motion-inset-video", src: kit.media.motion, muted: true, loop: true, playsinline: true, preload: "auto",
      autoplay: !reduceMotion.matches, tabindex: "-1", "aria-hidden": "true", disablepictureinpicture: true, poster: kit.media.hero,
    });
    clip.muted = true;
    inset = h("button", {
      class: "motion-inset", type: "button", "aria-label": `Play ${item.title} motion full size`,
      onclick: (e) => { e.stopPropagation(); show("motion"); },
    }, clip, h("span", { class: "motion-inset-label" }, h("span", { class: "motion-dot", "aria-hidden": "true" }), "Motion"));
  }
  const tabButtons = tabs.map((t) => h("button", { class: "media-tab", type: "button", "data-tab": t.id, "aria-pressed": String(t.id === current) }, t.label));
  const dotButtons = tabs.map((t, idx) => h("button", {
    class: "carousel-dot",
    type: "button",
    "data-tab": t.id,
    "aria-label": `Show ${t.label} (${idx + 1} of ${tabs.length})`,
    "aria-current": t.id === current ? "true" : null,
  }));
  const cache = new Map();

  const show = (tab) => {
    current = tab;
    const view = tabs.find((t) => t.id === tab);
    frame.dataset.tab = tab;
    for (const b of tabButtons) b.setAttribute("aria-pressed", String(b.dataset.tab === tab));
    for (const d of dotButtons) {
      if (d.dataset.tab === tab) d.setAttribute("aria-current", "true");
      else d.removeAttribute("aria-current");
    }
    for (const v of frame.querySelectorAll("video")) v.pause();
    let node = cache.get(tab);
    if (!node) {
      node = mediaNode(kit, view, item.title);
      cache.set(tab, node);
    }
    const openBtn = tab === "motion" ? null : h("button", {
      class: "media-open", type: "button",
      "aria-label": `Expand ${item.title} ${view.alt}`,
      onclick: (e) => { e.stopPropagation(); openLightbox(item, tab); },
    }, node);
    frame.replaceChildren(openBtn ?? node);
    if (inset) {
      inset.hidden = tab === "motion";
      const clip = inset.querySelector("video");
      if (inset.hidden || reduceMotion.matches) clip.pause();
      else clip.play().catch(() => {});
    }
    if (tab === "motion" && !reduceMotion.matches) node.play().catch(() => {});
  };

  const step = (delta) => {
    const idx = tabs.findIndex((t) => t.id === current);
    const next = tabs[(idx + delta + tabs.length) % tabs.length];
    if (next) show(next.id);
  };

  tabButtons.forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); show(b.dataset.tab); }));
  dotButtons.forEach((d) => d.addEventListener("click", (e) => { e.stopPropagation(); show(d.dataset.tab); }));

  const metaRows = buildMetadataRows(item);
  const typeRows = [
    specimenRow("Display", kit.type.display, 24),
    kit.type.heading ? specimenRow("Heading", kit.type.heading, 19) : null,
    specimenRow("Body", kit.type.body, 15),
    specimenRow("Mono", kit.type.mono, 13),
  ].filter(Boolean);

  const media = h("section", { class: "dossier-media", "aria-label": `${item.title} screenshots and motion` },
    h("div", { class: "media-stack" }, frame, inset),
    h("div", { class: "carousel-nav" },
      h("div", { class: "media-tabs", role: "group", "aria-label": `${item.title} media` }, ...tabButtons),
      h("div", { class: "carousel-dots", role: "group", "aria-label": `${item.title} slide indicators` }, ...dotButtons),
      h("div", { class: "carousel-controls" },
        h("button", { class: "icon-button carousel-step carousel-prev", type: "button", "aria-label": `Previous ${item.title} capture`, onclick: (e) => { e.stopPropagation(); step(-1); } }, prevIcon()),
        h("button", { class: "icon-button carousel-step carousel-next", type: "button", "aria-label": `Next ${item.title} capture`, onclick: (e) => { e.stopPropagation(); step(1); } }, nextIcon()),
        h("button", { class: "icon-button media-expand", type: "button", "aria-label": `Expand ${item.title} media`, title: "Expand (Esc to close)", onclick: (e) => { e.stopPropagation(); openLightbox(item, current); } }, expandIcon()))));

  const drawerContent = h("div", { class: "drawer-sections" },
    h("section", { class: "drawer-section dossier-palette", "aria-label": `${item.title} colour scheme` },
      h("div", { class: "drawer-section-head" },
        h("span", { class: "drawer-section-title" }, "Palette"),
        h("span", { class: "drawer-section-meta" }, `${kit.colors.length} tokens · click to copy`)),
      h("ul", { class: "swatches" }, ...kit.colors.map((c) => swatchEl(c, item.title)))),
    h("section", { class: "drawer-section dossier-type", "aria-label": `${item.title} typography` },
      h("div", { class: "drawer-section-head" },
        h("span", { class: "drawer-section-title" }, "Typography"),
        h("span", { class: "drawer-section-meta" }, "Rendered stack preview")),
      h("dl", { class: "specimen" }, ...typeRows)),
    h("section", { class: "drawer-section drawer-notes", "aria-label": `${item.title} notes and metadata` },
      h("div", { class: "drawer-section-head" }, h("span", { class: "drawer-section-title" }, "Notes & metadata")),
      item.body ? h("p", { class: "drawer-full-body" }, item.body) : null,
      metaRows.length ? h("dl", { class: "drawer-kv" }, ...metaRows.map(([k, v]) => h("div", { class: "drawer-kv-row" }, h("dt", {}, k), h("dd", {}, v)))) : null,
      h("div", { class: "drawer-links" },
        h("a", { class: "drawer-link", href: kit.site, target: "_blank", rel: "noopener noreferrer" },
          h("span", {}, `Visit ${siteHost(kit.site)}`), externalIcon()),
        item.url && item.url !== kit.site
          ? h("a", { class: "drawer-link", href: item.url, target: "_blank", rel: "noopener noreferrer" },
            h("span", {}, `Reference: ${siteHost(item.url)}`), externalIcon())
          : null)));

  const drawer = buildDrawer({
    side,
    label: "Inspect brand kit & notes",
    hint: `${kit.colors.length} colours`,
    content: drawerContent,
    onToggle: (open) => article.classList.toggle("is-expanded", open),
  });

  const site = kit.site;
  const article = h("article", {
    class: "card dossier",
    "data-side": side,
    "data-item": item.id,
    "data-theme-captured": kit.theme,
    "aria-labelledby": titleId,
    "aria-describedby": item.body ? bodyId : null,
  },
    media,
    h("div", { class: "card-summary" },
      h("header", { class: "dossier-head" },
        h("div", { class: "dossier-id" },
          h("h2", { class: "card-title", id: titleId }, item.title),
          h("a", { class: "site-link", href: site, target: "_blank", rel: "noopener noreferrer", title: `Open ${site} in a new tab` },
            h("span", {}, siteHost(site)), externalIcon(), h("span", { class: "visually-hidden" }, " (opens in a new tab)"))),
        chooseButton(side, titleId)),
      item.body ? h("p", { class: "card-body", id: bodyId }, item.body) : null),
    drawer.toggle,
    drawer.panel);

  // A screenshot that fails to load shows the muted frame rather than a broken-image mark (DSN-8).
  frame.addEventListener("error", (e) => { if (e.target instanceof HTMLImageElement) e.target.classList.add("failed"); }, true);
  show(current);
  return article;
}

function cardEl(item, side) {
  const titleId = `card-title-${side}`;
  const bodyId = `card-body-${side}`;
  const metaRows = buildMetadataRows(item);
  const hasDrawer = Boolean(item.preview || item.url || metaRows.length || (item.body && item.body.length > 140));

  const preview = item.preview
    ? h("div", { class: "card-preview" },
      h("button", {
        class: "hero-open", type: "button",
        "aria-label": `Expand ${item.title} preview`,
        onclick: (e) => { e.stopPropagation(); openPreviewLightbox(item); },
      },
        h("img", { src: item.preview, alt: `${item.title} preview`, decoding: "async", draggable: "false" }),
        h("span", { class: "hero-zoom-cue", "aria-hidden": "true" }, expandIcon())))
    : null;

  let drawer = null;
  if (hasDrawer) {
    const drawerContent = h("div", { class: "drawer-sections" },
      item.preview
        ? h("section", { class: "drawer-section", "aria-label": `${item.title} visual preview` },
          h("div", { class: "drawer-section-head" },
            h("span", { class: "drawer-section-title" }, "Captured preview"),
            h("button", { class: "icon-button media-expand", type: "button", "aria-label": `Expand ${item.title} preview`, title: "Expand (Esc to close)", onclick: (e) => { e.stopPropagation(); openPreviewLightbox(item); } }, expandIcon())),
          h("div", { class: "media-frame" },
            h("button", { class: "media-open", type: "button", "aria-label": `Expand ${item.title} preview`, onclick: (e) => { e.stopPropagation(); openPreviewLightbox(item); } },
              h("img", { class: "media-img", src: item.preview, alt: `${item.title} preview`, decoding: "async", draggable: "false" }))))
        : null,
      h("section", { class: "drawer-section drawer-notes", "aria-label": `${item.title} notes and metadata` },
        h("div", { class: "drawer-section-head" }, h("span", { class: "drawer-section-title" }, "Notes & metadata")),
        item.body ? h("p", { class: "drawer-full-body" }, item.body) : null,
        metaRows.length ? h("dl", { class: "drawer-kv" }, ...metaRows.map(([k, v]) => h("div", { class: "drawer-kv-row" }, h("dt", {}, k), h("dd", {}, v)))) : null,
        item.url
          ? h("div", { class: "drawer-links" },
            h("a", { class: "drawer-link", href: item.url, target: "_blank", rel: "noopener noreferrer" },
              h("span", {}, `Visit ${item.domain ?? siteHost(item.url)}`), externalIcon()))
          : null));

    const hintParts = [];
    if (item.preview) hintParts.push("preview");
    if (metaRows.length) hintParts.push(`${metaRows.length} fields`);
    drawer = buildDrawer({
      side,
      label: "Inspect notes & metadata",
      hint: hintParts.join(" · ") || "full details",
      content: drawerContent,
      onToggle: (open) => card.classList.toggle("is-expanded", open),
    });
  }

  const card = h("article", {
    class: `card comparison-card${item.preview ? " has-preview" : ""}`,
    "data-side": side,
    "data-item": item.id,
    "aria-labelledby": titleId,
    "aria-describedby": item.body ? bodyId : null,
  },
    preview,
    h("div", { class: "card-summary card-vote-surface" },
      h("header", { class: "dossier-head" },
        h("div", { class: "dossier-id" },
          h("h2", { class: "card-title", id: titleId }, item.title),
          item.url
            ? h("a", { class: "site-link card-source", href: item.url, target: "_blank", rel: "noopener noreferrer", title: `Open ${item.url} in a new tab` },
              h("span", {}, item.domain ?? siteHost(item.url)), externalIcon(), h("span", { class: "visually-hidden" }, " (opens in a new tab)"))
            : item.origin
              ? h("span", { class: "card-source" }, item.origin)
              : null),
        chooseButton(side, titleId)),
      item.body ? h("p", { class: "card-body", id: bodyId }, item.body) : null),
    drawer ? drawer.toggle : null,
    drawer ? drawer.panel : null);

  // A preview that fails to load falls back to the text form, with no error mark (DSN-8).
  preview?.querySelector("img")?.addEventListener("error", () => { preview.remove(); card.classList.remove("has-preview"); });
  // Clicking anywhere on the quiet summary surface (outside links/buttons) also casts the vote cleanly.
  $(".card-vote-surface", card).addEventListener("click", (e) => {
    if (e.target instanceof Element && e.target.closest("a, button")) return;
    choose(side);
  });
  return card;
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

function openLightbox(item, tab, extra = "") {
  const lb = lightbox ?? buildLightbox();
  const kit = item.brandKit;
  const tabs = mediaTabs(kit);
  lb.tabs.hidden = false;
  const render = (t) => {
    const view = tabs.find((entry) => entry.id === t);
    const node = mediaNode(kit, view, item.title);
    node.classList.add("lightbox-node");
    lb.media.querySelector("video")?.pause();
    lb.media.replaceChildren(node);
    lb.media.dataset.tab = t;
    lb.caption.textContent = `${item.title} · ${view.label}${extra ? ` · ${extra}` : ""}`;
    for (const b of lb.tabs.children) b.setAttribute("aria-pressed", String(b.dataset.tab === t));
    if (t === "motion" && !reduceMotion.matches) node.play?.().catch(() => {});
  };
  lb.tabs.replaceChildren(...tabs.map((t) => h("button", { class: "media-tab", type: "button", "data-tab": t.id, onclick: () => render(t.id) }, t.label)));
  render(tab);
  if (!lb.dialog.open) lb.dialog.showModal();
  lb.tabs.querySelector('[aria-pressed="true"]')?.focus();
}

function openPreviewLightbox(item, extra = "") {
  if (!item.preview) return;
  const lb = lightbox ?? buildLightbox();
  lb.tabs.hidden = true;
  lb.tabs.replaceChildren();
  const img = h("img", { class: "media-img lightbox-node", src: item.preview, alt: `${item.title} preview`, decoding: "async", draggable: "false" });
  lb.media.replaceChildren(img);
  lb.media.dataset.tab = "hero";
  lb.caption.textContent = `${item.title} · Preview${extra ? ` · ${extra}` : ""}`;
  if (!lb.dialog.open) lb.dialog.showModal();
  lb.dialog.querySelector(".lightbox-close")?.focus();
}

/** Put a pair on screen. Keys open once it is at least half visible ([JUDGE-3]); earlier presses are dropped. */
function showPair(pair, motion = "arrive") {
  state.pair = pair;
  const dossier = Boolean(pair.left.brandKit || pair.right.brandKit);
  els.stage.className = dossier ? "stage dossiers" : "stage";
  els.view.classList.toggle("has-dossiers", dossier);
  const render = (item, side) => (item.brandKit ? dossierEl(item, side) : cardEl(item, side));
  els.stage.replaceChildren(render(pair.left, "left"), render(pair.right, "right"));
  if (motion) { void els.stage.offsetWidth; els.stage.classList.add(motion); }
  state.shownAt = performance.now();
  state.locked = true;
  const gen = state.navGen;
  const halfVisible = reduceMotion.matches ? 60 : 100;
  setTimeout(() => { if (state.pair === pair && state.navGen === gen) state.locked = false; }, motion ? halfVisible : 0);
}

function renderProgress() {
  if (els?.progress) els.progress.textContent = state.progress?.text ?? "";
}

function acknowledge(text, ms = 2200) {
  if (!els) return;
  clearTimeout(state.ackTimer);
  els.ack.textContent = text;
  els.legend.classList.add("acknowledging");
  const legend = els.legend;
  state.ackTimer = setTimeout(() => legend.classList.remove("acknowledging"), ms);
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
  if (!els) return;
  els.noteForm.hidden = true;
  els.stagedNote.hidden = !state.note;
}
function stageNote(text) {
  setNote(text);
  closeNote();
  if (state.note) { acknowledge("Note staged for this pair"); announce(`Note staged: ${state.note}`); }
}

/** Cast a judgment for the pair on screen now. */
async function choose(outcome) {
  if (state.locked || state.inFlight || !state.pair) return;
  const pair = state.pair;
  const gen = state.navGen;
  const listId = state.listId;
  const lensId = state.lensId;
  const reqSeq = ++state.requestSeq;
  state.inFlight = true;
  state.inFlightToken = reqSeq;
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
    const res = await api(`${lensPath(listId, lensId)}/votes`, { method: "POST", body: { left: pair.left.id, right: pair.right.id, outcome, note: state.note || undefined, ms } });
    bumpJudgments(1, listId);
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    await sleep(Math.max(0, 80 - (performance.now() - started)));
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    setNote("");
    const [w, l] = outcome === "right" ? [pair.right, pair.left] : [pair.left, pair.right];
    const said = outcome === "tie" ? `${pair.left.title} and ${pair.right.title} tied` : `${w.title} over ${l.title}`;
    acknowledge(`${said} · u to undo`);
    state.progress = res.next.progress;
    renderProgress();
    if (!res.next.pair) { renderEmpty(res.next.empty); announce(`${said}.`); return; }
    showPair(res.next.pair, "arrive");
    announce(`${outcome === "tie" ? said : `Chose ${said}`}. Press U to undo. New pair: ${res.next.pair.left.title} or ${res.next.pair.right.title}.`);
  } catch (err) {
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    leftCard.classList.remove("chosen", "dimmed");
    rightCard.classList.remove("chosen", "dimmed");
    showError("Couldn't save that judgment. It's back on screen; try again.");
    announce("Couldn't save that judgment. It's back on screen; try again.");
    state.locked = false;
  } finally {
    if (state.inFlightToken === reqSeq) {
      state.inFlight = false;
      state.inFlightToken = null;
    }
  }
}

/** Undo: the server appends a retraction; the retracted pair returns with the same sides and note ([JUDGE-5]). */
async function undo() {
  if (state.inFlight) return;
  const gen = state.navGen;
  const listId = state.listId;
  const lensId = state.lensId;
  const reqSeq = ++state.requestSeq;
  state.inFlight = true;
  state.inFlightToken = reqSeq;
  state.locked = true;
  try {
    const res = await api(`${lensPath(listId, lensId)}/undo`, { method: "POST", body: {} });
    if (res.retracted) bumpJudgments(-1, listId);
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    if (!res.retracted) { acknowledge("Nothing to undo in this lens"); state.locked = !state.pair; return; }
    hideError();
    showPair({ left: res.restored.left, right: res.restored.right }, "return");
    setNote(res.restored.note);
    state.progress = res.progress;
    renderProgress();
    acknowledge("Judgment undone");
    announce(`Judgment undone. Back to ${res.restored.left.title} or ${res.restored.right.title}.`);
  } catch (err) {
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    showError("Couldn't undo that judgment. Nothing changed; try again.");
    if (state.pair) state.locked = false;
  } finally {
    if (state.inFlightToken === reqSeq) {
      state.inFlight = false;
      state.inFlightToken = null;
    }
  }
}

/** Skip: show a different pair without recording anything. */
async function skip() {
  if (state.locked || state.inFlight || !state.pair) return;
  const pair = state.pair;
  const gen = state.navGen;
  const listId = state.listId;
  const lensId = state.lensId;
  const reqSeq = ++state.requestSeq;
  state.inFlight = true;
  state.inFlightToken = reqSeq;
  state.locked = true;
  state.skipSalt += 1;
  try {
    const res = await api(`${lensPath(listId, lensId)}/pair?skip=${enc(`${pair.left.id}~${pair.right.id}`)}&salt=${state.skipSalt}`);
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    if (!res.pair) return renderEmpty(res.empty);
    showPair(res.pair, "arrive");
    acknowledge("Skipped, nothing recorded");
    announce(`Skipped. New pair: ${res.pair.left.title} or ${res.pair.right.title}.`);
  } catch {
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    showError("Couldn't load another pair. Try again.");
    state.locked = false;
  } finally {
    if (state.inFlightToken === reqSeq) {
      state.inFlight = false;
      state.inFlightToken = null;
    }
  }
}

function bumpJudgments(delta, listId = state.listId) {
  const list = state.lists.find((l) => l.id === listId);
  if (list) {
    list.judgments = Math.max(0, (list.judgments ?? 0) + delta);
    renderListSwitcher();
  }
  refreshDecks({ soon: true });
}

function act(action) {
  if (action === "left" || action === "right" || action === "tie") return choose(action);
  if (action === "undo") return undo();
  if (action === "skip") return skip();
  if (action === "note") return openNote();
  if (action === "keys") return $("#keys-sheet").showModal();
  if (action === "inspect") {
    const toggles = [...els.stage.querySelectorAll(".disclosure-toggle")];
    const open = toggles.some((t) => t.getAttribute("aria-expanded") === "false");
    for (const t of toggles) if ((t.getAttribute("aria-expanded") === "true") !== open) t.click();
  }
}

const KEYMAP = {
  ArrowLeft: "left", 1: "left", a: "left", A: "left",
  ArrowRight: "right", 2: "right", b: "right", B: "right",
  t: "tie", T: "tie", "=": "tie", ArrowDown: "tie",
  u: "undo", U: "undo", z: "undo", Z: "undo",
  n: "note", N: "note",
  i: "inspect", I: "inspect",
  " ": "skip", s: "skip", S: "skip",
  "?": "keys",
};

function inTextField(target) {
  return target instanceof Element && Boolean(target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']"));
}

function onKeyDown(e) {
  if (e.key === "Escape" && !$("#menu-sheet").hidden) { closeMenu(); $("#menu-toggle").focus(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  if (inTextField(e.target) || $("#keys-sheet").open || lightbox?.dialog.open) return; // never while typing ([JUDGE-1])
  const action = KEYMAP[e.key];
  if (!action) return;
  if (state.view === "duels" && (action === "left" || action === "right")) {
    const button = $(`[data-duel-choice="${action}"]:enabled`, main);
    if (!button) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) button.click();
    return;
  }
  if (state.view !== "judge" || !els) return;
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
  const gen = state.navGen;
  const reqSeq = ++state.requestSeq;
  const listId = list.id;
  const lensId = lens.id;
  const base = lensPath(listId, lensId);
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
        h("p", { class: "page-kicker" }, `Rank · ${list.title}`),
        h("h1", { class: "page-title", id: "board-title" }, `${lens.title}`),
        h("p", { class: "page-sub" }, lens.question)),
      exports),
    meta,
    body,
    h("p", { class: "board-foot" }, "Elo replayed from the vote log: K 32 for an item's first 10 judgments, then 16. The band is a 95% interval; ",
      h("span", { class: "band-label" }, "uncalibrated"), " under 3 judgments, ", h("span", { class: "band-label settled" }, "settled"), " within ±100 points.")));
  let data;
  const thumbs = new Map();
  const cards = new Map();
  try {
    const [board, items] = await Promise.all([api(`${base}/leaderboard${judgeQ}`), api(`/api/lists/${enc(list.id)}`).catch(() => null)]);
    data = board;
    // Visual lists rank what they look like: each row carries its hero screenshot or preview.
    for (const it of items?.items ?? []) {
      cards.set(it.id, it);
      const src = it.brandKit?.media.hero ?? it.preview;
      if (src) thumbs.set(it.id, src);
    }
  } catch (err) {
    if (!isCurrentView(gen, "leaderboard", listId, lensId) || state.requestSeq !== reqSeq) return;
    body.replaceChildren(h("p", { class: "import-status error" }, `Couldn't load the leaderboard. ${err.message}`));
    return;
  }
  if (!isCurrentView(gen, "leaderboard", listId, lensId) || state.requestSeq !== reqSeq) return;

  meta.replaceChildren(...[
    h("span", { class: "model" }, "Elo"),
    h("span", {}, `${data.judgments} ${data.judgments === 1 ? "judgment" : "judgments"}${data.judge === "all" ? " from every judge" : ""}`),
    data.progress?.text && data.judge !== "all" ? h("span", {}, data.progress.text) : null,
    data.judges.length > 1 ? judgePicker(data) : null,
    h("a", { class: "button quiet", href: judgePath(list.id, lens.id), "data-link": true }, "Judge this deck")].filter(Boolean));

  const lo = Math.min(...data.rows.map((r) => r.low));
  const hi = Math.max(...data.rows.map((r) => r.high));
  const span = Math.max(1, hi - lo);
  const pct = (x) => `${(((x - lo) / span) * 100).toFixed(2)}%`;
  const inspect = (r) => {
    const card = cards.get(r.id);
    if (!card) return;
    const stats = `#${r.rank} · Elo ${r.rating.toFixed(0)} · ${r.wins}–${r.losses}–${r.ties}`;
    if (card.brandKit) openLightbox(card, "hero", stats);
    else if (card.preview) openPreviewLightbox(card, stats);
  };
  const rows = data.rows.map((r) => h("tr", { class: thumbs.has(r.id) ? "is-inspectable" : null },
    h("td", { class: "col-rank" }, r.rank),
    h("td", { class: "col-item" },
      h("div", { class: "item-line" },
        thumbs.has(r.id)
          ? h("button", { class: "item-inspect", type: "button", "aria-label": `Inspect ${r.title}`, title: "Inspect the visual dossier", onclick: () => inspect(r) },
            h("img", { class: "item-thumb", src: thumbs.get(r.id), alt: "", decoding: "async", draggable: "false" }),
            h("span", { class: "item-inspect-cue", "aria-hidden": "true" }, expandIcon()))
          : null,
        h("div", { class: "item-text" },
          thumbs.has(r.id)
            ? h("button", { class: "item-name item-name-button", type: "button", onclick: () => inspect(r) }, r.title)
            : h("div", { class: "item-name" }, r.title),
          h("span", { class: "item-sub" },
            h("span", { class: "record-inline" }, [r.wins, r.losses, r.ties].join("\u2060–\u2060"), h("span", { class: "visually-hidden" }, " wins, losses, ties"), " · "),
            `${r.games}\u00a0${r.games === 1 ? "judgment" : "judgments"}`),
          r.notes.length ? h("ul", { class: "item-notes", "aria-label": "Notes" }, ...r.notes.map((n) => h("li", {}, n))) : null))),
    h("td", { class: "col-rating" },
      h("div", { class: "rating-cell" },
        h("span", { class: "num" }, r.rating.toFixed(1)),
        h("div", { class: "band", role: "img", "aria-label": `95% interval ${Math.round(r.low)} to ${Math.round(r.high)}, ${r.band}` },
          h("span", { class: "band-axis" }),
          h("span", { class: `band-range ${presentation({ left: pct(r.low), width: `calc(${pct(r.high)} - ${pct(r.low)})` })}` }),
          h("span", { class: `band-dot ${r.band} ${presentation({ left: pct(r.rating) })}` })),
        h("span", { class: `band-label ${r.band}` }, r.band))),
    h("td", { class: "col-record" },
      h("span", { class: "record-text" }, `${r.wins}–${r.losses}–${r.ties}`),
      r.games ? h("span", { class: "split", role: "img", "aria-label": `${r.wins} wins, ${r.ties} ties, ${r.losses} losses` },
        h("span", { class: `split-win ${presentation({ "flex-grow": String(r.wins) })}` }),
        h("span", { class: `split-tie ${presentation({ "flex-grow": String(r.ties) })}` }),
        h("span", { class: `split-loss ${presentation({ "flex-grow": String(r.losses) })}` })) : null)));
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
  renderListSwitcher();
}

async function showLists() {
  els = null;
  const gen = state.navGen;
  const reqSeq = ++state.requestSeq;
  try { await refreshLists(); } catch {}
  if (state.navGen !== gen || state.view !== "lists" || state.requestSeq !== reqSeq) return;
  renderBar();
  const rows = state.lists.map((list) => {
    const lensId = list.id === state.listId ? state.lensId : store.get(`lens.${list.id}`) ?? list.lenses[0]?.id;
    const lens = list.lenses.find((l) => l.id === lensId) ?? list.lenses[0];
    const current = list.id === state.listId;
    return h("li", { class: "list-row" },
      h("div", {},
        h("a", { class: "list-title", href: lens ? judgePath(list.id, lens.id) : "/lists", "data-link": true }, list.title, current ? h("span", { class: "list-current" }, "current") : null),
        h("p", { class: "list-meta" }, `${list.itemCount} entries · ${list.lenses.length} ${list.lenses.length === 1 ? "deck" : "decks"} · ${list.judgments} ${list.judgments === 1 ? "vote" : "votes"}`),
        list.description ? h("p", { class: "list-desc" }, list.description) : null,
        h("div", { class: "lens-links", role: "group", "aria-label": `${list.title} lenses` },
          ...list.lenses.map((l) => h("a", { class: "lens-link", href: judgePath(list.id, l.id), "data-link": true, "aria-current": current && l.id === state.lensId ? "true" : null, title: l.question }, l.title)))),
      h("div", { class: "list-actions" },
        lens ? h("a", { class: "button", href: boardPath(list.id, lens.id), "data-link": true }, "Rank") : null));
  });
  main.replaceChildren(h("section", { class: "page page-narrow", "aria-labelledby": "lists-title" },
    h("div", { class: "page-head" },
      h("div", {},
        h("p", { class: "page-kicker" }, "Decks"),
        h("h1", { class: "page-title", id: "lists-title" }, "Decks & import"),
        h("p", { class: "page-sub" }, "Each set of entries carries one or more questions; every question is its own deck. Bring in new entries below.")),
      h("div", { class: "page-actions" }, h("a", { class: "button", href: "#import" }, "Import entries"))),
    state.lists.length ? h("ul", { class: "lists" }, ...rows) : h("p", { class: "page-sub" }, "No decks yet. Import entries below."),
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
    h("h2", { class: "section-title", id: "import-title" }, "Import entries"),
    h("p", { class: "page-sub import-intro" }, "You'll see every detected item, and can leave any out, before anything is added."),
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
        navigate(url.pathname + url.search + url.hash);
        if (url.hash === "#import") requestAnimationFrame(() => $(url.hash)?.scrollIntoView());
        else window.scrollTo(0, 0);
      }
    }
    const sheet = $("#menu-sheet");
    if (!sheet.hidden && e.target instanceof Element && !e.target.closest("#menu-sheet, #menu-toggle")) closeMenu();
  });
  window.addEventListener("popstate", () => route());
  window.addEventListener("hashchange", () => {
    if (location.hash && location.hash !== "#import") route();
  });
  $("#menu-toggle").addEventListener("click", toggleMenu);
  phone.addEventListener("change", () => closeMenu());
  for (const k of document.querySelectorAll("#keys-sheet kbd")) if (["←", "→", "↓"].includes(k.textContent)) k.replaceWith(keyCap(k.textContent));
}

async function boot() {
  wire();
  try {
    const [session, lists] = await Promise.all([api("/api/session"), api("/api/lists")]);
    state.session = session;
    state.lists = lists.lists;
    refreshDecks();
  } catch (err) {
    main.replaceChildren(h("div", { class: "empty-state" }, h("h1", { class: "page-title" }, "Verdict"), h("p", {}, `Couldn't reach Verdict. ${err.message}`)));
    return;
  }
  await route();
}

boot();
