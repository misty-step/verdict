// Analyze: the twin-duel science dashboard. A bespoke SVG Sankey (no chart library) shows how votes flow from the
// judging lane through the changed factor (prompt / model / skill / effort) and each factor value into wins, ties and
// losses, annotated with Elo shifts and exact McNemar significance. The tables below are the accessible table view.
import { laneName, node, scienceTables } from "./landing-components.js";

const SVG = "http://www.w3.org/2000/svg";
const FACTORS = ["prompt", "model", "skill", "effort"];
const OUTCOMES = [
  { id: "win", label: "Wins", key: "wins" },
  { id: "tie", label: "Ties", key: "ties" },
  { id: "loss", label: "Losses", key: "losses" },
];
const BASE = 1500;

function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c !== null && c !== undefined) el.append(c);
  return el;
}

const pText = (p) => (p > 0 && p < 0.001 ? p.toExponential(1) : p.toFixed(3));
const signed = (n) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(0)}`;

/** Nodes and links for the four-column flow. Units are factor-value outcomes: each vote counts once for each arm. */
export function buildFlow({ elo, paired }, duels = []) {
  const nodes = new Map();
  const links = [];
  const add = (id, col, props) => {
    if (!nodes.has(id)) nodes.set(id, { id, col, value: 0, ...props });
    return nodes.get(id);
  };
  const lanes = ["human", "frontier_agent"];
  for (const lane of lanes) add(`lane:${lane}`, 0, { label: laneName(lane), kind: "lane", lane });
  const factorNames = [...new Set([...FACTORS, ...elo.map((g) => g.varied_factor), ...duels.map((d) => d.varied_factor)])];
  for (const f of factorNames) {
    const sig = paired.filter((p) => p.varied_factor === f);
    const best = sig.slice().sort((a, b) => a.mcnemar_p - b.mcnemar_p)[0] ?? null;
    add(`factor:${f}`, 1, {
      label: f, kind: "factor", factor: f, paired: sig, best,
      duels: duels.filter((d) => d.varied_factor === f).length,
    });
  }
  for (const o of OUTCOMES) add(`out:${o.id}`, 3, { label: o.label, kind: "outcome", outcome: o.id });

  for (const group of elo) {
    const laneId = `lane:${group.lane}`;
    const factorId = `factor:${group.varied_factor}`;
    let groupTotal = 0;
    for (const r of group.rows) {
      const vId = `value:${group.varied_factor}:${r.value}`;
      const v = add(vId, 2, { label: r.value, kind: "value", factor: group.varied_factor, rows: [] });
      v.rows.push({ ...r, lane: group.lane });
      groupTotal += r.matches;
      links.push({ source: factorId, target: vId, value: r.matches, tone: "flow" });
      for (const o of OUTCOMES) {
        if (r[o.key] > 0) links.push({ source: vId, target: `out:${o.id}`, value: r[o.key], tone: o.id, row: r });
      }
    }
    if (groupTotal) links.push({ source: laneId, target: factorId, value: groupTotal, tone: "flow" });
  }
  // Merge duplicate links (the same value judged in both lanes).
  const merged = new Map();
  for (const l of links) {
    const key = `${l.source}>${l.target}`;
    if (merged.has(key)) merged.get(key).value += l.value;
    else merged.set(key, { ...l });
  }
  const flow = [...merged.values()];
  for (const n of nodes.values()) {
    const into = flow.filter((l) => l.target === n.id).reduce((a, l) => a + l.value, 0);
    const out = flow.filter((l) => l.source === n.id).reduce((a, l) => a + l.value, 0);
    n.value = Math.max(into, out);
  }
  for (const n of nodes.values()) {
    if (n.kind !== "value") continue;
    const games = n.rows.reduce((a, r) => a + r.matches, 0) || 1;
    n.rating = n.rows.reduce((a, r) => a + r.rating * r.matches, 0) / games;
    n.delta = n.rating - BASE;
    n.se = Math.max(...n.rows.map((r) => r.se));
  }
  return { nodes: [...nodes.values()], links: flow };
}

/** Lay the flow out in a fixed viewBox: proportional node heights, ghost nodes for factors with no settled duels yet. */
export const COLS = [0, 380, 780, 1188];

function layout(flow, { width = 1200, height = 400 } = {}) {
  const padTop = 34;
  const padBottom = 8;
  const nodeW = 12;
  const gap = 34;
  const ghostH = 6;
  const cols = [0, 1, 2, 3].map((c) => flow.nodes.filter((n) => n.col === c));
  // Values sit next to their factor (in factor order), strongest Elo shift first, so bands rarely cross.
  const factorOrder = cols[1].map((n) => n.factor);
  cols[2].sort((a, b) => factorOrder.indexOf(a.factor) - factorOrder.indexOf(b.factor) || b.delta - a.delta);
  const xs = COLS;
  const usable = height - padTop - padBottom;
  const scale = Math.min(...cols.map((col) => {
    const live = col.filter((n) => n.value > 0);
    const total = live.reduce((a, n) => a + n.value, 0);
    const fixed = (col.length - 1) * gap + (col.length - live.length) * ghostH;
    return total ? (usable - fixed) / total : Infinity;
  }));
  const k = Number.isFinite(scale) ? scale : 1;
  for (const [c, col] of cols.entries()) {
    const heights = col.map((n) => (n.value > 0 ? n.value * k : ghostH));
    const total = heights.reduce((a, b) => a + b, 0) + (col.length - 1) * gap;
    let y = padTop + (usable - total) / 2;
    col.forEach((n, i) => {
      n.x = xs[c];
      n.y = y;
      n.h = heights[i];
      n.w = nodeW;
      n.ghost = n.value === 0;
      n.outY = y;
      n.inY = y;
      y += heights[i] + gap;
    });
  }
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  // Order each node's links by the far end's position so bands do not cross needlessly.
  const sorted = flow.links.slice().sort((a, b) => byId.get(a.target).y - byId.get(b.target).y || byId.get(a.source).y - byId.get(b.source).y);
  for (const l of sorted) {
    const s = byId.get(l.source);
    const t = byId.get(l.target);
    l.thick = l.value * k;
    l.sy = s.outY;
    s.outY += l.thick;
    l.ty = t.inY;
    t.inY += l.thick;
    l.sx = s.x + s.w;
    l.tx = t.x;
  }
  return { width, height, byId, k };
}

function bandPath(l) {
  const mx = (l.sx + l.tx) / 2;
  const s0 = l.sy;
  const s1 = l.sy + l.thick;
  const t0 = l.ty;
  const t1 = l.ty + l.thick;
  return `M${l.sx},${s0} C${mx},${s0} ${mx},${t0} ${l.tx},${t0} L${l.tx},${t1} C${mx},${t1} ${mx},${s1} ${l.sx},${s1} Z`;
}

function describe(n) {
  if (n.kind === "lane") return n.value ? `${n.label} judges: ${n.value} arm outcomes from settled duels.` : `${n.label} judges: no settled duels yet.`;
  if (n.kind === "factor") {
    if (!n.value) return `${n.label}: no settled duels yet${n.duels ? ` (${n.duels} in progress)` : ""}.`;
    const p = n.best;
    return `${n.label}: ${n.value} arm outcomes.${p ? ` Exact McNemar p = ${pText(p.mcnemar_p)} over ${p.n} paired ${p.n === 1 ? "duel" : "duels"} (${p.power_badge}).` : ""}`;
  }
  if (n.kind === "value") {
    const r = n.rows.reduce((a, x) => ({ w: a.w + x.wins, l: a.l + x.losses, t: a.t + x.ties }), { w: 0, l: 0, t: 0 });
    return `${n.label} (${n.factor}): Elo ${n.rating.toFixed(0)}, ${signed(n.delta)} from the 1500 start, ±${n.se.toFixed(0)} SE. ${r.w} wins, ${r.t} ties, ${r.l} losses.`;
  }
  return `${n.label}: ${n.value} arm outcomes.`;
}

export function sankey(data, duels = []) {
  const flow = buildFlow(data, duels);
  const { width, height, byId } = layout(flow);
  const figure = node("figure", { class: "sankey" });
  const tip = node("div", { class: "sankey-tip", role: "status", "aria-live": "polite", hidden: "" });
  const root = svg("svg", {
    viewBox: `0 0 ${width} ${height}`, class: "sankey-svg", role: "img",
    "aria-label": "Flow of settled twin-duel votes from judging lane, to changed factor, to factor value, to win, tie or loss.",
  });
  const colHeads = ["Judge", "Changed factor", "Value · Elo shift", "Outcome"];
  const heads = svg("g", { class: "sankey-heads" }, COLS.map((x, i) =>
    svg("text", { x: i === 3 ? x + 12 : x, y: 12, "text-anchor": i === 3 ? "end" : "start" }, colHeads[i])));

  const linkEls = flow.links.map((l) => {
    const el = svg("path", { d: bandPath(l), class: `sankey-link tone-${l.tone}`, "data-source": l.source, "data-target": l.target });
    el.addEventListener("pointerenter", (e) => focusOn({ link: l }, e));
    el.addEventListener("pointermove", (e) => moveTip(e));
    el.addEventListener("pointerleave", clear);
    return el;
  });

  const nodeEls = flow.nodes.map((n) => {
    const rect = svg("rect", { x: n.x, y: n.y, width: n.w, height: Math.max(n.h, 2), rx: 2, class: `sankey-node kind-${n.kind}${n.ghost ? " is-ghost" : ""}${n.outcome ? ` tone-${n.outcome}` : ""}` });
    const right = n.col < 3;
    const lx = right ? n.x + n.w + 8 : n.x - 8;
    const anchor = right ? "start" : "end";
    const cy = n.y + Math.max(n.h, 2) / 2;
    let sub = null;
    if (n.kind === "lane") sub = n.value ? `${n.value} outcomes` : "none settled";
    if (n.kind === "factor") sub = !n.value ? (n.duels ? `${n.duels} in progress` : "no duels yet") : n.best ? `p = ${pText(n.best.mcnemar_p)} · ${n.best.low_power ? "directional" : "powered"}` : "";
    if (n.kind === "value") sub = `Elo ${n.rating.toFixed(0)} (${signed(n.delta)})`;
    if (n.kind === "outcome") sub = String(n.value);
    const label = svg("text", { x: lx, y: sub ? cy - 2 : cy + 4, "text-anchor": anchor, class: "sankey-label" }, n.label);
    const subEl = sub ? svg("text", { x: lx, y: cy + 13, "text-anchor": anchor, class: `sankey-sub${n.kind === "value" ? (n.delta >= 0 ? " is-up" : " is-down") : ""}` }, sub) : null;
    const g = svg("g", {
      class: "sankey-node-group", tabindex: "0", role: "button", "data-node": n.id, "aria-label": describe(n),
    }, rect, label, subEl);
    g.addEventListener("pointerenter", (e) => focusOn({ node: n }, e));
    g.addEventListener("pointermove", (e) => moveTip(e));
    g.addEventListener("pointerleave", clear);
    g.addEventListener("focus", () => focusOn({ node: n }));
    g.addEventListener("blur", clear);
    return g;
  });

  root.append(heads, svg("g", { class: "sankey-links" }, linkEls), svg("g", { class: "sankey-nodes" }, nodeEls));

  /** Everything up- and downstream of a node, or of one link. */
  function trace({ node: n, link }) {
    const hotLinks = new Set();
    const hotNodes = new Set();
    const walk = (id, dir) => {
      hotNodes.add(id);
      for (const l of flow.links) {
        if (dir >= 0 && l.source === id && !hotLinks.has(l)) { hotLinks.add(l); walk(l.target, 1); }
        if (dir <= 0 && l.target === id && !hotLinks.has(l)) { hotLinks.add(l); walk(l.source, -1); }
      }
    };
    if (n) walk(n.id, 0);
    if (link) {
      hotLinks.add(link);
      walk(link.source, -1);
      hotNodes.add(link.target);
    }
    return { hotLinks, hotNodes };
  }

  function focusOn(target, event) {
    const { hotLinks, hotNodes } = trace(target);
    root.classList.add("is-tracing");
    flow.links.forEach((l, i) => linkEls[i].classList.toggle("is-hot", hotLinks.has(l)));
    flow.nodes.forEach((n, i) => nodeEls[i].classList.toggle("is-hot", hotNodes.has(n.id)));
    if (target.node) tip.textContent = describe(target.node);
    else {
      const l = target.link;
      const s = byId.get(l.source);
      const t = byId.get(l.target);
      tip.textContent = `${s.label} → ${t.label}: ${l.value} ${l.value === 1 ? "outcome" : "outcomes"}.`;
    }
    tip.hidden = false;
    if (event) moveTip(event);
    else {
      const n = target.node;
      placeTip((n.x + n.w) / width, (n.y + n.h / 2) / height);
    }
  }

  function moveTip(event) {
    const box = root.getBoundingClientRect();
    placeTip((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
  }

  function placeTip(fx, fy) {
    // CSSOM custom properties are allowed under the strict style CSP.
    tip.style.setProperty("--tip-x", `${Math.max(0, Math.min(1, fx)) * 100}%`);
    tip.style.setProperty("--tip-y", `${Math.max(0, Math.min(1, fy)) * 100}%`);
    tip.classList.toggle("flip", fx > 0.62);
  }

  function clear() {
    root.classList.remove("is-tracing");
    for (const el of [...linkEls, ...nodeEls]) el.classList.remove("is-hot");
    tip.hidden = true;
  }

  const legend = node("ul", { class: "sankey-legend", "aria-label": "Outcome colours" },
    OUTCOMES.map((o) => node("li", {}, node("span", { class: `sankey-key tone-${o.id}`, "aria-hidden": "true" }), o.label)),
    node("li", { class: "sankey-legend-note" }, "Band width: arm outcomes. Each vote counts once for each arm."));
  figure.append(node("div", { class: "sankey-canvas" }, root, tip), legend);
  return { figure, flow };
}

function stat(label, value, note) {
  return node("div", { class: "an-stat" },
    node("dt", {}, label),
    node("dd", {}, node("span", { class: "an-stat-value" }, value), note ? node("span", { class: "an-stat-note" }, note) : null));
}

export async function showAnalyze(panel, api) {
  const head = node("header", { class: "vx-workspace-head an-head" },
    node("p", { class: "page-kicker" }, "Analyze · Twin duels"),
    node("h1", {}, "Where the wins come from"),
    node("p", {}, "Each twin duel changes exactly one factor. Follow the votes from judge to factor to value to outcome. Hover or focus any node to trace its path."));
  panel.replaceChildren(head, node("p", { role: "status" }, "Loading results…"));
  let data;
  let duels = [];
  try {
    [data, duels] = await Promise.all([api("/api/science"), api("/api/duels").then((r) => r.duels).catch(() => [])]);
  } catch (error) {
    panel.replaceChildren(head, node("p", { role: "alert" }, error.message));
    return;
  }
  if (!panel.isConnected) return;
  const { figure, flow } = sankey(data, duels);
  const settled = duels.filter((d) => d.status === "settled").length;
  const values = flow.nodes.filter((n) => n.kind === "value");
  const leader = values.slice().sort((a, b) => b.delta - a.delta)[0];
  const best = data.paired.slice().sort((a, b) => a.mcnemar_p - b.mcnemar_p)[0];
  const tested = new Set(data.paired.map((p) => p.varied_factor)).size;
  const stats = node("dl", { class: "an-stats" },
    stat("Settled duels", String(settled), `${duels.length - settled} still open or closed`),
    stat("Factors tested", `${tested} of ${FACTORS.length}`, FACTORS.join(" · ")),
    stat("Largest Elo shift", leader ? signed(leader.delta) : "—", leader ? `${leader.label} · ${leader.factor}` : "Settle a duel to see shifts"),
    stat("Strongest evidence", best ? `p = ${pText(best.mcnemar_p)}` : "—", best ? `${best.varied_factor} · ${best.power_badge}` : "Exact McNemar, paired"));
  panel.replaceChildren(head, stats,
    node("section", { class: "an-panel", "aria-labelledby": "flow-title" },
      node("div", { class: "an-panel-head" },
        node("h2", { id: "flow-title" }, "Factor flow"),
        node("p", {}, "Judge → changed factor → value → outcome")),
      figure),
    node("section", { class: "an-panel an-tables", "aria-labelledby": "tables-title" },
      node("div", { class: "an-panel-head" },
        node("h2", { id: "tables-title" }, "The numbers"),
        node("p", {}, "The same results as a table")),
      scienceTables(data)),
    node("p", { class: "vx-workspace-note" }, "Ties include split decisions. The power badge uses the number of paired duels; fewer than 15 is directional. SE is the Elo standard error."));
}
