import { showDuels } from "./duels.js";
import { showAnalyze } from "./app-analyze.js";
import { showRank } from "./app-rank.js";
import {
  $, announce, api, chevronDownIcon, darkPreviews, duelClip, duelScreenshot, enc, expandIcon, externalIcon, h, keyCap, liveLink, mediaNode, mediaTabs, metadataRows, proxyMediaUrl,
  motionVideo, nextIcon, playIcon, plural, presentation, prevIcon, reduceMotion, siteHost, specimenRow, store, swatchEl, syncVideoControls, toggleSyncedVideos,
} from "./app-kit.js";

// Verdict cockpit. Three nouns (Entry · Deck · Vote), three verbs (Judge · Rank · Analyze).
// Dependency-free ES modules; every value comes from the JSON API (src/app.mjs) and is set as text, never innerHTML.

const main = $("#main");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  choice: null,
  viewport: "hero",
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
  : deck.progress.round.target > 0 && !deck.progress.round.complete;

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

async function route() {
  $("#keys-sheet").hidePopover();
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
  const next = state.decks.find((d) => awaitingRound(d) && d.canJudge !== false) ?? state.decks[0];
  const titles = { decks: "Deck Queue", judge: "Judge", rank: "Rank", analyze: "Analyze", duels: "Blind duels", new: "New deck" };
  document.title = `${titles[state.view] ?? "Verdict"}${deck && ["judge", "rank"].includes(state.view) ? ` · ${deck.collection} · ${deck.title}` : ""} · Verdict`;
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
  const show = ["judge", "rank"].includes(state.view) && !(state.view === "judge" && state.duelId) && decks.length > 0;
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
      h("span", { class: "deck-tab-collection" }, d.collection),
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
  const pct = d.duel ? d.myVotes * 100 : round?.complete ? 100 : Math.round(100 * round.judged / (round.target || 1));
  const status = d.duel
    ? d.myVotes ? "Your vote is in" : d.canJudge ? "1 blind pair waiting" : d.lane === "human" ? "Human judges only" : "Frontier judges only"
    : round.complete ? "Round complete" : round.target ? `${round.judged} of ${round.target} pairs judged` : "Add at least two entries";
  return h("article", { class: `deck-card${waiting ? "" : " is-done"}`, "data-deck": d.id },
    covers,
    h("div", { class: "deck-body" },
      h("ul", { class: "deck-tags", "aria-label": "Tags" }, ...(d.initiative ? [plural(d.entries, "candidate")] : d.tags).map((t) => h("li", {}, t))),
      h("h3", { class: "deck-question" },
        h("a", { href: d.href, "data-link": true, class: "deck-link" }, d.initiative ? d.collection : d.question)),
      d.duel ? null : h("p", { class: "deck-meta" }, d.initiative ? d.question : d.collection),
      h("div", { class: "deck-progress" },
        h("span", { class: "deck-progress-bar", role: "img", "aria-label": `${pct}% of pairs judged` },
          h("span", { class: `deck-progress-fill ${presentation({ width: `${pct}%` })}` })),
        h("span", { class: "deck-progress-text" }, d.initiative && round.target ? `${status} · ${round.label}` : status)),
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
  "clear-left": { label: "Clear Left", number: "1", keys: "1 Shift+ArrowLeft Shift+A", outcome: "left", conviction: "clear" },
  "edge-left": { label: "Edge Left", number: "2", keys: "2 ArrowLeft A", outcome: "left", conviction: "edge" },
  "both-weak": { label: "Both Weak", number: "3", keys: "3 ArrowDown W", outcome: "tie", conviction: "both_weak" },
  "edge-right": { label: "Edge Right", number: "4", keys: "4 ArrowRight B", outcome: "right", conviction: "edge" },
  "clear-right": { label: "Clear Right", number: "5", keys: "5 Shift+ArrowRight Shift+B", outcome: "right", conviction: "clear" },
  tie: { label: "Tie (Equal)", number: "t", keys: "T", outcome: "tie", conviction: "clear" },
};

function buildJudge() {
  const noteInput = h("input", { id: "note-input", type: "text", maxlength: "280", autocomplete: "off", enterkeyhint: "done",
    "aria-label": "Taste note", placeholder: "Taste note" });
  const tasteBar = h("form", { class: "taste-bar", id: "taste-bar", hidden: true, onsubmit: (e) => {
    e.preventDefault();
    if (state.choice) choose(CHOICES[state.choice]);
    else noteInput.blur();
  } }, noteInput);
  const noteButton = h("button", { class: "note-toggle", type: "button", "aria-controls": "taste-bar",
    "aria-expanded": "false", "aria-keyshortcuts": "N", onclick: () => showNote(tasteBar.hidden, true) }, "Add note…");
  noteInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); showNote(false, true); }
  });

  const viewportButtons = [["hero", "Desktop", "D"], ["mobile", "Mobile", "M"]].map(([mode, label, key]) =>
    h("button", { class: "viewport-choice", type: "button", "data-mode": mode, "aria-keyshortcuts": key,
      "aria-pressed": String(state.viewport === mode), onclick: () => setViewport(mode) }, label));
  const viewport = h("div", { class: "viewport-switch", hidden: true, role: "group", "aria-label": "Preview viewport" }, ...viewportButtons);
  const play = h("button", { class: "pill media-action", type: "button", hidden: true, "aria-keyshortcuts": "P Space",
    onclick: () => toggleSyncedVideos(els.stage) }, playIcon(), "Play / pause");
  const zoom = h("button", { class: "pill media-action", type: "button", hidden: true, "aria-keyshortcuts": "Z",
    onclick: () => openComparison() }, expandIcon(), "Zoom");
  const submit = h("button", { type: "button", class: "submit-choice", hidden: true,
    onclick: () => state.choice && choose(CHOICES[state.choice]) }, "Submit vote");
  const barButton = (action, label, key, extra = "", keys = key.toUpperCase()) => h("button", {
    type: "button", class: `act act-${action}${extra}`, "data-action": action, onclick: () => act(action), ...(action in CHOICES ? { "aria-pressed": "false" } : {}),
    "aria-keyshortcuts": keys,
  }, label);
  const conviction = h("div", { class: "conviction", role: "group", "aria-label": "Conviction" },
    ...Object.entries(CHOICES).filter(([id]) => id !== "tie").map(([id, c]) => barButton(id, c.label, c.number, " choice", c.keys)));
  const extras = h("div", { class: "vote-extras" },
    barButton("tie", CHOICES.tie.label, "t"),
    barButton("undo", "Undo", "u", " list-action"),
    barButton("skip", "Skip", "s", " list-action"),
    noteButton, submit);

  const view = h("section", { class: "judge", "aria-labelledby": "question" },
    h("header", { class: "prompt" },
      h("div", { class: "judge-context" },
        h("p", { class: "eyebrow", id: "deck-kicker" }),
        h("div", { id: "judge-options" })),
      h("h1", { class: "question", id: "question" }),
      h("div", { class: "prompt-meta" },
        h("div", { class: "round-progress", id: "round-progress" },
          h("progress", { id: "progress-bar", max: "1", value: "0", "aria-labelledby": "progress-line" }),
          h("span", { class: "progress-line", id: "progress-line" })),
        h("div", { class: "judge-media-controls" }, viewport, play, zoom)),
      h("p", { class: "error-line", id: "error-line", role: "alert", hidden: true })),
    h("div", { class: "stage", id: "stage", role: "group", "aria-labelledby": "question" }),
    h("footer", { class: "choice-bar", id: "legend", role: "toolbar", "aria-label": "Vote" },
      conviction, extras, tasteBar,
      h("p", { class: "legend-ack", id: "legend-ack", "aria-hidden": "true" })));
  main.replaceChildren(view);
  els = {
    view, kicker: $("#deck-kicker"), question: $("#question"), stage: $("#stage"), noteInput, noteButton, tasteBar, viewportButtons, viewport, play, zoom, submit,
    error: $("#error-line"), legend: $("#legend"), ack: $("#legend-ack"), progress: $("#progress-line"),
    progressBar: $("#progress-bar"), options: $("#judge-options"),
  };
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
  els.kicker.textContent = deck?.collection ?? "Twincast";
  renderProgress();
  els.stage.replaceChildren(h("div", { class: "stage-loading", "aria-hidden": "true" }, h("span"), h("span")));
  if (state.duelId) return showDuelJudge(state.duelId, guard);
  if (!deck) return renderEmpty("Choose a deck to start judging.");
  if (deck.initiative) {
    els.view.classList.add("duel-judge");
    els.options.append(h("a", { class: "pill quiet", href: deck.rank_href, "data-link": true }, "View Rank →"));
  }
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
  els.view.classList.add("duel-judge");
  try {
    const duel = await api(duelApi(id));
    if (!guard()) return;
    state.duel = duel;
    els.question.textContent = duel.title;
    els.kicker.textContent = `Twincast · ${duel.varied_factor.replace(/_/g, " ")}`;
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
    showPair({ left, right }, "arrive", canVote);
    if (!canVote) showError(frontier ? "Voting requires an assigned Frontier judging seat." : "Voting requires a human Access identity.");
  } catch (err) {
    if (guard()) renderEmpty(`Couldn't load this duel. ${err.message}`);
  }
}

function renderRound({ pair, progress, empty }) {
  const wasConverged = state.progress?.round.converged;
  state.progress = progress;
  renderProgress();
  if (!pair) return renderEmpty(empty);
  const round = progress.round;
  if (round.complete && (!state.keepJudging || (round.converged && !wasConverged))) {
    return renderComplete(round.converged ? "The leading entry has separated from the field."
      : "You’ve reached the round target. More judgments can clarify the lead.", pair);
  }
  showPair(pair, "arrive");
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
      !deck?.initiative ? h("a", { class: "pill", href: next?.href ?? "/app", "data-link": true }, "Next Deck") : null,
      pair ? h("button", { class: "pill quiet", type: "button", onclick: () => {
        state.keepJudging = true;
        renderProgress();
        showPair(pair, "arrive");
        els.legend.querySelector("button")?.focus();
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

// ---- Progressive disclosure drawer ----

/** A CSS grid-row accordion. Closed content stays `inert`, so keyboard focus never lands inside a closed drawer. */
function buildDrawer({ side, label, hint, content, onToggle }) {
  const drawerId = `drawer-${side}`;
  const panel = h("div", { class: "disclosure-drawer", id: drawerId, "aria-hidden": "true" }, h("div", { class: "drawer-inner" }, content));
  panel.inert = true;
  const toggle = h("button", { class: "disclosure-toggle", type: "button", "aria-expanded": "false", "aria-controls": drawerId, "data-disclosure-toggle": side },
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
    if (!open) for (const v of panel.querySelectorAll("video")) v.pause();
    onToggle?.(open);
  };
  toggle.addEventListener("click", (e) => { e.stopPropagation(); setOpen(!open); });
  return { toggle, panel, setOpen, isOpen: () => open };
}

function notesSection(item, extraLinks = []) {
  const rows = metadataRows(item);
  return h("section", { class: "drawer-section drawer-notes", "aria-label": `${item.title} notes and metadata` },
    h("div", { class: "drawer-section-head" }, h("span", { class: "drawer-section-title" }, "Notes & metadata")),
    item.body ? h("p", { class: "drawer-full-body" }, item.body) : null,
    rows.length ? h("dl", { class: "drawer-kv" }, ...rows.map(([k, v]) => h("div", { class: "drawer-kv-row" }, h("dt", {}, k), h("dd", {}, v)))) : null,
    extraLinks.length ? h("div", { class: "drawer-links" }, ...extraLinks) : null);
}

// ---- Entry: visual dossier (brand kit) ----

function dossierEl(item, side) {
  const kit = item.brandKit;
  const titleId = `card-title-${side}`;
  const tabs = mediaTabs(kit);
  let current = "hero";
  const frame = h("div", { class: "media-frame", "data-tab": current });
  const cache = new Map();
  const tabButtons = tabs.map((t) => h("button", { class: "media-tab", type: "button", "data-tab": t.id, "aria-pressed": String(t.id === current) }, t.label));
  const dotButtons = tabs.map((t, idx) => h("button", { class: "carousel-dot", type: "button", "data-tab": t.id, "aria-label": `Show ${t.label} (${idx + 1} of ${tabs.length})` }));

  // The looping Motion clip plays right on the card face, picture-in-picture, while a still fills the frame.
  const pip = kit.media.motion
    ? h("button", { class: "motion-pip", type: "button", "aria-label": `Play ${item.title} motion full size`, onclick: (e) => { e.stopPropagation(); show("motion"); } },
      motionVideo(kit.media.motion, { poster: kit.media.hero, label: `${item.title} motion loop`, controls: false, autoplay: true, className: "pip-video" }),
      h("span", { class: "pip-label" }, playIcon(), "Motion"))
    : null;
  if (pip) pip.querySelector("video").tabIndex = -1;

  const show = (tab) => {
    current = tab;
    const view = tabs.find((t) => t.id === tab);
    frame.dataset.tab = tab;
    for (const b of tabButtons) b.setAttribute("aria-pressed", String(b.dataset.tab === tab));
    for (const d of dotButtons) d.toggleAttribute("aria-current", d.dataset.tab === tab);
    for (const v of frame.querySelectorAll(".media-video")) v.pause();
    let node = cache.get(tab);
    if (!node) { node = mediaNode(kit, view, item.title); cache.set(tab, node); }
    const content = tab === "motion" ? node : h("button", {
      class: "media-open", type: "button", "aria-label": `Expand ${item.title} ${view.alt}`,
      onclick: (e) => { e.stopPropagation(); openComparison(tab); },
    }, node);
    frame.replaceChildren(content);
    if (pip) pip.hidden = tab === "motion";
    if (tab === "motion" && !reduceMotion.matches) node.play?.().catch(() => {});
  };
  const step = (delta) => {
    const idx = tabs.findIndex((t) => t.id === current);
    show(tabs[(idx + delta + tabs.length) % tabs.length].id);
  };
  tabButtons.forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); show(b.dataset.tab); }));
  dotButtons.forEach((d) => d.addEventListener("click", (e) => { e.stopPropagation(); show(d.dataset.tab); }));

  const face = h("div", { class: "entry-face", "aria-label": `${item.title} screenshots and motion`, role: "group" },
    frame,
    pip,
    h("div", { class: "face-tabs media-tabs", role: "group", "aria-label": `${item.title} views` }, ...tabButtons),
    h("div", { class: "face-tools" },
      h("button", { class: "icon-button carousel-step carousel-prev", type: "button", "aria-label": `Previous ${item.title} view`, onclick: (e) => { e.stopPropagation(); step(-1); } }, prevIcon()),
      h("button", { class: "icon-button carousel-step carousel-next", type: "button", "aria-label": `Next ${item.title} view`, onclick: (e) => { e.stopPropagation(); step(1); } }, nextIcon()),
      h("button", { class: "icon-button media-expand", type: "button", "aria-label": `Expand ${item.title} media`, title: "Expand (Esc to close)", onclick: (e) => { e.stopPropagation(); openLightbox(item, current); } }, expandIcon())),
    h("div", { class: "carousel-dots", role: "group", "aria-label": `${item.title} view indicators` }, ...dotButtons));

  const typeRows = [
    specimenRow("Display", kit.type.display, 24),
    kit.type.heading ? specimenRow("Heading", kit.type.heading, 19) : null,
    specimenRow("Body", kit.type.body, 15),
    specimenRow("Mono", kit.type.mono, 13),
  ].filter(Boolean);
  const drawerContent = h("div", { class: "drawer-sections" },
    h("section", { class: "drawer-section dossier-palette", "aria-label": `${item.title} colour scheme` },
      h("div", { class: "drawer-section-head" }, h("span", { class: "drawer-section-title" }, "Palette"), h("span", { class: "drawer-section-meta" }, `${kit.colors.length} tokens · click to copy`)),
      h("ul", { class: "swatches" }, ...kit.colors.map((c) => swatchEl(c, item.title, (ok, hex) => acknowledge(ok ? `Copied ${hex}` : `Couldn't copy ${hex}`, 1600))))),
    h("section", { class: "drawer-section dossier-type", "aria-label": `${item.title} typography` },
      h("div", { class: "drawer-section-head" }, h("span", { class: "drawer-section-title" }, "Typography"), h("span", { class: "drawer-section-meta" }, "Rendered stack preview")),
      h("dl", { class: "specimen" }, ...typeRows)),
    notesSection(item, [
      liveLink(kit.site, `Visit ${siteHost(kit.site)}`, "drawer-link"),
      item.url && item.url !== kit.site ? liveLink(item.url, `Reference: ${siteHost(item.url)}`, "drawer-link") : null,
    ].filter(Boolean)));
  const drawer = buildDrawer({
    side, label: "Inspect brand kit & notes", hint: `${kit.colors.length} colours · type`, content: drawerContent,
    onToggle: (open) => article.classList.toggle("is-expanded", open),
  });

  const article = h("article", {
    class: "card entry dossier", "data-side": side, "data-item": item.id, "data-theme-captured": kit.theme, "aria-labelledby": titleId,
  },
    face,
    h("div", { class: "entry-meta" },
      h("div", { class: "entry-id" },
        h("span", { class: "entry-side", "aria-hidden": "true" }, side === "left" ? "Left" : "Right"),
        h("h2", { class: "card-title", id: titleId }, item.title),
        liveLink(kit.site, siteHost(kit.site)))),
    drawer.toggle,
    drawer.panel);
  article.drawer = drawer;
  article.showViewport = (mode) => show(tabs.some((tab) => tab.id === mode) ? mode : "hero");
  frame.addEventListener("error", (e) => { if (e.target instanceof HTMLImageElement) e.target.classList.add("failed"); }, true);
  show(current);
  return article;
}

// ---- Entry: preview image or plain text ----

function cardEl(item, side) {
  const titleId = `card-title-${side}`;
  const rows = metadataRows(item);
  const face = item.preview
    ? h("div", { class: "entry-face" },
      h("div", { class: "media-frame", "data-tab": "hero" },
        h("button", { class: "media-open", type: "button", "aria-label": `Expand ${item.title} preview`, onclick: (e) => { e.stopPropagation(); openComparison(); } },
          h("img", { class: "media-img", src: proxyMediaUrl(item.preview), alt: `${item.title} preview`, decoding: "async", draggable: "false" }))))
    : h("div", { class: "entry-face is-text", "aria-hidden": "true" }, h("span", { class: "text-face" }, item.title));
  const hasDrawer = Boolean(item.url || rows.length || (item.body && item.body.length > 140));
  const drawer = hasDrawer ? buildDrawer({
    side, label: "Inspect notes & metadata", hint: rows.length ? plural(rows.length, "field") : "full details",
    content: h("div", { class: "drawer-sections" }, notesSection(item, item.url ? [liveLink(item.url, `Visit ${item.domain ?? siteHost(item.url)}`, "drawer-link")] : [])),
    onToggle: (open) => card.classList.toggle("is-expanded", open),
  }) : null;
  const card = h("article", { class: `card entry comparison-card${item.preview ? " has-preview" : " is-text"}`, "data-side": side, "data-item": item.id, "aria-labelledby": titleId },
    face,
    h("div", { class: "entry-meta" },
      h("div", { class: "entry-id" },
        h("span", { class: "entry-side", "aria-hidden": "true" }, side === "left" ? "Left" : "Right"),
        h("h2", { class: "card-title", id: titleId }, item.title),
        item.url ? liveLink(item.url, item.domain ?? siteHost(item.url)) : item.origin ? h("span", { class: "card-source" }, item.origin) : null)),
    item.body ? h("p", { class: "card-body" }, item.body) : null,
    drawer?.toggle ?? null,
    drawer?.panel ?? null);
  card.drawer = drawer;
  face.querySelector("img")?.addEventListener("error", () => { face.classList.add("is-text"); face.replaceChildren(h("span", { class: "text-face" }, item.title)); });
  return card;
}

// ---- Lightbox ----

let lightbox = null;
function buildLightbox() {
  const media = h("div", { class: "lightbox-media" });
  const caption = h("p", { class: "lightbox-caption", id: "lightbox-caption" });
  const tabs = h("div", { class: "media-tabs", role: "group", "aria-label": "Views" });
  const close = h("button", { class: "pill lightbox-close", type: "button" }, "Close ", h("kbd", {}, "Esc"));
  const dialog = h("dialog", { class: "lightbox", id: "lightbox", "aria-labelledby": "lightbox-caption" }, h("div", { class: "lightbox-bar" }, caption, tabs, close), media);
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => { for (const v of media.querySelectorAll("video")) v.pause(); media.replaceChildren(); });
  document.body.append(dialog);
  lightbox = { dialog, media, caption, tabs };
  return lightbox;
}

export function openLightbox(item, tab) {
  const lb = lightbox ?? buildLightbox();
  const kit = item.brandKit;
  const tabs = mediaTabs(kit);
  lb.tabs.hidden = false;
  const render = (t) => {
    const view = tabs.find((entry) => entry.id === t);
    const node = mediaNode(kit, view, item.title);
    node.classList.add("lightbox-node");
    lb.media.replaceChildren(node);
    lb.media.dataset.tab = t;
    lb.caption.textContent = `${item.title} · ${view.label}`;
    for (const b of lb.tabs.children) b.setAttribute("aria-pressed", String(b.dataset.tab === t));
  };
  lb.tabs.replaceChildren(...tabs.map((t) => h("button", { class: "media-tab", type: "button", "data-tab": t.id, onclick: () => render(t.id) }, t.label)));
  render(tab);
  if (!lb.dialog.open) lb.dialog.showModal();
  lb.tabs.querySelector('[aria-pressed="true"]')?.focus();
}

function screenshot(item, mode, fallback = true) {
  if (item.brandKit) return item.brandKit.media[mode] || (fallback ? item.brandKit.media.hero : null);
  if (!state.duelId && item.media?.preview_url) {
    const { preview_url, ...media } = item.media;
    return duelScreenshot({ ...item, media }, mode, fallback);
  }
  return duelScreenshot(item, mode, fallback);
}

function comparisonImages(mode = state.viewport) {
  if (!state.pair) return [];
  return Object.entries(state.pair).flatMap(([side, item]) => {
    const src = screenshot(item, mode);
    return src ? [{ src, side }] : [];
  });
}

function openComparison(mode = state.viewport) {
  const images = comparisonImages(mode);
  if (!images.length) return;
  const lb = lightbox ?? buildLightbox();
  lb.tabs.hidden = true;
  lb.tabs.replaceChildren();
  lb.media.replaceChildren(...images.map(({ src, side }) =>
    h("figure", {}, h("figcaption", {}, `${side === "left" ? "Left" : "Right"}`),
      h("img", { class: "lightbox-node", src: proxyMediaUrl(src), alt: `${side} screenshot`, decoding: "async" }))));
  lb.media.dataset.tab = images.length === 2 ? "comparison" : "hero";
  lb.caption.textContent = "Screenshot comparison";
  if (!lb.dialog.open) {
    for (const video of els.stage.querySelectorAll("video")) video.pause();
    lb.dialog.showModal();
  }
  lb.dialog.querySelector(".lightbox-close").focus({ preventScroll: true });
}

function setViewport(mode) {
  if (!state.pair || (mode === "mobile" && els.viewport.hidden)) return;
  state.viewport = mode;
  for (const card of els.stage.children) card.showViewport?.(mode);
  for (const button of els.viewportButtons) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
}

function hideMediaControls() {
  els.viewport.hidden = els.play.hidden = els.zoom.hidden = true;
}

function duelCard(arm, side) {
  const titleId = `card-title-${side}`;
  const links = arm.links ?? (arm.media?.preview_url && !state.duelId
    ? [{ href: arm.media.preview_url, label: "Open preview" }] : []);
  const imageSrc = proxyMediaUrl(screenshot(arm, state.viewport));
  const image = imageSrc ? h("img", { src: imageSrc, alt: `${side === "left" ? "Left" : "Right"} screenshot`, decoding: "async" }) : null;
  const clip = state.duelId ? duelClip(arm) : arm.media?.video;
  const visual = Boolean(image || clip);
  const sideName = side === "left" ? "Left" : "Right";
  const title = visual && /^build result$/i.test(arm.title.trim()) ? null : arm.title;
  const copy = visual ? "" : (arm.copy ?? arm.body);
  const card = h("article", { class: "card entry duel-card", "data-side": side, "data-item": arm.id, "aria-labelledby": title ? titleId : null, "aria-label": title ? null : sideName },
    h("div", { class: "entry-meta" }, h("div", { class: "entry-id" },
      h("span", { class: "entry-side" }, sideName),
      title ? h("h2", { class: "card-title", id: titleId }, title) : null)),
    image ? h("button", { class: "duel-image", type: "button", "aria-label": `Zoom ${sideName.toLowerCase()} screenshot`,
      onclick: () => openComparison() }, image) : null,
    clip ? motionVideo(clip, { label: `${sideName} walkthrough`, poster: screenshot(arm, "hero"), className: "duel-video", preload: "auto" }) : null,
    copy ? h("p", { class: "duel-copy" }, copy) : null,
    !visual && links.length ? h("div", { class: "duel-links" }, ...links.map((link) => liveLink(link.href, link.label))) : null);
  if (image) card.showViewport = (mode) => {
    const src = proxyMediaUrl(screenshot(arm, mode));
    if (image.getAttribute("src") !== src) image.src = src;
    image.classList.toggle("is-mobile", Boolean(mode === "mobile" && screenshot(arm, mode, false)));
  };
  return card;
}

/** Render a fresh comparison and clear the previous vote draft. */
function showPair(pair, motion = "arrive", canVote = true) {
  state.pair = pair;
  resetTaste();
  const visual = [pair.left, pair.right].some((item) => screenshot(item, state.viewport) || (state.duelId ? duelClip(item) : item.media?.video));
  els.stage.className = `stage${visual ? " is-visual" : " is-text"}`;
  const render = (item, side) => {
    if (state.duelId || (item.media && Object.keys(item.media).length)) return duelCard(item, side);
    return item.brandKit ? dossierEl(item, side) : cardEl(item, side);
  };
  els.stage.replaceChildren(render(pair.left, "left"), render(pair.right, "right"));
  if (state.duelId || currentDeck()?.initiative) syncVideoControls(els.stage);
  els.viewport.hidden = ![pair.left, pair.right].some((item) => screenshot(item, "mobile", false));
  els.play.hidden = !els.stage.querySelector("video");
  els.zoom.hidden = !comparisonImages().length;
  setViewport(els.viewport.hidden ? "hero" : state.viewport);
  if (motion && !reduceMotion.matches) els.stage.classList.add(motion);
  state.shownAt = performance.now();
  state.locked = !canVote || Boolean(motion && !reduceMotion.matches);
  if (canVote && state.locked) {
    const guard = currentGuard("judge");
    setTimeout(() => { if (guard() && state.pair === pair) state.locked = false; }, 75);
  }
  els.legend.hidden = !canVote;
  for (const control of els.legend.querySelectorAll(".list-action")) control.hidden = Boolean(state.duelId);
}

const eligibleDuels = () => state.decks.filter((d) => d.duel && d.canJudge);

function renderProgress() {
  const round = state.progress?.round;
  const duels = state.duelId && round ? eligibleDuels() : null;
  if (currentDeck()?.initiative && round?.target) {
    els.progressBar.parentElement.hidden = false;
    els.progressBar.max = round.target;
    els.progressBar.value = Math.min(round.judged, round.target);
    els.progress.textContent = `Round 1 · ${Math.min(round.judged, round.target)} / ${round.target} pairs`;
    return;
  }
  const target = duels?.length || state.progress?.pairs?.total || round?.target || 0;
  els.progressBar.parentElement.hidden = !target;
  if (!target) return;
  const remaining = duels?.length ? duels.filter((d) => d.unjudged).length : state.progress?.pairs?.remaining ?? Math.max(0, target - round.judged);
  els.progressBar.max = target;
  els.progressBar.value = target - remaining;
  els.progress.textContent = `${remaining} / ${target} remaining`;
}

function acknowledge(text, ms = 2400) {
  if (!els) return;
  clearTimeout(state.ackTimer);
  els.ack.textContent = text;
  els.legend.classList.add("acknowledging");
  state.ackTimer = setTimeout(() => els?.legend.classList.remove("acknowledging"), ms);
}

function showError(text) {
  els.error.hidden = true;
  els.error.textContent = text;
  void els.error.offsetWidth;
  els.error.hidden = false;
}
function hideError() { if (els) els.error.hidden = true; }

function stageChoice(choice) {
  state.choice = choice;
  for (const button of els.legend.querySelectorAll("[aria-pressed][data-action]")) {
    button.setAttribute("aria-pressed", String(button.dataset.action === choice));
  }
  els.submit.hidden = !choice;
}

function resetTaste() {
  state.legacyNote = "";
  state.restoredTasteTags = undefined;
  els.noteInput.value = "";
  showNote(false);
  stageChoice(null);
}

function showNote(open, focus = false) {
  els.tasteBar.hidden = !open;
  els.noteButton.setAttribute("aria-expanded", String(open));
  els.noteButton.textContent = open ? "Hide note" : els.noteInput.value.trim() ? "Edit note…" : "Add note…";
  if (focus) (open ? els.noteInput : els.noteButton).focus({ preventScroll: true });
}

function tastePayload() {
  return { taste_note: els.noteInput.value.trim() || undefined, taste_tags: state.restoredTasteTags };
}

function toggleDrawers() {
  if (!els) return;
  const cards = [...els.stage.querySelectorAll(".card")].filter((c) => c.drawer);
  const open = !cards.some((c) => c.drawer.isOpen());
  for (const c of cards) c.drawer.setOpen(open);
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
  const [leftCard, rightCard] = els.stage.children;
  if (outcome === "tie") {
    const feedback = conviction === "both_weak" ? "weak" : "chosen";
    leftCard.classList.add(feedback);
    rightCard.classList.add(feedback);
  } else {
    (outcome === "left" ? leftCard : rightCard).classList.add("chosen");
    (outcome === "left" ? rightCard : leftCard).classList.add("dimmed");
  }
  hideError();
  const started = performance.now();
  const taste = tastePayload();
  try {
    let next;
    if (duelId) {
      const winner_slot = outcome === "left" ? pair.left.id : outcome === "right" ? pair.right.id : "tie";
      await api(`${duelApi(duelId)}/vote`, { method: "POST", body: { winner_slot, conviction, ...taste, ...state.duelSeat?.() } });
      const deck = state.decks.find((d) => d.duel === duelId);
      if (deck) Object.assign(deck, { myVotes: 1, unjudged: 0 });
    } else {
      ({ next } = await api(`${lensPath(listId, lensId)}/votes`, {
        method: "POST", body: { left: pair.left.id, right: pair.right.id, outcome, conviction, note: state.legacyNote || undefined, ...taste, ms },
      }));
      const deck = state.decks.find((d) => d.id === `${listId}/${lensId}`);
      if (deck) deck.progress = next.progress;
    }
    refreshDecksSoon();
    if (!isCurrent()) return;
    if (!reduceMotion.matches) await sleep(Math.max(0, 150 - (performance.now() - started)));
    if (!isCurrent()) return;
    resetTaste();
    if (duelId) {
      const queued = eligibleDuels().find((d) => d.unjudged && d.duel !== duelId);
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
      announce(`${label} recorded. New pair: ${next.pair.left.title} or ${next.pair.right.title}.`);
    }
  } catch (err) {
    if (!isCurrent()) return;
    leftCard.classList.remove("chosen", "dimmed", "weak");
    rightCard.classList.remove("chosen", "dimmed", "weak");
    if (duelId && err.status === 409) {
      refreshDecksSoon();
      await showDuelJudge(duelId, guard);
      return;
    }
    const message = duelId ? err.message : "Couldn't save that vote. Try again.";
    showError(message);
    state.locked = false;
  } finally {
    if (state.inFlightToken === reqSeq) { state.inFlight = false; state.inFlightToken = null; }
  }
}

/** Undo: the server appends a retraction; the retracted pair returns with the same sides and note ([JUDGE-5]). */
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
    showPair({ left: res.restored.left, right: res.restored.right }, "return");
    state.legacyNote = res.restored.note;
    state.restoredTasteTags = res.retracted.taste_tags;
    els.noteInput.value = res.retracted.taste_note ?? "";
    showNote(Boolean(els.noteInput.value));
    state.progress = res.progress;
    renderProgress();
    acknowledge("Vote retracted — the log keeps both records");
    announce(`Vote undone. Back to ${res.restored.left.title} or ${res.restored.right.title}.`);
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
    showPair(res.pair, "arrive");
    acknowledge("Skipped, nothing recorded");
    announce(`Skipped. New pair: ${res.pair.left.title} or ${res.pair.right.title}.`);
  } catch {
    if (!isCurrentView(gen, "judge", listId, lensId) || state.requestSeq !== reqSeq) return;
    showError("Couldn't load another pair. Try again.");
    state.locked = false;
  } finally {
    if (state.inFlightToken === reqSeq) { state.inFlight = false; state.inFlightToken = null; }
  }
}

function act(action) {
  if (Object.hasOwn(CHOICES, action)) {
    if (state.locked || state.inFlight || !state.pair) return;
    stageChoice(action);
    return choose(CHOICES[action]);
  }
  if (action === "undo") return undo();
  if (action === "skip") return skip();
  if (action === "note" && state.pair && !els.legend.hidden) return showNote(true, true);
  if (action === "desktop") return setViewport("hero");
  if (action === "mobile") return setViewport("mobile");
  if (action === "zoom") return openComparison();
  if (action === "play" && !els.play.hidden) return toggleSyncedVideos(els.stage);
  if (action === "submit") return choose(CHOICES[state.choice]);
  if (action === "inspect") return toggleDrawers();
}

const KEYMAP = {
  ArrowLeft: "edge-left", a: "edge-left", A: "clear-left", 1: "clear-left", 2: "edge-left",
  ArrowRight: "edge-right", b: "edge-right", B: "clear-right", 4: "edge-right", 5: "clear-right",
  w: "both-weak", W: "both-weak", ArrowDown: "both-weak", 3: "both-weak",
  t: "tie", T: "tie", "=": "tie",
  u: "undo", U: "undo", z: "zoom", Z: "zoom",
  d: "desktop", D: "desktop", m: "mobile", M: "mobile",
  n: "note", N: "note",
  " ": "play", p: "play", P: "play", s: "skip", S: "skip",
  i: "inspect", I: "inspect",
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
  if (lightbox?.dialog.open) {
    if (e.key.toLowerCase() === "z") {
      e.preventDefault();
      lightbox.dialog.close();
    } else if (lightbox.tabs.hidden && !els.viewport.hidden && /^[dm]$/i.test(e.key)) {
      e.preventDefault();
      setViewport(e.key.toLowerCase() === "m" ? "mobile" : "hero");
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
  const action = e.key === "Enter" && state.choice ? "submit"
    : e.shiftKey && e.key === "ArrowLeft" ? "clear-left"
    : e.shiftKey && e.key === "ArrowRight" ? "clear-right" : KEYMAP[e.key];
  if (!action || (e.key === " " && (!state.pair || els.play.hidden))) return;
  // Claimed in the capture phase: a focused <video> (seek/play) or button never sees a judging key.
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat) return; // holding a key casts one vote, not a burst ([JUDGE-3])
  if (/^[1-5]$/.test(e.key)) {
    if (!state.locked && !state.inFlight && state.pair) {
      stageChoice(action);
      announce(`${CHOICES[action].label} selected. Enter to submit.`);
    }
    return;
  }
  act(action);
}

function onKeyUp(e) {
  if (e.key !== " " || state.view !== "judge" || !state.pair || !els || els.play.hidden || lightbox?.dialog.open) return;
  if (e.target instanceof HTMLMediaElement || e.target instanceof HTMLButtonElement) {
    e.preventDefault();
  }
}

// ---- Rank ----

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
        duel.status === "settled" ? h("a", { class: "pill", href: `/app/duels/${enc(id)}`, "data-link": true }, "View reveal") : null)),
      h("div", { class: "board-wrap" }, h("table", { class: "board" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Rank"), h("th", { scope: "col" }, "Entry"))),
        h("tbody", {}, ...arms.map((arm, index) => h("tr", {},
          h("td", {}, weak || !duel.my_vote ? "—" : tied ? "1" : String(index + 1)),
          h("td", {}, arm.payload.title)))))));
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
  window.addEventListener("keyup", onKeyUp, { capture: true });
  document.addEventListener("click", (e) => {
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
  // Refresh theme-specific charts and desktop screenshots.
  const refreshTheme = () => {
    if (state.view === "analyze") route();
    if (state.view === "judge" && state.duelId && state.pair) {
      setViewport(state.viewport);
      if (lightbox?.dialog.open) openComparison();
    }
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
