import { h, lineageOrigin, lineageTags, plural } from "./app-kit.js";
import { scienceTables } from "./landing-components.js";

// Analyze: where do the votes flow? Pure-SVG Sankey diagrams (no chart library, no CDN), with hover tooltips,
// click-to-focus, filters in one row above the chart and a table view for every figure.
//
// Colour does one job here: the verdict. Left and Right are the two poles (cobalt, crimson) and Tie is the neutral
// midpoint (grey), the same encoding through every column so a vote keeps its colour from judge to winner.
// Every node is direct-labelled and there is a legend, so identity never rests on colour alone.

const SVGNS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, ...children) => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c !== null && c !== undefined) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
};

const OUTCOMES = {
  left: { label: "Left", cls: "o-left" },
  right: { label: "Right", cls: "o-right" },
  tie: { label: "Tie", cls: "o-tie" },
  both_weak: { label: "Both weak", cls: "o-tie" },
  control: { label: "Control", cls: "o-left" },
  treatment: { label: "Treatment", cls: "o-right" },
};

const clip = (text, n) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);

/**
 * Lay out and draw a Sankey. columns: [[nodeId...], ...] in display order; nodes: Map id → { label, title };
 * links: [{ source, target, value, cat }] where cat keys OUTCOMES. Returns the <svg>.
 */
function sankey({ columns, nodes, links, width, height, tooltip, onNode, focus, labelChars }) {
  const nodeW = 12;
  const pad = 14;
  const top = 8;
  const value = new Map();
  for (const id of nodes.keys()) value.set(id, 0);
  const inSum = new Map(); const outSum = new Map();
  for (const l of links) {
    outSum.set(l.source, (outSum.get(l.source) ?? 0) + l.value);
    inSum.set(l.target, (inSum.get(l.target) ?? 0) + l.value);
  }
  for (const id of nodes.keys()) value.set(id, Math.max(inSum.get(id) ?? 0, outSum.get(id) ?? 0));
  const usable = height - top * 2;
  const ky = Math.min(...columns.map((col) => (usable - pad * Math.max(0, col.length - 1)) / Math.max(1, col.reduce((n, id) => n + value.get(id), 0))));
  const colX = columns.map((_, i) => (columns.length === 1 ? 0 : (i * (width - nodeW)) / (columns.length - 1)));
  const pos = new Map();
  columns.forEach((col, i) => {
    const total = col.reduce((n, id) => n + value.get(id) * ky, 0) + pad * Math.max(0, col.length - 1);
    let y = top + (usable - total) / 2;
    for (const id of col) {
      const hgt = Math.max(2, value.get(id) * ky);
      pos.set(id, { x: colX[i], y, h: hgt, col: i, outY: y, inY: y });
      y += hgt + pad;
    }
  });
  const catOrder = ["left", "control", "tie", "both_weak", "right", "treatment"];
  const sorted = [...links].sort((a, b) => pos.get(a.source).y - pos.get(b.source).y || pos.get(a.target).y - pos.get(b.target).y
    || catOrder.indexOf(a.cat) - catOrder.indexOf(b.cat));

  const svg = s("svg", { class: "sankey", viewBox: `0 0 ${width} ${height}`, width, height, role: "img" });
  const linkLayer = s("g", { class: "sankey-links" });
  const nodeLayer = s("g", { class: "sankey-nodes" });
  const linkEls = [];
  // Targets fill in source order so bands never cross inside a node.
  const byTarget = [...sorted].sort((a, b) => pos.get(a.target).y - pos.get(b.target).y || pos.get(a.source).y - pos.get(b.source).y
    || catOrder.indexOf(a.cat) - catOrder.indexOf(b.cat));
  const ty = new Map();
  for (const l of byTarget) { const t = pos.get(l.target); ty.set(l, t.inY); t.inY += l.value * ky; }
  for (const l of sorted) {
    const a = pos.get(l.source); const b = pos.get(l.target);
    const w = l.value * ky;
    const x0 = a.x + nodeW; const x1 = b.x; const y0 = a.outY; const y1 = ty.get(l);
    a.outY += w;
    const xm = (x0 + x1) / 2;
    const d = `M${x0},${y0}C${xm},${y0} ${xm},${y1} ${x1},${y1}L${x1},${y1 + w}C${xm},${y1 + w} ${xm},${y0 + w} ${x0},${y0 + w}Z`;
    const dim = focus && l.source !== focus && l.target !== focus && !l.path?.includes(focus);
    const path = s("path", { d, class: `sankey-link ${OUTCOMES[l.cat].cls}${dim ? " is-dim" : ""}`, tabindex: "-1" });
    const text = `${nodes.get(l.source).title} → ${nodes.get(l.target).title}: ${plural(l.value, "vote")} (${OUTCOMES[l.cat].label})`;
    path.append(s("title", {}, text));
    path.addEventListener("pointerenter", (e) => { svg.classList.add("is-hovering"); path.classList.add("is-hot"); tooltip.show(e, text); });
    path.addEventListener("pointermove", (e) => tooltip.move(e));
    path.addEventListener("pointerleave", () => { svg.classList.remove("is-hovering"); path.classList.remove("is-hot"); tooltip.hide(); });
    linkEls.push({ l, path });
    linkLayer.append(path);
  }
  for (const [id, p] of pos) {
    const node = nodes.get(id);
    const last = p.col === columns.length - 1;
    const label = clip(node.label, labelChars);
    const g = s("g", { class: `sankey-node${node.cls ? ` ${node.cls}` : ""}${focus === id ? " is-focus" : ""}`, tabindex: "0", role: "button",
      "aria-label": `${node.title}: ${plural(value.get(id), "vote")}. ${onNode ? "Press to focus." : ""}` });
    g.append(s("rect", { x: p.x, y: p.y, width: nodeW, height: p.h, rx: 3 }));
    const ly = p.y + p.h / 2;
    g.append(s("text", { x: last ? p.x - 8 : p.x + nodeW + 8, y: ly, "text-anchor": last ? "end" : "start", "dominant-baseline": "middle", class: "sankey-label" },
      label, s("tspan", { class: "sankey-value", dx: 6 }, String(value.get(id)))));
    g.append(s("title", {}, `${node.title}: ${plural(value.get(id), "vote")}`));
    const hot = (on) => {
      svg.classList.toggle("is-hovering", on);
      for (const { l, path } of linkEls) path.classList.toggle("is-hot", on && (l.source === id || l.target === id || Boolean(l.path?.includes(id))));
    };
    g.addEventListener("pointerenter", (e) => { hot(true); tooltip.show(e, `${node.title}: ${plural(value.get(id), "vote")}`); });
    g.addEventListener("pointermove", (e) => tooltip.move(e));
    g.addEventListener("pointerleave", () => { hot(false); tooltip.hide(); });
    g.addEventListener("focus", () => hot(true));
    g.addEventListener("blur", () => hot(false));
    if (onNode) {
      g.addEventListener("click", () => onNode(id));
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onNode(id); } });
    }
    nodeLayer.append(g);
  }
  svg.append(linkLayer, nodeLayer);
  return svg;
}

function makeTooltip(host) {
  const tip = h("div", { class: "chart-tip", role: "presentation", hidden: true });
  host.append(tip);
  const place = (e) => {
    const r = host.getBoundingClientRect();
    const x = Math.min(r.width - 12, Math.max(12, e.clientX - r.left));
    const y = e.clientY - r.top;
    tip.classList.toggle("flip", x > r.width * 0.6);
    tip.style.setProperty("--x", `${x}px`);
    tip.style.setProperty("--y", `${y}px`);
  };
  return {
    el: tip,
    show(e, text) { tip.textContent = text; tip.hidden = false; place(e); },
    move: place,
    hide() { tip.hidden = true; },
  };
}

function segmented(label, options, value, onChange) {
  const group = h("div", { class: "segmented", role: "group", "aria-label": label });
  for (const [v, text] of options) {
    group.append(h("button", { type: "button", "aria-pressed": String(v === value), onclick: () => onChange(v) }, text));
  }
  return h("div", { class: "filter" }, h("span", { class: "filter-label" }, label), group);
}

function legend(cats) {
  return h("ul", { class: "chart-legend", "aria-label": "Legend" }, ...cats.map((c) => h("li", {}, h("span", { class: `key ${OUTCOMES[c].cls}`, "aria-hidden": "true" }), OUTCOMES[c].label)));
}

/** Exact two-sided binomial p for k of n at p = 0.5: is there a side bias among decisive votes? */
function binomialP(k, n) {
  if (!n) return 1;
  const logC = (n2, r) => { let v = 0; for (let i = 1; i <= r; i++) v += Math.log((n2 - r + i) / i); return v; };
  const pmf = (i) => Math.exp(logC(n, i) - n * Math.LN2);
  const obs = pmf(k);
  let p = 0;
  for (let i = 0; i <= n; i++) { const q = pmf(i); if (q <= obs * (1 + 1e-9)) p += q; }
  return Math.min(1, p);
}

const percent = (x) => `${Math.round(x * 100)}%`;

const VERDICTS = { left: "Left win", right: "Right win", control: "Control win", treatment: "Treatment win",
  tie: "Tie", both_weak: "Both weak" };

const hasBreakdown = ({ by_generation, by_origin }) => by_generation.length > 1 || by_origin.length > 1;

function lineageTable(title, groups, label) {
  return h("table", { class: "data-table lineage-table" },
    h("caption", {}, title),
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Group"), h("th", { scope: "col", class: "num" }, "Entries"),
      h("th", { scope: "col", class: "num" }, "Avg. Elo"), h("th", { scope: "col", class: "num" }, "Win rate"))),
    h("tbody", {}, ...groups.map((group) => h("tr", {},
      h("th", { scope: "row" }, label(group)),
      h("td", { class: "num" }, group.candidates),
      h("td", { class: "num" }, group.average_elo.toFixed(1)),
      h("td", { class: "num" }, group.win_rate === null ? "—" : percent(group.win_rate))))));
}

function lineagePanel(decks) {
  const breakdown = decks.some((deck) => hasBreakdown(deck.generation_breakdown));
  return h("section", { class: "panel lineage-panel", "aria-labelledby": "lineage-title" },
    h("div", { class: "panel-head" }, h("h2", { class: "panel-title", id: "lineage-title" }, breakdown ? "Generation breakdown" : "Candidate lineage")),
    ...decks.map(({ title, rank_href, candidates, generation_breakdown }) => {
      const { by_generation, by_origin } = generation_breakdown;
      return h("section", { class: "lineage-deck" },
        h("h3", {}, h("a", { href: rank_href, "data-link": true }, title)),
        hasBreakdown(generation_breakdown) ? h("div", { class: "lineage-tables" },
          lineageTable("By generation", by_generation, (group) => `Gen ${group.generation}`),
          by_origin.length ? lineageTable("By origin", by_origin, (group) => lineageOrigin[group.origin]) : null) : null,
        h("ul", { class: "lineage-entries" }, ...candidates.map((candidate) =>
          h("li", {}, h("span", {}, candidate.title), lineageTags(candidate)))));
    }));
}

function tastePanel(taste) {
  const tags = taste.taste_tag_summary.filter(({ total }) => total);
  const notes = taste.votes.filter((vote) => vote.taste_note).slice(0, 10);
  return h("section", { class: "panel taste-panel", "aria-labelledby": "taste-title" },
    h("div", { class: "panel-head" }, h("h2", { class: "panel-title", id: "taste-title" }, "Taste tag frequencies"),
      h("a", { class: "pill small", href: "/api/export/taste.json", download: true }, "Export JSON")),
    tags.length ? h("dl", { class: "taste-frequency" }, ...tags.map(({ tag, total, verdicts }) =>
      h("div", {}, h("dt", {}, tag, h("span", { class: "taste-count" }, total)),
        h("dd", {}, Object.entries(verdicts).map(([outcome, count]) => `${VERDICTS[outcome]} ${count}`).join(" · ")))))
      : h("p", { class: "panel-sub" }, "No critique tags yet."),
    h("h3", { class: "taste-notes-title" }, "Recent taste notes"),
    notes.length ? h("ul", { class: "taste-notes" }, ...notes.map((vote) =>
      h("li", {}, h("p", {}, vote.taste_note),
        h("span", {}, [vote.title, VERDICTS[vote.conviction === "both_weak" ? "both_weak" : vote.outcome], ...vote.taste_tags ?? []].join(" · ")))))
      : h("p", { class: "panel-sub" }, "No taste notes yet."));
}

export async function showAnalyze(main, { api, isCurrent }) {
  const filterState = { judge: "all", outcome: "side", focus: null };
  const page = h("section", { class: "page analyze", "aria-labelledby": "analyze-title" },
    h("header", { class: "queue-head" },
      h("div", {},
        h("p", { class: "eyebrow" }, "Analyze"),
        h("h1", { class: "page-title", id: "analyze-title" }, "Where do the votes flow?"),
        h("p", { class: "page-sub" }, "Every live vote, traced from the judge who cast it, through its deck, to the verdict. Hover a band for counts; click a deck to focus it."))),
    h("p", { class: "page-sub", role: "status" }, "Loading flows…"));
  main.replaceChildren(page);

  let flows; let sci;
  try {
    [flows, sci] = await Promise.all([api("/api/flows"), api("/api/science")]);
  } catch (err) {
    if (!isCurrent()) return;
    page.lastChild.replaceWith(h("p", { class: "error-line", role: "alert" }, `Couldn't load the analysis. ${err.message}`));
    return;
  }
  if (!isCurrent()) return;

  const stats = h("div", { class: "stat-row" });
  const filters = h("div", { class: "filter-row" });
  const chartHost = h("div", { class: "chart-host" });
  const table = h("details", { class: "chart-table" });
  const deckPanel = h("section", { class: "panel chart-panel", "aria-labelledby": "flow-title" },
    h("div", { class: "panel-head" },
      h("h2", { class: "panel-title", id: "flow-title" }, "Vote flow · judge → deck → verdict"),
      legend(["left", "tie", "both_weak", "right"])),
    filters, chartHost, table);

  const duelHost = h("div", { class: "chart-host" });
  const duelTable = h("details", { class: "chart-table" });
  const duelPanel = h("section", { class: "panel chart-panel", "aria-labelledby": "duel-flow-title" },
    h("div", { class: "panel-head" },
      h("h2", { class: "panel-title", id: "duel-flow-title" }, "Blind duels · lane → varied factor → result"),
      legend(["control", "tie", "both_weak", "treatment"])),
    h("p", { class: "panel-sub" }, "Settled duels only: open duels stay blind. Control and Treatment are revealed at settlement."),
    duelHost, duelTable);

  const lineage = flows.lineage?.length ? [lineagePanel(flows.lineage)] : [];
  page.lastChild.replaceWith(...lineage, tastePanel(flows.taste), stats, deckPanel, duelPanel,
    h("section", { class: "panel", "aria-label": "Paired statistics" },
      h("div", { class: "panel-head" }, h("h2", { class: "panel-title" }, "Paired statistics")),
      scienceTables(sci),
      h("p", { class: "panel-sub" }, "Exact McNemar per varied factor, using one paired outcome per settled duel. Ties include split decisions.")));

  const tipDeck = makeTooltip(chartHost);
  const tipDuel = makeTooltip(duelHost);
  let lastWidth = 0;

  function drawDecks() {
    const votes = flows.votes.filter((v) => filterState.judge === "all" || v.judge === filterState.judge);
    const decisive = votes.filter((v) => v.outcome !== "tie");
    const lefts = decisive.filter((v) => v.outcome === "left").length;
    const p = binomialP(lefts, decisive.length);
    stats.replaceChildren(
      h("div", { class: "stat" }, h("span", { class: "stat-value" }, String(votes.length)), h("span", { class: "stat-label" }, "live votes")),
      h("div", { class: "stat" }, h("span", { class: "stat-value" }, String(new Set(votes.map((v) => v.deck)).size)), h("span", { class: "stat-label" }, "decks with votes")),
      h("div", { class: "stat" }, h("span", { class: "stat-value" }, decisive.length ? percent(lefts / decisive.length) : "—"),
        h("span", { class: "stat-label" }, decisive.length ? `chose Left · side bias p ${p < 0.01 ? "< 0.01" : `= ${p.toFixed(2)}`}` : "chose Left")),
      h("div", { class: "stat" }, h("span", { class: "stat-value" }, votes.length ? percent(votes.filter((v) => v.outcome === "tie" && v.conviction !== "both_weak").length / votes.length) : "—"), h("span", { class: "stat-label" }, "ties")),
      h("div", { class: "stat" }, h("span", { class: "stat-value" }, votes.length ? percent(votes.filter((v) => v.note).length / votes.length) : "—"), h("span", { class: "stat-label" }, "carry a gut note")));

    filters.replaceChildren(
      segmented("Judge", [["all", "All"], ["human", "Human"], ["frontier", "Frontier"]], filterState.judge, (v) => { filterState.judge = v; drawDecks(); }),
      segmented("Verdict as", [["side", "Side"], ["winner", "Winning entry"]], filterState.outcome, (v) => { filterState.outcome = v; drawDecks(); }),
      ...(filterState.focus ? [h("button", { class: "pill quiet small", type: "button", onclick: () => { filterState.focus = null; drawDecks(); } }, "Clear focus")] : []));

    if (!votes.length) {
      chartHost.replaceChildren(h("p", { class: "empty-chart" }, "No votes yet. Judge a deck and the flow appears here."), tipDeck.el);
      table.replaceChildren();
      return;
    }
    const nodes = new Map();
    const agg = new Map();
    const add = (source, target, cat, n = 1, path) => {
      const key = `${source}\u0000${target}\u0000${cat}`;
      const cur = agg.get(key) ?? { source, target, cat, value: 0, path };
      cur.value += n;
      agg.set(key, cur);
    };
    const judgeIds = []; const deckIds = []; const outIds = [];
    const push = (arr, id) => { if (!arr.includes(id)) arr.push(id); };
    // Winners outside the top 8 fold into "Other" so the last column stays legible.
    const winnerCounts = new Map();
    for (const v of votes) if (v.winner) winnerCounts.set(v.winner, (winnerCounts.get(v.winner) ?? 0) + 1);
    const topWinners = new Set([...winnerCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w]) => w));
    for (const v of votes) {
      const outcome = v.conviction === "both_weak" ? "both_weak" : v.outcome;
      const j = `j:${v.judge}`; const d = `d:${v.deck}`;
      nodes.set(j, { label: v.judge === "human" ? "Human" : "Frontier", title: `${v.judge === "human" ? "Human" : "Frontier"} judges` });
      nodes.set(d, { label: v.deckTitle, title: v.deckTitle });
      let o;
      if (filterState.outcome === "side" || v.outcome === "tie") {
        o = `o:${outcome}`;
        nodes.set(o, { label: OUTCOMES[outcome].label, title: OUTCOMES[outcome].label, cls: OUTCOMES[outcome].cls });
      } else {
        const w = topWinners.has(v.winner) ? v.winner : "Other entries";
        o = `w:${w}`;
        nodes.set(o, { label: w, title: `Won: ${w}` });
      }
      push(judgeIds, j); push(deckIds, d); push(outIds, o);
      add(j, d, outcome, 1, [j, d, o]);
      add(d, o, outcome, 1, [j, d, o]);
    }
    const sideOrder = ["o:left", "o:tie", "o:both_weak", "o:right"];
    outIds.sort((a, b) => (sideOrder.includes(a) || sideOrder.includes(b)
      ? (sideOrder.indexOf(a) + 10 * !sideOrder.includes(a)) - (sideOrder.indexOf(b) + 10 * !sideOrder.includes(b))
      : (a === "w:Other entries") - (b === "w:Other entries") || (winnerCounts.get(b.slice(2)) ?? 0) - (winnerCounts.get(a.slice(2)) ?? 0)));
    judgeIds.sort();
    const width = Math.max(680, Math.floor(chartHost.clientWidth || 900));
    lastWidth = width;
    const height = Math.max(260, Math.min(560, 70 + Math.max(deckIds.length, outIds.length) * 40));
    const svg = sankey({
      columns: [judgeIds, deckIds, outIds], nodes, links: [...agg.values()], width, height,
      tooltip: tipDeck, focus: filterState.focus, labelChars: width < 800 ? 24 : 34,
      onNode: (id) => { filterState.focus = filterState.focus === id ? null : id; drawDecks(); },
    });
    svg.setAttribute("aria-label", `Sankey diagram of ${plural(votes.length, "vote")} flowing from ${judgeIds.length} judge type(s) through ${plural(deckIds.length, "deck")} to their verdicts.`);
    chartHost.replaceChildren(svg, tipDeck.el);
    table.replaceChildren(h("summary", {}, "Show as table"),
      h("table", { class: "data-table" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "From"), h("th", { scope: "col" }, "To"), h("th", { scope: "col" }, "Verdict"), h("th", { scope: "col", class: "num" }, "Votes"))),
        h("tbody", {}, ...[...agg.values()].map((l) => h("tr", {}, h("td", {}, nodes.get(l.source).title), h("td", {}, nodes.get(l.target).title), h("td", {}, OUTCOMES[l.cat].label), h("td", { class: "num" }, String(l.value)))))));
  }

  function drawDuels() {
    if (!flows.duels.length) {
      duelHost.replaceChildren(h("p", { class: "empty-chart" }, "No settled duels yet."), tipDuel.el);
      return;
    }
    const nodes = new Map(); const agg = new Map();
    const lanes = []; const factors = []; const results = [];
    for (const v of flows.duels) {
      const outcome = v.conviction === "both_weak" ? "both_weak" : v.outcome;
      const a = `l:${v.judge}`; const f = `f:${v.varied_factor}`; const r = `r:${outcome}`;
      nodes.set(a, { label: v.judge === "human" ? "Human lane" : "Frontier lane", title: v.judge === "human" ? "Human lane" : "Frontier lane" });
      nodes.set(f, { label: `varies ${v.varied_factor}`, title: `Varied factor: ${v.varied_factor}` });
      nodes.set(r, { label: OUTCOMES[outcome].label, title: OUTCOMES[outcome].label, cls: OUTCOMES[outcome].cls });
      for (const [arr, id] of [[lanes, a], [factors, f], [results, r]]) if (!arr.includes(id)) arr.push(id);
      for (const [src, dst] of [[a, f], [f, r]]) {
        const key = `${src}\u0000${dst}\u0000${outcome}`;
        const cur = agg.get(key) ?? { source: src, target: dst, cat: outcome, value: 0, path: [a, f, r] };
        cur.value += 1; agg.set(key, cur);
      }
    }
    results.sort((x, y) => ["r:control", "r:tie", "r:both_weak", "r:treatment"].indexOf(x) - ["r:control", "r:tie", "r:both_weak", "r:treatment"].indexOf(y));
    const width = Math.max(560, Math.floor(duelHost.clientWidth || 900));
    const svg = sankey({ columns: [lanes, factors, results], nodes, links: [...agg.values()], width, height: 220, tooltip: tipDuel, labelChars: 30 });
    svg.setAttribute("aria-label", `Sankey diagram of ${plural(flows.duels.length, "settled duel vote")} by lane, varied factor and result.`);
    duelHost.replaceChildren(svg, tipDuel.el);
    duelTable.replaceChildren(h("summary", {}, "Show as table"),
      h("table", { class: "data-table" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "From"), h("th", { scope: "col" }, "To"), h("th", { scope: "col" }, "Result"), h("th", { scope: "col", class: "num" }, "Votes"))),
        h("tbody", {}, ...[...agg.values()].map((l) => h("tr", {}, h("td", {}, nodes.get(l.source).title), h("td", {}, nodes.get(l.target).title), h("td", {}, OUTCOMES[l.cat].label), h("td", { class: "num" }, String(l.value)))))));
  }

  drawDecks();
  drawDuels();
  const ro = new ResizeObserver(() => {
    if (!page.isConnected) { ro.disconnect(); return; }
    if (Math.abs((chartHost.clientWidth || 0) - lastWidth) > 24) { drawDecks(); drawDuels(); }
  });
  ro.observe(chartHost);
}
