export const laneName = (lane) => lane === "human" ? "Human" : "Frontier agent";
export const choiceLabel = (slot) => ({ A: "Choose Left", B: "Choose Right", tie: "Tie" })[slot];

export function node(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== null && value !== undefined) element.setAttribute(name, value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined) element.append(child);
  return element;
}

export function armCards(arms, renderContent = (payload) => [node("h3", {}, payload.title), node("p", { class: "vx-arm-body" }, payload.body)]) {
  return node("div", { class: "vx-arms" }, arms.map(({ slot, label, payload, manifest, role }) =>
    node("article", { class: "vx-arm", "data-slot": slot },
      node("p", { class: "vx-arm-label" }, label, role ? ` · ${role}` : ""),
      renderContent(payload, label),
      manifest ? node("details", { class: "vx-provenance" },
        node("summary", {}, "Builder provenance"),
        node("dl", {}, [
          ["Family", manifest.builder_family],
          ["Model", manifest.builder_model],
          ["Builder", manifest.builder_id],
          ...Object.entries(manifest.factors).filter(([key, value]) => key !== "model" || value !== manifest.builder_model),
        ].filter(([, value]) => value).map(([field, value]) =>
          node("div", {}, node("dt", {}, field), node("dd", {}, value))))) : null)));
}

function table(title, columns, rows, empty) {
  const caption = node("caption", {}, title);
  const head = node("thead", {}, node("tr", {}, columns.map((name) => node("th", { scope: "col" }, name))));
  const body = node("tbody", {}, rows.length ? rows : node("tr", {}, node("td", { colspan: columns.length }, empty)));
  return node("div", { class: "vx-table-panel" }, node("table", {}, caption, head, body));
}

const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const pValue = (p) => p > 0 && p < 0.001 ? p.toExponential(2) : p.toFixed(3);
const numberCell = (value) => node("td", { class: "vx-number" }, String(value));

export function scienceTables({ elo, paired }) {
  const eloRows = elo.flatMap(({ lane, varied_factor, rows }) => rows.map((r) =>
    node("tr", {},
      node("th", { scope: "row" }, r.value, node("small", {}, `${laneName(lane)} · ${varied_factor}`)),
      numberCell(r.rating.toFixed(1)), numberCell(`±${r.se.toFixed(0)}`),
      numberCell(`${r.wins}–${r.losses}–${r.ties}`), numberCell(r.matches))));
  const pairedRows = paired.map((r) => node("tr", {},
    node("th", { scope: "row" }, r.varied_factor,
      node("small", {}, `${laneName(r.lane)} · ${r.control} → ${r.treatment}`),
      node("span", { class: "vx-badge", "data-powered": String(!r.low_power) }, r.power_badge)),
    numberCell(r.n),
    node("td", { class: "vx-number" }, percent.format(r.treatment_win_rate), node("small", {}, `${r.treatment_wins}W · ${r.control_wins}L · ${r.ties}T`)),
    numberCell(pValue(r.mcnemar_p))));
  return node("div", { class: "vx-science-grid" },
    table("Paired McNemar", ["Factor", "Pairs", "Treatment win", "Exact p"], pairedRows, "Settle a duel to see paired results."),
    table("Elo leaderboard", ["Factor value", "Elo", "SE", "W–L–T", "Votes"], eloRows, "Settle a duel to rank factor values."));
}
