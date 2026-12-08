import {
  candidateVideoSrc, copyRiffButton, enc, expandIcon, h, kindBadge, lineageTags, liveLink, liveUrl, mediaNode, mediaTabs, metadataRows,
  openLive, openVideoLink, playVideo, plural, presentation, reduceMotion, siteHost, specimenRow, swatchEl,
} from "./app-kit.js";

// Rank: the live Elo leaderboard for one Deck, plus a visual dossier inspector for whichever Entry is selected.

const skeleton = (n = 6) => h("div", { class: "skeletons", "aria-busy": "true", "aria-label": "Loading" }, ...Array.from({ length: n }, () => h("div", { class: "skeleton" })));

const promotionLabels = { evolve: "Round Winner · Evolve", ship_ready: "Ship-Ready ✓", hold: "Hold" };

function promotionControl(api, list, row, label) {
  let saved = row.promotion_status;
  const badge = h("span", { class: "promotion-badge", role: "status" });
  const error = h("span", { class: "error-line", role: "alert", hidden: true });
  const update = () => {
    badge.textContent = promotionLabels[saved] ?? (row.rank === 1 && row.games > 0 ? promotionLabels.evolve : "");
    badge.hidden = !badge.textContent;
    badge.dataset.status = saved ?? "";
    picker.value = saved ?? "";
  };
  const picker = h("select", { class: "judge-select", "aria-label": `Promotion status for ${label}`, onchange: async () => {
    picker.disabled = true;
    error.hidden = true;
    try {
      const result = await api(`/api/lists/${enc(list)}/items/${enc(row.id)}/promotion`, {
        method: "POST", body: { status: picker.value || null },
      });
      saved = result.status;
    } catch (err) {
      error.textContent = `Couldn't save promotion. ${err.message}`;
      error.hidden = false;
    } finally {
      update();
      picker.disabled = false;
    }
  } },
    h("option", { value: "" }, "Default"),
    h("option", { value: "evolve" }, "Evolve"),
    h("option", { value: "ship_ready" }, "Ship-Ready ✓"),
    h("option", { value: "hold" }, "Hold"));
  update();
  return h("div", { class: "promotion-control" }, badge, picker, error);
}

export async function showRank(main, { api, deck, session, judge, onJudgeChange, judgeHref, isCurrent, openLightbox }) {
  main.querySelector("video")?.pause();
  const base = `/api/lists/${enc(deck.list)}/lenses/${enc(deck.lens)}`;
  const judgeQ = judge === "me" ? "" : `?judge=${enc(judge)}`;
  const exports = h("div", { class: "deck-actions rank-exports" },
    h("a", { class: "pill quiet", href: `/api/lists/${enc(deck.list)}/votes.jsonl`, download: `${deck.list}.votes.jsonl` }, "votes.jsonl"),
    h("a", { class: "pill quiet", href: `${base}/export/eval-trial.jsonl${judgeQ}`, download: `${deck.list}.${deck.lens}.eval-trial.jsonl` }, "eval-trial/v1"),
    h("a", { class: "pill quiet", href: `${base}/export/elo.json${judgeQ}`, download: `${deck.list}.${deck.lens}.elo.json` }, "elo/v1"));
  const board = h("div", { class: "board-wrap" }, skeleton());
  const inspector = h("aside", { class: "inspector", "aria-label": "Entry dossier", "aria-live": "polite" });
  const meta = h("div", { class: "meta-line" });
  main.replaceChildren(h("section", { class: "page rank", "aria-labelledby": "rank-title" },
    h("header", { class: "queue-head" },
      h("div", {},
        h("p", { class: "eyebrow" }, deck.initiative || deck.collection === deck.title ? `Rank · ${deck.collection}` : `Rank · ${deck.collection} · ${deck.title}`),
        h("h1", { class: "page-title rank-question", id: "rank-title" }, deck.question)),
      h("div", { class: "queue-actions" }, h("a", { class: "pill primary", href: judgeHref, "data-link": true }, "Judge this deck", h("span", { "aria-hidden": "true" }, " →")), exports)),
    h("p", { class: "promotion-callout" }, "Elo ranks round winners for evolution. Nothing ships to production until explicitly marked Ship-Ready."),
    meta,
    h("div", { class: `rank-layout${deck.initiative ? " initiative-rank" : ""}` }, board, deck.initiative ? null : inspector),
    h("p", { class: "board-foot" }, "Clear wins use full Elo weight and edge wins use half. Both Weak lowers both ratings. The bar is a 95% interval. ",
      h("span", { class: "band-label" }, "uncalibrated"), " under 3 votes, ", h("span", { class: "band-label settled" }, "settled"), " within ±100 points.")));

  let data;
  let items = new Map();
  try {
    const [b, detail] = await Promise.all([api(`${base}/rank${judgeQ}`), deck.initiative ? null : api(`/api/lists/${enc(deck.list)}`).catch(() => null)]);
    data = b;
    items = new Map((detail?.items ?? []).map((it) => [it.id, it]));
  } catch (err) {
    if (!isCurrent()) return;
    board.replaceChildren(h("p", { class: "error-line" }, `Couldn't load the leaderboard. ${err.message}`));
    return;
  }
  if (!isCurrent()) return;

  const me = session?.judge;
  const picker = data.judges.length > 1 || judge !== "me" ? h("select", { "aria-label": "Whose votes", class: "judge-select" },
    h("option", { value: "me", selected: judge === "me" }, "Your votes"),
    h("option", { value: "all", selected: judge === "all" }, "Every judge"),
    ...data.judges.filter((j) => j !== me).map((j) => h("option", { value: j, selected: judge === j }, j))) : null;
  picker?.addEventListener("change", () => onJudgeChange(picker.value));
  meta.replaceChildren(...[
    h("span", { class: "progress-pill" }, "Live Elo"),
    h("span", {}, `${plural(data.judgments, "vote")}${data.judge === "all" ? " from every judge" : ""}`),
    data.progress?.text && data.judge !== "all" ? h("span", {}, data.progress.text) : null,
    picker,
  ].filter(Boolean));

  const lo = Math.min(...data.rows.map((r) => r.low), 1400);
  const hi = Math.max(...data.rows.map((r) => r.high), 1600);
  const span = Math.max(1, hi - lo);
  const pct = (x) => `${(((x - lo) / span) * 100).toFixed(2)}%`;
  const thumb = (it) => it?.brandKit?.media.hero ?? it?.preview ?? null;

  const select = (id, focus = false) => {
    for (const tr of board.querySelectorAll("tr[data-item]")) tr.setAttribute("aria-selected", String(tr.dataset.item === id));
    renderInspector(inspector, items.get(id), data.rows.find((r) => r.id === id), openLightbox);
    if (focus) inspector.focus?.();
  };

  const rows = data.rows.map((r) => {
    const it = items.get(r.id);
    const media = r.media ?? {};
    const src = media.desktop ?? media.desktop_dark ?? media.images?.[0] ?? media.mobile ?? thumb(it);
    const provenance = r.provenance;
    // An unrevealed blind entry has no name of its own, so its codename is the headline.
    const named = provenance?.label || (r.title && r.title !== "Visual candidate") || !r.codename;
    const label = provenance?.label || (named ? r.title : r.codename);
    const builder = [provenance?.engine, provenance?.model].filter(Boolean).join(" · ");
    const rawPreview = provenance?.preview_url ?? media.preview_url ?? r.url ?? provenance?.artifact_url;
    const live = liveUrl(r);
    const preview = live ? null : typeof rawPreview === "string" && /^(?:https?:\/\/|\/(?![\/\\]))[^\s\\]+$/i.test(rawPreview) ? rawPreview : null;
    const tr = h("tr", { "data-item": r.id, tabindex: deck.initiative ? null : "0", "aria-selected": deck.initiative ? null : "false" },
      h("td", { class: "col-rank" }, h("span", { class: `rank-num${r.rank <= 3 ? " podium" : ""}` }, deck.initiative ? `#${r.rank}` : String(r.rank))),
      h("td", { class: "col-item" },
        h("div", { class: "item-line" },
          src ? h("img", { class: "item-thumb", src, alt: "", decoding: "async", draggable: "false" }) : h("span", { class: "item-thumb is-text", "aria-hidden": "true" }, r.title.slice(0, 2)),
          h("div", { class: "item-text" },
            h("div", { class: named ? "item-name" : "item-name rank-codename" }, label),
            r.codename ? h("div", { class: "rank-identity" },
              named ? h("span", { class: "rank-codename" }, r.codename) : null, kindBadge(r), live ? openLive(live, r.codename) : null) : null,
            builder || Number.isFinite(provenance?.cost_usd) || data.generation_breakdown ? h("div", { class: "rank-provenance" },
              builder ? h("span", {}, builder) : null,
              Number.isFinite(provenance?.cost_usd) ? h("span", { class: "rank-cost" }, `$${provenance.cost_usd.toFixed(2)}`) : null,
              data.generation_breakdown ? lineageTags(r) : null) : null,
            h("div", { class: "rank-record" },
              deck.initiative && preview ? liveLink(preview, "Open preview") : null,
              h("span", { class: "item-sub" }, `${r.wins}–${r.losses}–${r.ties}`, h("span", { class: "visually-hidden" }, " wins, losses, ties"), ` · ${plural(r.games, "vote")}`)),
            r.riff ? copyRiffButton([{ codename: r.codename, url: r.riff.url }], r.riff.note) : null,
            promotionControl(api, deck.list, r, label),
            r.bothWeak ? h("span", { class: "weak-count" }, `Both weak · ${r.bothWeak}`) : null,
            r.notes.length ? h("ul", { class: "item-notes", "aria-label": "Gut notes" }, ...r.notes.map((n) => h("li", {}, n))) : null))),
      h("td", { class: "col-rating" },
        h("div", { class: "rating-cell" },
          h("span", { class: "num" }, r.rating.toFixed(1)),
          h("div", { class: "band", role: "img", "aria-label": `95% interval ${Math.round(r.low)} to ${Math.round(r.high)}, ${r.band}` },
            h("span", { class: "band-axis" }),
            h("span", { class: `band-range ${presentation({ left: pct(r.low), width: `calc(${pct(r.high)} - ${pct(r.low)})` })}` }),
            h("span", { class: `band-dot ${r.band} ${presentation({ left: pct(r.rating) })}` })),
          h("span", { class: `band-label ${r.band}` }, r.band))));
    if (!deck.initiative) {
      tr.addEventListener("click", () => select(r.id));
      tr.addEventListener("keydown", (e) => { if (e.target === tr && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); select(r.id, true); } });
    }
    return tr;
  });
  board.replaceChildren(h("table", { class: "board" },
    h("caption", { class: "visually-hidden" }, `${deck.collection}: Elo leaderboard`),
    h("thead", {}, h("tr", {},
      h("th", { class: "col-rank", scope: "col" }, "#"),
      h("th", { scope: "col" }, "Entry"),
      h("th", { class: "col-rating", scope: "col" }, "Elo · 95% band"))),
    h("tbody", {}, ...rows)));
  if (!deck.initiative && data.rows[0]) select(data.rows[0].id);
}

function renderInspector(panel, item, row, openLightbox) {
  panel.querySelector("video")?.pause();
  if (!item) { panel.replaceChildren(h("p", { class: "page-sub" }, "Select an entry to inspect it.")); return; }
  const kit = item.brandKit;
  let media = null;
  if (kit) {
    const tabs = mediaTabs(kit);
    const frame = h("div", { class: "media-frame inspector-frame" });
    const buttons = tabs.map((t) => h("button", { class: "media-tab", type: "button", "data-tab": t.id }, t.label));
    const show = (id) => {
      for (const v of frame.querySelectorAll("video")) v.pause();
      const view = tabs.find((t) => t.id === id);
      frame.dataset.tab = id;
      const visual = mediaNode(kit, view, item.title);
      frame.replaceChildren(visual);
      if (visual instanceof HTMLVideoElement && !reduceMotion.matches) playVideo(visual);
      for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.tab === id));
    };
    buttons.forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));
    show("hero");
    media = h("div", { class: "inspector-media" }, frame,
      h("div", { class: "inspector-tabs" },
        h("div", { class: "media-tabs", role: "group", "aria-label": `${item.title} views` }, ...buttons),
        h("button", { class: "icon-button", type: "button", "aria-label": `Expand ${item.title} media`,
          onclick: () => openLightbox(item, frame.dataset.tab, frame.querySelector("video")) }, expandIcon())));
  } else if (item.preview) {
    media = h("div", { class: "inspector-media" }, h("div", { class: "media-frame inspector-frame" }, h("img", { class: "media-img", src: item.preview, alt: `${item.title} preview`, decoding: "async" })));
  }
  const rows = metadataRows(item);
  const url = kit?.site ?? item.url;
  const clip = candidateVideoSrc(item);
  panel.replaceChildren(...[
    h("p", { class: "eyebrow" }, row ? `#${row.rank} · ${row.rating.toFixed(1)} Elo · ${row.band}` : "Dossier"),
    h("h2", { class: "inspector-title" }, item.title),
    url ? liveLink(url, `Open ${siteHost(url)}`) : null,
    media,
    clip ? openVideoLink(clip) : null,
    item.body ? h("p", { class: "inspector-body" }, item.body) : null,
    kit ? h("section", { class: "drawer-section", "aria-label": `${item.title} palette` },
      h("div", { class: "drawer-section-head" }, h("span", { class: "drawer-section-title" }, "Palette")),
      h("ul", { class: "swatches" }, ...kit.colors.map((c) => swatchEl(c, item.title)))) : null,
    kit ? h("section", { class: "drawer-section", "aria-label": `${item.title} typography` },
      h("div", { class: "drawer-section-head" }, h("span", { class: "drawer-section-title" }, "Typography")),
      h("dl", { class: "specimen" }, specimenRow("Display", kit.type.display, 22), specimenRow("Body", kit.type.body, 15))) : null,
    rows.length ? h("dl", { class: "drawer-kv" }, ...rows.map(([k, v]) => h("div", { class: "drawer-kv-row" }, h("dt", {}, k), h("dd", {}, v)))) : null,
    row?.notes.length ? h("section", { class: "drawer-section" },
      h("div", { class: "drawer-section-head" }, h("span", { class: "drawer-section-title" }, "Gut notes")),
      h("ul", { class: "item-notes" }, ...row.notes.map((n) => h("li", {}, n)))) : null,
  ].filter(Boolean));
}
