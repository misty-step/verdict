import { showDuels } from "./duels.js";
import { showAnalyze } from "./app-analyze.js";
import { showRank } from "./app-rank.js";
import {
  $, announce, api, candidateVideoSrc, copyRiffButton, darkPreviews, enc, h, judgeAsset, judgeAssetNode, judgeAssets, judgePlaybackControls,
  keyCap, kindBadge, liveLink, liveUrl, mediaNode, mediaTabs, metadataRows, openLive, openVideoLink, playVideo, plural, presentation,
  reduceMotion, siteHost, specimenRow, store, swatchEl, toggleVideo,
} from "./app-kit.js";

// Verdict cockpit. Three nouns (Entry · Deck · Vote), three verbs (Judge · Rank · Analyze).
// Dependency-free ES modules; every value comes from the JSON API (src/app.mjs) and is set as text, never innerHTML.

const main = $("#main");

// ---- State ----

const state = {
  session: null,
  decks: [],
  lists: [],
  listId: null,
  lensId: null,
  duelId: null,
  view: null,
  pair: null,
  progress: null,
  legacyNote: "",
  restoredTasteTags: undefined,
  locked: false,
  inFlight: false,
  inFlightToken: null,
  navGen: 0,
  requestSeq: 0,
  shownAt: 0,
  skipSalt: 0,
  ackTimer: 0,
  rankJudge: "all",
};

const rankingDecks = () => state.decks.filter((d) => d.kind === "ranking");
const currentList = () => state.lists.find((l) => l.id === state.listId) ?? null;
const isCurrentView = (gen, view, listId = state.listId, lensId = state.lensId) =>
  state.navGen === gen && state.view === view && state.listId === listId && state.lensId === lensId;
const lensPath = (listId, lensId) => `/api/lists/${enc(listId)}/lenses/${enc(lensId)}`;
const judgePath = (list, lens) => `/app/judge/${enc(list)}/${enc(lens)}`;
const rankPath = (list, lens) => `/app/rank/${enc(list)}/${enc(lens)}`;
const duelPath = (id, verb = "judge") => `/app/${verb}/duels/${enc(id)}`;
const duelApi = (id) => `/api/duels/${enc(id)}`;
const awaitingRound = (deck) => deck.kind === "duel" ? Boolean(deck.unjudged)
  : deck.cadence === "forever" ? deck.entries >= 2
    : deck.unjudged > 0 && !deck.progress.round.complete;

function resolveDeck(listId, lensId) {
  const decks = rankingDecks();
  const primary = decks.find((d) => d.list === listId);
  if (primary) {
    const lens = state.lists.find((list) => list.id === listId)?.lenses.find((l) => l.id === lensId);
    if (!lens || lens.id === primary.lens) return primary;
    return { ...primary, id: `${listId}/${lens.id}`, lens: lens.id, title: lens.title, question: lens.question, href: judgePath(listId, lens.id) };
  }
  if (listId) return null;
  const last = store.get("deck");
  return decks.find((d) => d.id === last) ?? decks.find(awaitingRound) ?? decks[0] ?? null;
}

const currentDeck = () => state.duelId ? state.decks.find((d) => d.duel === state.duelId)
  : resolveDeck(state.listId, state.lensId);

function remember() {
  if (!state.listId || !state.lensId) return;
  store.set("list", state.listId);
  store.set("deck", `${state.listId}/${state.lensId}`);
}

// ---- Routing ----
// Canonical: /app (Deck Queue) · /app/judge/<list>/<lens> · /app/rank/<list>/<lens> · /app/analyze · /app/duels[/<id>] · /app/new
// Still honoured: /judge/…, /leaderboard/…, /lists, /app/lists, /app/science, /app?list=&lens=, #list=&lens=, #<list>/<lens>.

function legacyParams(search, hash) {
  const out = { list: null, lens: null };
  const qs = new URLSearchParams(search || "");
  out.list = qs.get("list");
  out.lens = qs.get("lens");
  const raw = (hash || "").replace(/^#/, "");
  if (raw && raw !== "import" && !out.list) {
    if (raw.includes("=")) {
      const hs = new URLSearchParams(raw);
      out.list = hs.get("list");
      out.lens = hs.get("lens");
    } else {
      const [l, x] = raw.split("/").map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
      if (state.lists.some((list) => list.id === l)) { out.list = l; out.lens = x ?? null; }
    }
  }
  return out;
}

function parse(pathname, search = location.search, hash = location.hash) {
  const parts = pathname.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const legacy = legacyParams(search, hash);
  if (parts[0] === "app") {
    const [, verb, a, b] = parts;
    if (["judge", "rank"].includes(verb) && a === "duels" && b &&
      !state.lists.some((list) => list.id === a && list.lenses.some((lens) => lens.id === b))) return { view: verb, duel: b };
    if (verb === "judge") return { view: "judge", list: a ?? legacy.list, lens: b ?? legacy.lens };
    if (verb === "rank") return { view: "rank", list: a ?? legacy.list, lens: b ?? legacy.lens };
    if (verb === "analyze" || verb === "science") return { view: "analyze" };
    if (verb === "duels") return { view: "duels", duel: a ?? null };
    if (verb === "new" || verb === "lists") return { view: "new" };
    if (legacy.list) return { view: "judge", list: legacy.list, lens: legacy.lens };
    return { view: "decks" };
  }
  if (parts[0] === "lists") return { view: "new" };
  if (parts[0] === "leaderboard") return { view: "rank", list: parts[1] ?? legacy.list, lens: parts[2] ?? legacy.lens };
  if (parts[0] === "judge") return { view: "judge", list: parts[1] ?? legacy.list, lens: parts[2] ?? legacy.lens };
  return { view: "decks" };
}

function navigate(path, { replace = false } = {}) {
  const current = location.pathname + location.search + location.hash;
  if (replace) history.replaceState({}, "", path);
  else if (path !== current) history.pushState({}, "", path);
  return route();
}

function pauseWorkspaceVideos() {
  for (const video of document.querySelectorAll("#main video, #lightbox video")) video.pause();
}

async function route() {
  $("#keys-sheet").hidePopover();
  els?.menu.hidePopover();
  els?.note.close();
  els?.details.close();
  pauseWorkspaceVideos();
  if (lightbox) lightbox.resume = null;
  state.navGen += 1;
  state.requestSeq += 1;
  state.inFlight = false;
  state.inFlightToken = null;
  const r = parse(location.pathname, location.search, location.hash);
  state.view = r.view;
  state.duelId = r.duel ?? null;
  state.duel = null;
  lightbox?.dialog.close();
  state.duelSeat = null;
  state.keepJudging = false;
  if ((r.view === "judge" || r.view === "rank") && !r.duel) {
    const deck = resolveDeck(r.list, r.lens);
    if (!deck) { history.replaceState({}, "", "/app/new"); state.view = "new"; }
    else {
      state.listId = deck.list;
      state.lensId = deck.lens;
      remember();
      const canonical = r.view === "rank" ? rankPath(deck.list, deck.lens) : judgePath(deck.list, deck.lens);
      if (location.pathname !== canonical || location.search || (location.hash && location.hash !== "#import")) history.replaceState({}, "", canonical);
    }
  } else {
    const canonical = { decks: "/app", analyze: "/app/analyze", new: "/app/new" }[r.view];
    if (canonical && (location.pathname !== canonical || location.search)) history.replaceState({}, "", canonical + (r.view === "new" ? location.hash : ""));
  }
  renderBar();
  if (state.view !== "judge") els = null;
  if (state.view === "judge") await showJudge();
  else if (state.view === "rank") await (state.duelId ? showDuelRank() : showRankView());
  else if (state.view === "analyze") await showAnalyze(main, { api, decks: state.decks, isCurrent: currentGuard("analyze") });
  else if (state.view === "duels") await showDuelsView();
  else if (state.view === "new") await showNew();
  else await showDeckQueue();
}

const currentGuard = (view) => {
  const gen = state.navGen;
  return () => state.navGen === gen && state.view === view;
};

// ---- Chrome: the verbs bar and the flat Deck strip ----

function renderBar() {
  const deck = currentDeck();
  document.body.classList.toggle("is-immersive-judge", state.view === "judge");
  const next = state.decks.find((d) => awaitingRound(d) && d.canJudge !== false) ?? state.decks[0];
  const titles = { decks: "Deck Queue", judge: "Judge", rank: "Rank", analyze: "Analyze", duels: "Blind duels", new: "New deck" };
  document.title = `${titles[state.view] ?? "Verdict"}${deck && ["judge", "rank"].includes(state.view) ? ` · ${deck.collection === deck.title ? deck.title : `${deck.collection} · ${deck.title}`}` : ""} · Verdict`;
  for (const a of document.querySelectorAll("#verbs [data-view]")) {
    const v = a.dataset.view;
    if (v === "judge") a.setAttribute("href", state.duelId && state.view !== "duels" ? duelPath(state.duelId) : state.view === "decks" ? next?.href ?? "/app/new" : deck?.href ?? "/app/new");
    if (v === "rank") a.setAttribute("href", state.duelId && state.view !== "duels" ? duelPath(state.duelId, "rank") : deck?.list ? rankPath(deck.list, deck.lens) : "/app/rank");
    const active = v === state.view || (v === "judge" && state.view === "duels") || (v === "decks" && state.view === "new");
    if (active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  const chip = $("#judge-chip");
  if (state.session) {
    chip.hidden = state.view === "judge";
    chip.textContent = state.session.frontier_seat ? "Frontier judge" : "Human judge";
    chip.title = `Signed in as ${state.session.judge}`;
  }
  renderDeckStrip();
}

function renderDeckStrip() {
  const bar = $("#deck-strip");
  const track = $("#deck-strip-track");
  const decks = state.view === "rank" && !state.duelId ? rankingDecks() : state.decks;
  const show = state.view === "rank" && decks.length > 0;
  bar.hidden = !show;
  if (!show) { track.replaceChildren(); return; }
  track.replaceChildren(...decks.map((d) => {
    const active = state.duelId ? d.duel === state.duelId : d.list === state.listId;
    const waiting = awaitingRound(d);
    const href = state.view === "rank" ? d.duel ? duelPath(d.duel, "rank") : rankPath(d.list, d.lens) : d.href;
    return h("a", {
      class: `deck-tab${active ? " is-active" : ""}${waiting ? "" : " is-done"}`,
      href,
      role: "listitem", "data-link": true, "data-deck-tab": d.id,
      "aria-current": active ? "page" : null,
      title: d.question,
    },
      d.collection === d.title ? null : h("span", { class: "deck-tab-collection" }, d.collection),
      h("span", { class: "deck-tab-name" }, d.duel ? d.question : d.title),
      h("span", { class: "deck-tab-count", "aria-hidden": "true" }, waiting ? String(d.duel ? 1 : d.progress.round.target - d.progress.round.judged) : "✓"));
  }));
  track.querySelector(".is-active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

let decksRefresh = 0;
/** Re-read the Deck projection in the background (after votes) so counts stay honest. */
function refreshDecksSoon() {
  clearTimeout(decksRefresh);
  decksRefresh = setTimeout(async () => {
    try {
      state.decks = (await api("/api/decks")).decks;
      if (["judge", "rank"].includes(state.view)) renderDeckStrip();
    } catch {}
  }, 400);
}

// ---- Deck Queue (/app) ----

function deckCard(d, index) {
  const covers = d.covers.length
    ? h("div", { class: `deck-covers n${Math.min(4, d.covers.length)}`, "aria-hidden": "true" },
      ...d.covers.map((src) => h("img", { src, alt: "", decoding: "async", loading: index > 5 ? "lazy" : "eager", draggable: "false" })))
    : h("div", { class: `deck-covers is-type${d.kind === "duel" ? " is-duel" : ""}`, "aria-hidden": "true" },
      h("span", { class: "deck-glyph" }, d.kind === "duel" ? "A · B" : "Aa"));
  const round = d.progress?.round;
  const waiting = awaitingRound(d);
  const forever = d.cadence === "forever";
  const pct = d.duel ? d.myVotes * 100 : round?.complete ? 100 : Math.round(100 * round.judged / (round.target || 1));
  const status = d.duel
    ? d.myVotes ? "Your vote is in" : d.canJudge ? "1 blind pair waiting" : d.lane === "human" ? "Human judges only" : "Frontier judges only"
    : forever && waiting ? `${plural(d.myVotes, "vote")} · ∞`
    : round.complete ? "Round complete" : round.target ? `${round.judged} of ${round.target} pairs judged` : "Add at least two entries";
  return h("article", { class: `deck-card${waiting ? "" : " is-done"}`, "data-deck": d.id },
    covers,
    h("div", { class: "deck-body" },
      h("ul", { class: "deck-tags", "aria-label": "Tags" }, ...(d.initiative ? [plural(d.entries, "candidate")] : d.tags).map((t) => h("li", {}, t)),
        forever ? h("li", { class: "cadence-badge" }, "Forever") : null),
      h("h3", { class: "deck-question" },
        h("a", { href: d.href, "data-link": true, class: "deck-link" }, d.initiative ? d.collection : d.question)),
      d.duel ? null : h("p", { class: "deck-meta" }, d.initiative ? d.question : d.collection),
      h("div", { class: "deck-progress" },
        forever ? null : h("span", { class: "deck-progress-bar", role: "img", "aria-label": `${pct}% of pairs judged` },
          h("span", { class: `deck-progress-fill ${presentation({ width: `${pct}%` })}` })),
        h("span", { class: "deck-progress-text" }, !forever && d.initiative && round.target ? `${status} · ${round.label}` : status)),
      h("div", { class: "deck-actions" },
        h("a", { class: `pill ${waiting && d.canJudge !== false ? "primary" : ""}`, href: d.href, "data-link": true }, d.duel && (!waiting || !d.canJudge) ? "View duel" : waiting ? "Judge" : "Open deck", h("span", { "aria-hidden": "true" }, " →")),
        d.kind === "ranking" ? h("a", { class: "pill quiet", href: d.rank_href ?? rankPath(d.list, d.lens), "data-link": true }, "Rank") : null)));
}

async function showDeckQueue() {
  const guard = currentGuard("decks");
  main.replaceChildren(h("section", { class: "page queue", "aria-busy": "true" }, h("p", { class: "page-sub", role: "status" }, "Loading your decks…")));
  try { state.decks = (await api("/api/decks")).decks; } catch (err) {
    if (!guard()) return;
    main.replaceChildren(h("section", { class: "page" }, h("p", { class: "error-line", role: "alert" }, `Couldn't load your decks. ${err.message}`)));
    return;
  }
  if (!guard()) return;
  renderBar();
  const waiting = state.decks.filter((d) => awaitingRound(d) && d.canJudge !== false);
  const next = waiting[0];
  main.replaceChildren(h("section", { class: "page queue", "aria-labelledby": "queue-title" },
    h("header", { class: "queue-head" },
      h("div", {},
        h("h1", { class: "page-title", id: "queue-title" }, "Decks"),
        h("p", { class: "page-sub" }, waiting.length ? `${plural(waiting.length, "deck")} ready to judge.` : "No decks waiting for your vote.")),
      h("div", { class: "queue-actions" },
        next ? h("a", { class: "pill primary large", href: next.href, "data-link": true, "data-queue-next": true }, "Judge next deck", h("span", { "aria-hidden": "true" }, " →")) : null,
        h("a", { class: "pill", href: "/app/new", "data-link": true }, "New deck"))),
    h("div", { class: "deck-grid" }, ...state.decks.filter((d) => d.kind === "ranking").map(deckCard)),
    state.decks.some((d) => d.kind === "duel") ? h("section", { class: "queue-duels", "aria-labelledby": "queue-duels-title" },
      h("h2", { id: "queue-duels-title" }, "Duels"),
      h("div", { class: "deck-grid" }, ...state.decks.filter((d) => d.kind === "duel").map(deckCard))) : null));
}

// ---- Judge ----

let els = null;
const CHOICES = {
  "clear-left": { text: "A++", label: "Clear A", key: "1", outcome: "left", conviction: "clear" },
  "edge-left": { text: "A", label: "Edge A", key: "2", outcome: "left", conviction: "edge" },
  "both-weak": { text: "Weak", label: "Both Weak", key: "3", outcome: "tie", conviction: "both_weak" },
  "edge-right": { text: "B", label: "Edge B", key: "4", outcome: "right", conviction: "edge" },
  "clear-right": { text: "B++", label: "Clear B", key: "5", outcome: "right", conviction: "clear" },
  tie: { text: "Tie (Equal)", label: "Tie (Equal)", key: "T", outcome: "tie", conviction: "clear" },
};

function buildJudge() {
  const voteButton = ([action, { text, label, key }]) => h("button", {
    type: "button", class: "judge-vote", "data-action": action, "aria-label": label, "aria-keyshortcuts": key,
    onclick: () => act(action),
  }, text);
  const votes = Object.entries(CHOICES).filter(([id]) => id !== "tie");
  const legend = h("footer", { class: "judge-votes", id: "legend", role: "group", "aria-label": "Vote" }, ...votes.map(voteButton));
  const liveVotes = h("footer", { class: "judge-votes", role: "group", "aria-label": "Live vote", hidden: true },
    ...[["clear-left", "Vote A"], ["clear-right", "Vote B"], ["tie", "Tie"]].map(([action, label]) =>
      h("button", { type: "button", class: "judge-vote", onclick: () => act(action) }, label)));
  const ack = h("p", { class: "judge-ack", "aria-hidden": "true", hidden: true });
  const noteInput = h("input", { id: "note-input", type: "text", maxlength: "280", autocomplete: "off", placeholder: "Taste note" });
  const closeButton = () => h("button", { class: "pill", type: "submit" }, "Close");
  const note = h("dialog", { class: "judge-dialog", "aria-labelledby": "note-title" },
    h("form", { method: "dialog" },
      h("label", { id: "note-title", for: "note-input" }, "Taste note"),
      noteInput,
      h("div", { class: "judge-note-votes", role: "group", "aria-label": "Vote with note" }, ...Object.entries(CHOICES).map(voteButton)),
      closeButton()));
  const detailsContent = h("div", { class: "drawer-sections" });
  const details = h("dialog", { class: "judge-dialog", "aria-labelledby": "judge-details-title" },
    h("form", { method: "dialog" }, h("h2", { id: "judge-details-title" }, "Candidate details"), detailsContent, closeButton()));
  const axesContent = h("div", { class: "drawer-sections" });
  const axes = h("dialog", { class: "judge-dialog", "aria-labelledby": "judge-axes-title" },
    h("form", { method: "dialog" }, h("h2", { id: "judge-axes-title" }, "Axes & Tradeoffs"), axesContent, closeButton()));
  const menuAction = (action, label, attrs = {}) => h("button", { type: "button", "data-action": action, ...attrs,
    onclick: () => { els.menu.hidePopover(); act(action); },
  }, label);
  const prompt = h("p", { class: "judge-deck-title" });
  const options = h("div", { id: "judge-options" }, prompt);
  const pairActions = h("div", { class: "judge-menu-group", hidden: true },
    menuAction("tie", "Tie (Equal)", { "aria-keyshortcuts": "T" }),
    menuAction("undo", "Undo", { class: "list-action", "aria-keyshortcuts": "U" }),
    menuAction("skip", "Skip", { class: "list-action", "aria-keyshortcuts": "S" }),
    menuAction("note", "Add Note…", { "aria-keyshortcuts": "N" }));
  const zoom = menuAction("zoom", "Zoom", { hidden: true });
  const inspect = menuAction("inspect", "Candidate details", { hidden: true });
  const axesButton = menuAction("axes", "Axes & Tradeoffs", { hidden: true });
  const split = h("button", { type: "button", class: "judge-chip-button", hidden: true, "aria-keyshortcuts": "F",
    onclick: () => toggleSplit() }, "Split");
  const menu = h("div", { class: "judge-menu", id: "judge-menu", popover: "", "aria-label": "Judge actions" },
    pairActions, options, zoom, inspect, axesButton, menuAction("hide", "Hide UI", { "aria-keyshortcuts": "H" }),
    h("button", { type: "button", popovertarget: "keys-sheet" }, "? Keyboard shortcuts"));
  const switcher = h("div", { class: "judge-switch", role: "group", "aria-label": "Active candidate", hidden: true },
    ...["A", "B"].map((slot) => h("button", { type: "button", "data-slot": slot, "aria-pressed": String(slot === "A"),
      onclick: (event) => {
        setCandidate(slot);
        if (event.detail) els.stage.focus({ preventScroll: true });
      },
    }, slot)));
  const identity = h("div", { class: "judge-identity", role: "group", "aria-label": "Candidate on screen", hidden: true });
  const viewport = h("button", { class: "judge-chip-button", type: "button", hidden: true,
    onclick: () => setViewport(els.selectedView === "mobile" ? "desktop" : "mobile"),
  });
  const progress = h("span", { class: "judge-progress", id: "progress-line", hidden: true });
  const stage = h("div", { class: "stage", id: "stage", "data-judge-stage": true, tabindex: "-1", role: "group", "aria-labelledby": "question" });
  const assets = h("div", { class: "judge-assets", role: "group", "aria-label": "Candidate media", hidden: true });
  const videoLink = h("div", { class: "judge-video-link", hidden: true });
  const playback = judgePlaybackControls();
  const fallback = h("span", { class: "judge-fallback", hidden: true }, "Desktop preview");
  const question = h("h1", { class: "visually-hidden", id: "question" });
  const view = h("section", { class: "judge", "aria-labelledby": "question" },
    question, stage,
    h("header", { class: "judge-overlay" },
      h("div", { class: "judge-overlay-side" },
        h("a", { class: "judge-chip-button", href: "/app", "data-link": true, "aria-label": "Back to Decks" }, "←"), progress),
      switcher,
      h("div", { class: "judge-overlay-side judge-overlay-end" }, viewport, split,
        h("button", { class: "judge-chip-button", type: "button", popovertarget: "judge-menu", "aria-label": "More actions" }, "⋯"))),
    identity,
    h("p", { class: "error-line judge-error", id: "error-line", role: "alert", hidden: true }),
    h("div", { class: "judge-bottom" }, ack, fallback, playback.element, assets, videoLink, legend, liveVotes),
    menu, note, details, axes);
  main.replaceChildren(view);
  els = { view, question, prompt, stage, noteInput, note, details, detailsContent, menu, switcher, identity, viewport, assets, zoom, inspect,
    pairActions, axes, axesContent, axesButton, split, liveVotes, error: $("#error-line"), legend, ack, progress, options, playback, fallback, videoLink };

  let touchStart;
  let suppressClickUntil = 0;
  stage.addEventListener("touchstart", (event) => {
    suppressClickUntil = 0;
    touchStart = event.touches.length === 1 && !event.target.closest("video") ? event.touches[0] : null;
  }, { passive: true });
  stage.addEventListener("touchcancel", () => { touchStart = null; });
  stage.addEventListener("touchend", (event) => {
    if (!touchStart || event.touches.length) { touchStart = null; return; }
    const touch = [...event.changedTouches].find((entry) => entry.identifier === touchStart.identifier);
    const start = touchStart;
    touchStart = null;
    if (!touch) return;
    const dx = touch.clientX - start.clientX;
    const dy = touch.clientY - start.clientY;
    if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy) && state.pair) {
      if (event.cancelable) event.preventDefault();
      suppressClickUntil = performance.now() + 400;
      flipCandidate();
    }
  }, { passive: false });
  stage.addEventListener("click", (event) => {
    if (performance.now() < suppressClickUntil || event.target.closest("a, button, video")) return;
    if (state.pair) toggleChrome();
  });
}

async function showJudge() {
  const deck = currentDeck();
  buildJudge();
  const guard = currentGuard("judge");
  state.pair = null;
  state.locked = true;
  state.progress = null;
  els.legend.hidden = true;
  resetTaste();
  els.question.textContent = deck?.question ?? "Blind comparison";
  els.prompt.textContent = els.question.textContent;
  renderProgress();
  els.stage.replaceChildren(h("div", { class: "stage-loading", role: "status", "aria-label": "Loading pair" }, h("span")));
  if (state.duelId) return showDuelJudge(state.duelId, guard);
  if (!deck) return renderEmpty("Choose a deck to start judging.");
  els.options.append(h("a", { class: "pill quiet", href: deck.rank_href ?? rankPath(deck.list, deck.lens), "data-link": true }, "View Rank"));
  const list = currentList();
  if (list?.lenses.length > 1) {
    const select = h("select", { "aria-label": "Judging lens", class: "judge-select" },
      ...list.lenses.map((lens, index) => h("option", { value: lens.id, selected: lens.id === deck.lens }, index === 0 ? "Default lens" : lens.title)));
    select.addEventListener("change", () => navigate(judgePath(deck.list, select.value)));
    els.options.append(select);
  }
  try {
    const data = await api(`${lensPath(deck.list, deck.lens)}/pair`);
    if (guard()) renderRound(data);
  } catch (err) {
    if (guard()) renderEmpty(`Couldn't load a pair. ${err.message}`);
  }
}

async function showDuelJudge(id, guard) {
  try {
    const duel = await api(duelApi(id));
    if (!guard()) return;
    state.duel = duel;
    els.question.textContent = duel.title;
    els.prompt.textContent = duel.title;
    els.options.append(h("a", { class: "pill quiet", href: duelPath(id, "rank"), "data-link": true }, "View Rank"));
    const judged = Boolean(duel.my_vote);
    state.progress = { round: { judged: Number(judged), target: 1, complete: judged, label: judged ? "Vote recorded" : "Blind comparison" } };
    renderProgress();
    if (duel.archived_at || duel.status !== "open") {
      return renderComplete(duel.archived_at ? "This duel is archived." : duel.status === "settled" ? "This duel has been settled." : "This duel is closed.");
    }
    if (judged) return renderComplete("Your vote is recorded. The builders stay hidden until settlement.");
    const frontier = duel.lane === "frontier_agent";
    const preview = state.session.frontier_preview;
    if (frontier && preview) {
      const seats = h("select", { "aria-label": "Frontier judge seat", class: "judge-select" },
        ...Object.keys(preview).map((model) => h("option", { value: model }, model)));
      state.duelSeat = () => ({ judge_model: seats.value, judge_family: preview[seats.value] });
      els.options.append(seats);
    } else if (frontier && state.session.frontier_seat) {
      state.duelSeat = () => state.session.frontier_seat;
    }
    const canVote = frontier ? Boolean(state.duelSeat) : !state.session.frontier_seat;
    const [left, right] = duel.arms.map(({ slot, payload }) => ({ id: slot, ...payload }));
    showPair({ left, right }, canVote);
    if (!canVote) showError(frontier ? "Voting requires an assigned Frontier judging seat." : "Voting requires a human Access identity.");
  } catch (err) {
    if (guard()) renderEmpty(`Couldn't load this duel. ${err.message}`);
  }
}

function renderRound({ pair, progress, empty, exhausted }) {
  const wasConverged = state.progress?.round.converged;
  state.progress = progress;
  renderProgress();
  if (exhausted) return renderComplete(empty);
  if (!pair) return renderEmpty(empty);
  const round = progress.round;
  if (progress.cadence !== "forever" && round.complete && (!state.keepJudging || (round.converged && !wasConverged))) {
    return renderComplete(round.converged ? "The leading entry has separated from the field."
      : "You’ve reached the round target. More judgments can clarify the lead.", pair);
  }
  showPair(pair);
}

function renderComplete(message, pair = null) {
  state.pair = null;
  state.locked = true;
  els.legend.hidden = true;
  els.stage.className = "stage";
  hideMediaControls();
  const deck = currentDeck();
  const next = state.decks.find((d) => (state.duelId ? d.duel !== state.duelId : d.list !== state.listId) &&
    awaitingRound(d) && d.canJudge !== false);
  const rank = state.duelId ? duelPath(state.duelId, "rank") : rankPath(deck.list, deck.lens);
  const closed = state.duel && (state.duel.archived_at || (state.duel.status !== "open" && !state.duel.my_vote));
  const heading = h("h2", { tabindex: "-1" }, closed ? "Duel closed" : "Round complete");
  els.stage.replaceChildren(h("section", { class: "round-complete" },
    heading, h("p", {}, message),
    h("div", { class: "deck-actions" },
      h("a", { class: "pill primary", href: rank, "data-link": true }, "View Rankings"),
      state.duel ? duelRiff(state.duel) : null,
      !deck?.initiative ? h("a", { class: "pill", href: next?.href ?? "/app", "data-link": true }, "Next Deck") : null,
      pair ? h("button", { class: "pill quiet", type: "button", onclick: () => {
        state.keepJudging = true;
        renderProgress();
        showPair(pair);
        (els.legend.hidden ? els.liveVotes : els.legend).querySelector("button")?.focus();
      } }, "Keep judging") : null,
      pair ? h("button", { class: "pill quiet", type: "button", onclick: undo }, "Undo") : null)));
  heading.focus({ preventScroll: true });
  announce(heading.textContent);
}

function renderEmpty(message) {
  state.pair = null;
  els.legend.hidden = true;
  els.stage.className = "stage";
  hideMediaControls();
  els.stage.replaceChildren(h("div", { class: "empty-state" },
    h("p", {}, message),
    h("div", { class: "deck-actions" },
      h("a", { class: "pill primary", href: "/app", "data-link": true }, "Back to the Deck Queue"),
      h("a", { class: "pill", href: "/app/new#import", "data-link": true }, "Add entries"))));
}

function notesSection(item, extraLinks = []) {
  const rows = metadataRows(item);
  return h("section", { class: "drawer-section drawer-notes", "aria-label": `${item.title} notes and metadata` },
    h("div", { class: "drawer-section-head" }, h("span", { class: "drawer-section-title" }, "Notes & metadata")),
    item.body ? h("p", { class: "drawer-full-body" }, item.body) : null,
    rows.length ? h("dl", { class: "drawer-kv" }, ...rows.map(([k, v]) => h("div", { class: "drawer-kv-row" }, h("dt", {}, k), h("dd", {}, v)))) : null,
    extraLinks.length ? h("div", { class: "drawer-links" }, ...extraLinks) : null);
}

// ---- Lightbox ----

let lightbox = null;
function buildLightbox() {
  const media = h("div", { class: "lightbox-media" });
  const caption = h("p", { class: "lightbox-caption", id: "lightbox-caption" });
  const tabs = h("div", { class: "media-tabs", role: "group", "aria-label": "Views" });
  const videoLink = h("span", { hidden: true });
  const close = h("button", { class: "pill lightbox-close", type: "button" }, "Close ", h("kbd", {}, "Esc"));
  const playback = judgePlaybackControls();
  const dialog = h("dialog", { class: "lightbox", id: "lightbox", "aria-labelledby": "lightbox-caption" },
    h("div", { class: "lightbox-bar" }, caption, tabs, videoLink, close), media, playback.element);
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    for (const video of media.querySelectorAll("video")) video.pause();
    media.replaceChildren();
    playback.show();
    if (state.view === "judge" && els?.video) els.playback.show(els.video);
    if (lightbox.resume?.isConnected) playVideo(lightbox.resume);
    lightbox.resume = null;
  });
  document.body.append(dialog);
  lightbox = { dialog, media, caption, tabs, playback, videoLink };
  return lightbox;
}

function showVideoLink(container, src) {
  container.replaceChildren(...(src ? [openVideoLink(src)] : []));
  container.hidden = !src;
}

export function openLightbox(item, tab, sourceVideo) {
  const lb = lightbox ?? buildLightbox();
  const kit = item.brandKit;
  const tabs = mediaTabs(kit);
  lb.resume = sourceVideo && !sourceVideo.paused ? sourceVideo : null;
  sourceVideo?.pause();
  lb.tabs.hidden = false;
  showVideoLink(lb.videoLink, kit.media.motion);
  const render = (t) => {
    const view = tabs.find((entry) => entry.id === t);
    const node = mediaNode(kit, view, item.title);
    node.classList.add("lightbox-node");
    lb.media.querySelector("video")?.pause();
    lb.media.replaceChildren(node);
    lb.media.dataset.tab = t;
    lb.caption.textContent = `${item.title} · ${view.label}`;
    for (const b of lb.tabs.children) b.setAttribute("aria-pressed", String(b.dataset.tab === t));
    if (node instanceof HTMLVideoElement && !reduceMotion.matches) playVideo(node);
  };
  lb.tabs.replaceChildren(...tabs.map((t) => h("button", { class: "media-tab", type: "button", "data-tab": t.id, onclick: () => render(t.id) }, t.label)));
  if (!lb.dialog.open) lb.dialog.showModal();
  render(tab);
  lb.tabs.querySelector('[aria-pressed="true"]')?.focus();
}

/** How a candidate is named aloud: its codename when it has one, so two blind entries never sound alike. */
const spoken = (item) => item.codename ?? item.title;

function candidateLayer(item, slot, live) {
  if (live) {
    const frame = h("iframe", { class: "judge-live-frame", src: live, title: `${slot} · ${spoken(item)}`,
      sandbox: "allow-scripts allow-forms", referrerpolicy: "no-referrer" });
    return { layer: h("article", { class: "judge-candidate", "data-slot": slot, "data-item": item.id }, frame),
      assets: [], nodes: new Map(), item };
  }
  const assets = judgeAssets(item, { previews: Boolean(state.duelId) });
  const nodes = new Map(assets.map((asset) => [asset, judgeAssetNode(asset, `${slot} · ${asset.label}`)]));
  const layer = h("article", { class: "judge-candidate card", "data-slot": slot, "data-item": item.id, "aria-label": item.codename ? `${slot} · ${item.codename}` : slot },
    ...nodes.values(),
    assets.length ? null : h("div", { class: "judge-text" },
      h("h2", {}, item.title), item.copy || item.body ? h("p", {}, item.copy ?? item.body) : null));
  return { layer, assets, nodes, item };
}

function currentAsset(candidate) {
  return judgeAsset(candidate.assets, els.selectedView);
}

function setCandidate(slot) {
  if (!state.pair) return;
  els.active = slot;
  const candidate = els.candidates[slot];
  const asset = currentAsset(candidate);
  const video = asset?.video ? candidate.nodes.get(asset) : undefined;
  const changedVideo = video !== els.video;
  els.video = video;
  for (const [letter, candidate] of Object.entries(els.candidates)) {
    const active = letter === slot;
    const visibleAsset = currentAsset(candidate);
    candidate.layer.dataset.active = String(active);
    candidate.layer.inert = !active && !els.stage.classList.contains("is-split");
    for (const [entry, node] of candidate.nodes) {
      node.hidden = entry !== visibleAsset;
      if (entry.video && node !== video) node.pause();
    }
  }
  els.playback.show(video);
  if (changedVideo && video && !lightbox?.dialog.open) playVideo(video);
  for (const button of els.switcher.children) {
    button.setAttribute("aria-pressed", String(button.dataset.slot === slot));
  }
  const { item } = candidate;
  showVideoLink(els.videoLink, candidateVideoSrc(item));
  const live = liveUrl(item);
  els.identity.hidden = !item.codename;
  els.identity.replaceChildren(...(item.codename ? [
    h("span", { class: "judge-identity-name" }, h("b", {}, slot), " · ", item.codename),
    els.split.hidden ? kindBadge(item) : null,
    live ? openLive(live, item.codename) : null,
  ].filter(Boolean) : []));
  const mobile = els.selectedView === "mobile";
  els.viewport.textContent = mobile ? "Mob" : "Desk";
  els.viewport.setAttribute("aria-label", mobile ? "Mobile preview. Switch to Desktop" : "Desktop preview. Switch to Mobile");
  els.fallback.hidden = !(mobile && asset && asset.id !== "mobile" && !asset.video);
  const showAssets = candidate.assets.length > 1;
  els.assets.hidden = !showAssets;
  els.assets.replaceChildren(...(showAssets ? candidate.assets.map((entry, index) =>
    h("button", { type: "button", "aria-pressed": String(entry === asset),
      onclick: () => {
        els.selectedView = entry.id;
        setCandidate(slot);
        els.assets.children[index].focus({ preventScroll: true });
      },
    }, entry.label)) : []));
  els.zoom.hidden = !asset;
}

function flipCandidate() {
  setCandidate(els.active === "A" ? "B" : "A");
}

function toggleSplit() {
  if (els.split.hidden) return;
  const split = els.stage.classList.toggle("is-split");
  els.split.textContent = split ? "Full size" : "Split";
  setCandidate(els.active);
}

function setViewport(mode) {
  if (!state.pair || (mode === "mobile" && els.viewport.hidden)) return;
  els.selectedView = mode;
  setCandidate(els.active);
}

function toggleChrome() {
  const hide = els.view.classList.toggle("is-chrome-hidden");
  if (hide) els.stage.focus({ preventScroll: true });
}

function openComparison() {
  const candidate = els.candidates?.[els.active];
  const asset = state.pair && currentAsset(candidate);
  if (!asset) return;
  const lb = lightbox ?? buildLightbox();
  if (!lb.dialog.open) lb.resume = els.video && !els.video.paused ? els.video : null;
  lb.media.querySelector("video")?.pause();
  lb.tabs.hidden = true;
  lb.tabs.replaceChildren();
  showVideoLink(lb.videoLink, candidateVideoSrc(candidate.item));
  const node = judgeAssetNode(asset, `${els.active} · ${asset.label}`, "lightbox-node");
  lb.media.replaceChildren(node);
  lb.media.dataset.tab = "hero";
  lb.caption.textContent = `${els.active} · ${asset.label}`;
  if (!lb.dialog.open) lb.dialog.showModal();
  els.video?.pause();
  lb.playback.show(asset.video ? node : undefined);
  if (asset.video) playVideo(node);
  lb.dialog.querySelector(".lightbox-close").focus({ preventScroll: true });
}

function openDetails() {
  if (!state.pair) return;
  const { item } = els.candidates[els.active];
  const kit = item.brandKit;
  const live = liveUrl(item);
  els.detailsContent.replaceChildren(
    h("h3", {}, item.codename ? `${els.active} · ${item.codename}` : item.title),
    ...(item.codename ? [h("p", { class: "candidate-identity" },
      item.title && item.title !== "Visual candidate" ? h("span", {}, item.title) : null,
      kindBadge(item), live ? openLive(live, item.codename) : null)] : []),
    notesSection(item, [
      ...(item.links ?? []).map((link) => liveLink(link.href, link.label, "drawer-link")),
      item.media?.preview_url && !live ? liveLink(item.media.preview_url, "Open preview", "drawer-link") : null,
      item.url ? liveLink(item.url, `Visit ${item.domain ?? siteHost(item.url)}`, "drawer-link") : null,
      kit?.site && kit.site !== item.url ? liveLink(kit.site, `Visit ${siteHost(kit.site)}`, "drawer-link") : null,
    ].filter(Boolean)),
    ...(kit ? [
      h("ul", { class: "swatches", "aria-label": "Palette" }, ...kit.colors.map((color) => swatchEl(color, item.title, (ok, hex) => announce(ok ? `Copied ${hex}` : "Couldn't copy colour")))),
      h("dl", { class: "specimen", "aria-label": "Typography" },
        specimenRow("Display", kit.type.display, 24),
        kit.type.heading ? specimenRow("Heading", kit.type.heading, 19) : null,
        specimenRow("Body", kit.type.body, 15),
        specimenRow("Mono", kit.type.mono, 13)),
    ] : []));
  els.details.showModal();
}

function hideMediaControls() {
  els.view.classList.remove("is-chrome-hidden", "has-live-pair");
  els.video?.pause();
  els.video = undefined;
  els.playback.show();
  showVideoLink(els.videoLink);
  for (const control of [els.viewport, els.switcher, els.identity, els.assets, els.fallback, els.zoom, els.inspect, els.pairActions, els.axesButton, els.split, els.liveVotes]) control.hidden = true;
}

/** Mount both candidates once for the lifetime of the pair. */
function showPair(pair, canVote = true) {
  state.pair = pair;
  resetTaste();
  els.active = "A";
  els.video?.pause();
  els.video = undefined;
  els.selectedView = undefined;
  const left = liveUrl(pair.left);
  const right = liveUrl(pair.right);
  const live = Boolean(left && right);
  els.view.classList.toggle("has-live-pair", live);
  els.split.hidden = !live;
  els.split.textContent = "Split";
  els.candidates = { A: candidateLayer(pair.left, "A", live && left), B: candidateLayer(pair.right, "B", live && right) };
  const sections = Object.entries(els.candidates).flatMap(([slot, { item }]) => {
    const { axis, tradeoffs, parent } = item;
    if (!axis && !tradeoffs?.length && !parent) return [];
    return [h("section", {},
      h("h3", {}, `${slot} · ${spoken(item)}`),
      axis ? h("p", {}, h("strong", {}, "Axis "), axis) : null,
      tradeoffs?.length ? h("ul", {}, ...tradeoffs.map((entry) => h("li", {}, entry))) : null,
      parent ? h("p", {}, h("strong", {}, "Parent "), parent) : null)];
  });
  els.axesContent.replaceChildren(...sections);
  els.axesButton.hidden = !sections.length;
  for (const button of els.switcher.children) {
    const { codename } = els.candidates[button.dataset.slot].item;
    button.replaceChildren(button.dataset.slot, ...(codename ? [h("span", { class: "judge-switch-name", "aria-hidden": "true" }, ` · ${codename}`)] : []));
  }
  els.stage.className = "stage is-comparing";
  els.stage.replaceChildren(els.candidates.A.layer, els.candidates.B.layer);
  els.switcher.hidden = false;
  els.inspect.hidden = false;
  els.viewport.hidden = !Object.values(els.candidates).some(({ assets }) => assets.some(({ id }) => id === "mobile"));
  setCandidate("A");
  state.shownAt = performance.now();
  state.locked = !canVote;
  els.legend.hidden = !canVote || live;
  els.liveVotes.hidden = !canVote || !live;
  els.pairActions.hidden = !canVote;
  for (const control of els.pairActions.querySelectorAll(".list-action")) control.hidden = Boolean(state.duelId);
}

const eligibleDuels = () => state.decks.filter((d) => d.duel && d.canJudge);

function renderProgress() {
  const round = state.progress?.round;
  if (state.progress?.cadence === "forever") {
    const votes = plural(round.judged, "vote");
    els.progress.hidden = false;
    els.progress.textContent = `${votes} · ∞`;
    els.progress.setAttribute("aria-label", `${votes}, Forever deck`);
    return;
  }
  const duels = state.duelId && round ? eligibleDuels() : null;
  const pairs = state.progress?.pairs;
  const target = round?.target || pairs?.total || duels?.length || 0;
  els.progress.hidden = !target;
  if (!target) return;
  const judged = Math.min(round?.judged ?? target - pairs.remaining, target);
  els.progress.textContent = `${judged}/${target}`;
  els.progress.setAttribute("aria-label", `${judged} of ${target} pairs judged`);
}

function acknowledge(text, ms = 2400) {
  if (!els) return;
  clearTimeout(state.ackTimer);
  const ack = els.ack;
  ack.textContent = text;
  ack.hidden = false;
  state.ackTimer = setTimeout(() => { ack.hidden = true; }, ms);
}

function showError(text) {
  els.error.hidden = true;
  els.error.textContent = text;
  void els.error.offsetWidth;
  els.error.hidden = false;
}
function hideError() { if (els) els.error.hidden = true; }

function resetTaste() {
  state.legacyNote = "";
  state.restoredTasteTags = undefined;
  els.noteInput.value = "";
  els.note.close();
}

function tastePayload() {
  return { taste_note: els.noteInput.value.trim() || undefined, taste_tags: state.restoredTasteTags };
}

/** Append a conviction vote for the displayed comparison. */
async function choose({ outcome, conviction, label }) {
  if (state.locked || state.inFlight || !state.pair) return;
  const pair = state.pair;
  const duelId = state.duelId;
  const listId = state.listId;
  const lensId = state.lensId;
  const reqSeq = ++state.requestSeq;
  const guard = currentGuard("judge");
  const isCurrent = () => guard() && state.requestSeq === reqSeq;
  state.inFlight = true;
  state.inFlightToken = reqSeq;
  state.locked = true;
  const ms = Math.round(performance.now() - state.shownAt);
  els.note.close();
  const votes = els.legend.hidden ? els.liveVotes : els.legend;
  votes.classList.add("is-saving");
  hideError();
  const taste = tastePayload();
  try {
    let next;
    if (duelId) {
      const winner_slot = outcome === "left" ? pair.left.id : outcome === "right" ? pair.right.id : "tie";
      await api(`${duelApi(duelId)}/vote`, { method: "POST", body: { winner_slot, conviction, ...taste, ...state.duelSeat?.() } });
      const deck = state.decks.find((d) => d.duel === duelId);
      if (deck) Object.assign(deck, { myVotes: 1, unjudged: 0 });
      if (isCurrent()) Object.assign(state.duel, { my_vote: winner_slot, my_conviction: conviction, my_taste_note: taste.taste_note });
    } else {
      ({ next } = await api(`${lensPath(listId, lensId)}/votes`, {
        method: "POST", body: { left: pair.left.id, right: pair.right.id, outcome, conviction, note: state.legacyNote || undefined, ...taste, ms },
      }));
      const deck = state.decks.find((d) => d.id === `${listId}/${lensId}`);
      if (deck) deck.progress = next.progress;
    }
    refreshDecksSoon();
    if (!isCurrent()) return;
    resetTaste();
    if (duelId) {
      const queued = els.split.hidden && eligibleDuels().find((d) => d.unjudged && d.duel !== duelId);
      if (queued) {
        const ready = navigate(queued.href);
        const nextGuard = currentGuard("judge");
        await ready;
        if (nextGuard()) {
          acknowledge(`${label} recorded`);
          announce(`${label} recorded. ${els.question.textContent}`);
        }
        return;
      }
      state.progress.round = { judged: 1, target: 1, complete: true, label: "Vote recorded" };
      renderProgress();
      return renderComplete(`${label} recorded. The builders stay hidden until settlement.`);
    }
    renderRound(next);
    if (state.pair) {
      acknowledge(`${label} recorded · u to undo`);
      announce(`${label} recorded. New pair: ${spoken(next.pair.left)} or ${spoken(next.pair.right)}.`);
    }
  } catch (err) {
    if (!isCurrent()) return;
    if (duelId && err.status === 409) {
      refreshDecksSoon();
      await showDuelJudge(duelId, guard);
      return;
    }
    const message = duelId ? err.message : "Couldn't save that vote. Try again.";
    showError(message);
    state.locked = false;
  } finally {
    if (state.inFlightToken === reqSeq) {
      state.inFlight = false;
      state.inFlightToken = null;
      votes.classList.remove("is-saving");
    }
  }
}

/** Undo: the server appends a retraction; the retracted pair returns with the same sides and note. */
async function undo() {
  if (state.duelId || state.inFlight) return;
  const gen = state.navGen;
  const listId = state.listId;
  const lensId = state.lensId;
  const reqSeq = ++state.requestSeq;
  state.inFlight = true;
  state.inFlightToken = reqSeq;
  state.locked = true;
  try {
    const res = await api(`${lensPath(listId, lensId)}/undo`, { method: "POST", body: {} });
    if (res.retracted) refreshDecksSoon();
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    if (!res.retracted) { acknowledge("Nothing to undo in this deck"); state.locked = !state.pair; return; }
    hideError();
    showPair({ left: res.restored.left, right: res.restored.right });
    state.legacyNote = res.restored.note;
    state.restoredTasteTags = res.retracted.taste_tags;
    els.noteInput.value = res.retracted.taste_note ?? "";
    state.progress = res.progress;
    renderProgress();
    acknowledge("Vote retracted — the log keeps both records");
    announce(`Vote undone. Back to ${spoken(res.restored.left)} or ${spoken(res.restored.right)}.`);
  } catch {
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    showError("Couldn't undo that vote. Nothing changed; try again.");
    if (state.pair) state.locked = false;
  } finally {
    if (state.inFlightToken === reqSeq) { state.inFlight = false; state.inFlightToken = null; }
  }
}

/** Skip: show a different pair without recording anything. */
async function skip() {
  if (state.duelId || state.locked || state.inFlight || !state.pair) return;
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
    showPair(res.pair);
    acknowledge("Skipped, nothing recorded");
    announce(`Skipped. New pair: ${spoken(res.pair.left)} or ${spoken(res.pair.right)}.`);
  } catch {
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    showError("Couldn't load another pair. Try again.");
    state.locked = false;
  } finally {
    if (state.inFlightToken === reqSeq) { state.inFlight = false; state.inFlightToken = null; }
  }
}

function act(action) {
  if (Object.hasOwn(CHOICES, action)) return choose(CHOICES[action]);
  if (action === "undo") return undo();
  if (action === "skip") return skip();
  if (action === "note" && state.pair && (!els.legend.hidden || !els.liveVotes.hidden) && !els.note.open) {
    els.note.showModal();
    els.noteInput.focus();
  }
  if (action === "split") return toggleSplit();
  if (action === "axes" && !els.axesButton.hidden) return els.axes.showModal();
  if (action === "desktop") return setViewport("desktop");
  if (action === "mobile") return setViewport("mobile");
  if (action === "zoom") return openComparison();
  if (action === "inspect") return openDetails();
  if (action === "hide" && state.pair) return toggleChrome();
  if (action === "A" || action === "B") return setCandidate(action);
  if (action === "flip") return flipCandidate();
  if (action === "playback") return toggleVideo(els.video);
}

const LIVE_KEYS = { 1: "A", 2: "B", 3: null, 4: null, 5: null, f: "split", F: "split" };
const KEYMAP = {
  ArrowLeft: "A", a: "A", A: "A", ArrowRight: "B", b: "B", B: "B", " ": "flip",
  1: "clear-left", 2: "edge-left", 3: "both-weak", 4: "edge-right", 5: "clear-right",
  t: "tie", T: "tie", "=": "tie",
  u: "undo", U: "undo", z: "zoom", Z: "zoom",
  d: "desktop", D: "desktop", m: "mobile", M: "mobile",
  n: "note", N: "note", s: "skip", S: "skip",
  i: "inspect", I: "inspect", h: "hide", H: "hide",
  p: "playback", P: "playback",
};
const LEGACY_DUEL_KEYS = {
  ArrowLeft: "left", a: "left", A: "left", 1: "left",
  ArrowRight: "right", b: "right", B: "right", 2: "right",
  t: "tie", T: "tie", "=": "tie", ArrowDown: "tie",
};

const inTextField = (target) => target instanceof Element && Boolean(target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']"));

function onKeyDown(e) {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  if (inTextField(e.target)) return;
  if (e.target instanceof Element && e.target.closest("video") && (e.key === " " || e.key.startsWith("Arrow"))) return;
  if (lightbox?.dialog.open) {
    if (/^p$/i.test(e.key) && lightbox.tabs.hidden) {
      e.preventDefault();
      if (!e.repeat) toggleVideo($("video", lightbox.media));
    } else if (e.key.toLowerCase() === "z") {
      e.preventDefault();
      lightbox.dialog.close();
    } else if (state.view === "judge" && lightbox.tabs.hidden && !els.viewport.hidden && /^[dm]$/i.test(e.key)) {
      e.preventDefault();
      setViewport(e.key.toLowerCase() === "m" ? "mobile" : "desktop");
      openComparison();
    }
    return;
  }
  if (e.key === "?") {
    e.preventDefault();
    if (!e.repeat) $("#keys-sheet").togglePopover();
    return;
  }
  if (state.view === "duels") {
    if (/^p$/i.test(e.key)) {
      const dialog = $(".lightbox[open]", main);
      const video = dialog ? $("video", dialog) : $(".vx-comparison video[data-active]", main);
      if (video) {
        e.preventDefault();
        if (!e.repeat) toggleVideo(video);
      }
      return;
    }
    const action = LEGACY_DUEL_KEYS[e.key];
    if (!action) return;
    const button = $(`[data-duel-choice="${action}"]:enabled`, main);
    if (!button) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) button.click();
    return;
  }
  if (state.view !== "judge" || !els) return;
  if (els.note.open || els.details.open || els.axes.open || els.menu.matches(":popover-open") || $("#keys-sheet").matches(":popover-open")) return;
  const stageFocused = [document.body, main, els.stage].includes(e.target);
  // Tab flickers from the stage; Shift+Tab and Tab on controls still navigate normally.
  let action = KEYMAP[e.key];
  if (!els.split.hidden && Object.hasOwn(LIVE_KEYS, e.key)) action = LIVE_KEYS[e.key];
  if (e.key === "Tab" && !e.shiftKey && stageFocused) action = "flip";
  if (!action || (!state.pair && action !== "undo")) return;
  if (action === "playback" && !els.video) return;
  if (e.key === " " && e.target instanceof Element && e.target.closest("button, a")) return;
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat) act(action);
}

// ---- Rank ----

function duelRiff(duel) {
  if (!duel.my_vote || duel.my_conviction === "both_weak") return null;
  const survivors = duel.arms.filter(({ slot }) => duel.my_vote === "tie" || duel.my_vote === slot)
    .map(({ payload }) => ({ codename: payload.codename, url: liveUrl(payload) }));
  return survivors.length && survivors.every(({ url }) => url) ? copyRiffButton(survivors, duel.my_taste_note) : null;
}

async function showDuelRank() {
  const id = state.duelId;
  const guard = currentGuard("rank");
  const panel = h("section", { class: "page rank", "aria-busy": "true" }, h("p", { role: "status" }, "Loading results…"));
  main.replaceChildren(panel);
  try {
    const duel = await api(duelApi(id));
    if (!guard()) return;
    const weak = duel.my_conviction === "both_weak";
    const tied = duel.my_vote === "tie";
    const winning = (arm) => duel.my_vote === arm.slot;
    const arms = [...duel.arms].sort((a, b) => Number(winning(b)) - Number(winning(a)));
    const result = !duel.my_vote ? "No vote recorded" : weak ? "Both Weak" : tied ? "Tie (Equal)"
      : duel.my_conviction === "edge" ? "Edge win" : "Clear win";
    panel.replaceChildren(
      h("header", { class: "queue-head" }, h("div", {},
        h("p", { class: "eyebrow" }, "Twincast · Your result"),
        h("h1", { class: "page-title rank-question" }, duel.title),
        h("p", { class: "page-sub" }, result)),
      h("div", { class: "queue-actions" },
        h("a", { class: "pill", href: duelPath(id), "data-link": true }, "Open duel"),
        duelRiff(duel),
        duel.status === "settled" ? h("a", { class: "pill", href: `/app/duels/${enc(id)}`, "data-link": true }, "View reveal") : null)),
      h("div", { class: "board-wrap" }, h("table", { class: "board" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Rank"), h("th", { scope: "col" }, "Entry"))),
        h("tbody", {}, ...arms.map((arm, index) => h("tr", {},
          h("td", {}, weak || !duel.my_vote ? "—" : tied ? "1" : String(index + 1)),
          h("td", {}, arm.payload.codename ?? arm.payload.title)))))));
  } catch (err) {
    if (guard()) panel.replaceChildren(h("p", { role: "alert", class: "error-line" }, err.message));
  } finally {
    if (guard()) panel.removeAttribute("aria-busy");
  }
}

async function showRankView() {
  const deck = currentDeck();
  if (!deck) return showDeckQueue();
  const gen = state.navGen;
  const reqSeq = ++state.requestSeq;
  const listId = deck.list;
  const lensId = deck.lens;
  await showRank(main, {
    api, deck, session: state.session, openLightbox,
    judge: state.rankJudge,
    onJudgeChange: (j) => { state.rankJudge = j; showRankView(); },
    judgeHref: judgePath(listId, lensId),
    isCurrent: () => isCurrentView(gen, "rank", listId, lensId) && state.requestSeq === reqSeq,
  });
}

// ---- Blind duels: one-pair decks ----

const duelSelection = { lane: "human", ids: {}, focus: null };
async function showDuelsView() {
  const panel = h("div", { class: "page vx-workspace duels-page" });
  main.replaceChildren(panel);
  duelSelection.focus = state.duelId;
  await showDuels(panel, api, state.session, duelSelection);
}

// ---- New deck (import) ----

async function refreshLists() {
  state.lists = (await api("/api/lists")).lists;
}

async function showNew() {
  const guard = currentGuard("new");
  try { await refreshLists(); } catch {}
  if (!guard()) return;
  const collections = state.lists.map((list) => h("li", { class: "collection-row" },
    h("div", {},
      h("p", { class: "collection-title" }, list.title),
      h("p", { class: "collection-meta" }, `${plural(list.itemCount, "entry", "entries")} · ${plural(list.lenses.length, "deck")} · ${plural(list.judgments, "vote")}`)),
    h("div", { class: "lens-links" }, ...list.lenses.map((l) => h("a", { class: "lens-link", href: judgePath(list.id, l.id), "data-link": true, title: l.question }, l.title)))));
  main.replaceChildren(h("section", { class: "page page-narrow", "aria-labelledby": "new-title" },
    h("header", { class: "queue-head" },
      h("div", {},
        h("p", { class: "eyebrow" }, "New deck"),
        h("h1", { class: "page-title", id: "new-title" }, "Bring in entries"),
        h("p", { class: "page-sub" }, "Paste Markdown, a table or JSON. Every entry gets a deck question; visual decks need a screenshot or brand kit for each entry.")),
      h("div", { class: "queue-actions" }, h("a", { class: "pill", href: "/app", "data-link": true }, "Back to the Deck Queue"))),
    importForm(),
    state.lists.length ? h("section", { class: "queue-group" }, h("h2", { class: "group-title" }, "Collections"), h("ul", { class: "collections" }, ...collections)) : null));
  if (location.hash === "#import") $("#import")?.scrollIntoView();
}

function importForm() {
  const text = h("textarea", { id: "import-text", spellcheck: "false", placeholder: "- **[Stripe](https://stripe.com)** — editorial product craft\n- **[Linear](https://linear.app)** — disciplined dark surfaces\n\nor JSON: [{\"title\": \"…\", \"body\": \"…\", \"url\": \"…\"}]" });
  const file = h("input", { type: "file", id: "import-file", accept: ".md,.markdown,.txt,.json,.jsonl,text/markdown,text/plain,application/json" });
  const fileName = h("span", { class: "file-name" });
  const dest = h("select", { id: "import-dest" }, h("option", { value: "" }, "A new collection"), ...state.lists.map((l) => h("option", { value: l.id }, `Add to ${l.title}`)));
  const title = h("input", { type: "text", id: "import-title", maxlength: "200", placeholder: "Taken from the file's first heading" });
  const titleField = h("label", { class: "field" }, h("span", {}, "Collection title"), title);
  const lensTitle = h("input", { type: "text", id: "import-lens-title", maxlength: "80", placeholder: "Overall" });
  const lensQuestion = h("input", { type: "text", id: "import-lens-question", maxlength: "200", placeholder: "Which is better?" });
  const status = h("p", { class: "import-status", role: "status" });
  const preview = h("div", { class: "preview", id: "import-preview", hidden: true });
  const previewBtn = h("button", { class: "pill", type: "submit" }, "Preview entries");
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
    const addBtn = h("button", { class: "pill primary", type: "button" });
    const sync = () => {
      const n = boxes.filter((b) => b.checked).length;
      addBtn.textContent = n ? `Add ${plural(n, "entry", "entries")}` : "Choose entries to add";
      addBtn.disabled = n === 0;
    };
    boxes.forEach((b) => b.addEventListener("change", sync));
    const sectionPick = detected.sections.length
      ? h("select", { "aria-label": "Markdown section", class: "section-pick" },
        h("option", { value: "" }, "Every section"),
        ...detected.sections.map((s) => h("option", { value: s.title, selected: s.title === section }, `${"  ".repeat(Math.max(0, s.level - 2))}${s.title}`)))
      : null;
    sectionPick?.addEventListener("change", () => { section = sectionPick.value; runPreview(); });
    const all = h("button", { class: "pill quiet", type: "button", onclick: () => { const on = boxes.some((b) => !b.checked); boxes.forEach((b) => { b.checked = on; }); sync(); } }, "Select all or none");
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
        try { state.decks = (await api("/api/decks")).decks; } catch {}
        const lens = res.lenses.at(-1) ?? res.lenses[0];
        const parts = [`${res.added} added`, res.updated ? `${res.updated} updated` : null, res.unchanged ? `${res.unchanged} unchanged` : null].filter(Boolean).join(", ");
        status.replaceChildren(`${res.list.title}: ${parts}.`, " ", h("a", { href: judgePath(res.listId, (lens ?? {}).id ?? ""), "data-link": true }, "Start judging"));
        if (res.missing?.length) status.append(` ${res.missing.length} existing ${res.missing.length === 1 ? "entry isn't" : "entries aren't"} in this source; kept as they are.`);
        preview.hidden = true;
        detected = null;
        text.value = "";
        fileName.textContent = "";
        announce(`${res.list.title}: ${parts}.`);
        status.querySelector("a")?.focus();
      } catch (err) {
        status.className = "import-status error";
        status.textContent = err.message;
        addBtn.disabled = false;
      }
    });
    sync();
    preview.replaceChildren(
      h("div", { class: "preview-head" },
        h("span", {}, `${plural(detected.items.length, "entry", "entries")} detected · ${detected.format === "json" ? "JSON" : "Markdown"}`),
        h("div", { class: "deck-actions" }, sectionPick, all)),
      h("ul", { class: "preview-list" }, ...detected.items.map((it, i) => h("li", { class: "preview-row" },
        h("label", {},
          boxes[i],
          h("span", { class: "preview-text" },
            h("span", { class: "preview-title" }, it.title),
            it.body || it.url ? h("span", { class: "preview-body", id: `pv-${it.index}` }, it.url ? siteHost(it.url) + (it.body ? ` · ${it.body}` : "") : it.body) : null),
          h("span", { class: "preview-kind" }, it.kind))))),
      h("div", { class: "preview-head" }, h("span", {}, "Nothing is written until you add."), addBtn));
    preview.hidden = false;
  }

  const form = h("form", { class: "import", id: "import-form" },
    h("label", { class: "field" }, h("span", {}, "Paste entries"), text, h("small", {}, "Markdown bullets (bold or linked titles, text after — becomes the description), Markdown tables, one entry per line, or JSON / JSONL.")),
    h("div", { class: "file-pick" }, h("label", { class: "pill", for: "import-file" }, "Choose a file"), file, fileName),
    h("div", { class: "field-row" }, h("label", { class: "field" }, h("span", {}, "Destination"), dest), titleField),
    h("div", { class: "field-row" },
      h("label", { class: "field" }, h("span", {}, "Deck title"), lensTitle),
      h("label", { class: "field" }, h("span", {}, "Deck question"), lensQuestion)),
    h("div", { class: "import-actions" }, previewBtn, status),
    preview);
  form.addEventListener("submit", (e) => { e.preventDefault(); section = ""; runPreview(); });
  return h("section", { class: "import-section", id: "import", "aria-labelledby": "import-title" },
    h("h2", { class: "group-title", id: "import-title" }, "Import"),
    form);
}

// ---- Boot ----

function wire() {
  window.addEventListener("keydown", onKeyDown, { capture: true });
  window.addEventListener("pagehide", pauseWorkspaceVideos);
  document.addEventListener("click", (e) => {
    if (e.target instanceof Element && e.target.closest("a.open-video")) pauseWorkspaceVideos();
    const a = e.target instanceof Element ? e.target.closest("a[data-link]") : null;
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    e.preventDefault();
    navigate(url.pathname + url.search + url.hash);
    if (url.hash === "#import") requestAnimationFrame(() => $(url.hash)?.scrollIntoView());
    else window.scrollTo(0, 0);
  });
  window.addEventListener("popstate", () => route());
  window.addEventListener("hashchange", () => { if (location.hash && location.hash !== "#import") route(); });
  for (const k of document.querySelectorAll("#keys-sheet kbd")) if (["←", "→", "↓"].includes(k.textContent)) k.replaceWith(keyCap(k.textContent));
  // Refresh theme-specific charts.
  const refreshTheme = () => {
    if (state.view === "analyze") route();
  };
  document.addEventListener("verdict:theme", refreshTheme);
  darkPreviews.addEventListener("change", refreshTheme);
}

async function boot() {
  wire();
  try {
    const [session, lists, decks] = await Promise.all([api("/api/session"), api("/api/lists"), api("/api/decks")]);
    state.session = session;
    state.lists = lists.lists;
    state.decks = decks.decks;
  } catch (err) {
    main.replaceChildren(h("div", { class: "page" }, h("h1", { class: "page-title" }, "Verdict"), h("p", { class: "error-line" }, `Couldn't reach Verdict. ${err.message}`)));
    return;
  }
  await route();
}

boot();
