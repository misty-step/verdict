import { candidateVideoSrc, judgeAsset, judgeAssetNode, judgeAssets, judgePlaybackControls, openVideoLink, playVideo } from "./app-kit.js";
import { armCards, choiceLabel, laneName, node, scienceTables } from "./landing-components.js";

const lanes = ["human", "frontier_agent"];
const workspaceTitle = (title, description) => node("header", { class: "vx-workspace-head" },
  node("h1", {}, title), node("p", {}, description));

export async function showScience(panel, api) {
  const title = workspaceTitle("Science", "Elo replays the votes. Paired results use the majority preference from each settled duel.");
  panel.replaceChildren(title, node("p", { role: "status" }, "Loading results…"));
  try {
    panel.replaceChildren(title, scienceTables(await api("/api/science")),
      node("p", { class: "vx-workspace-note" }, "Ties include split decisions. The power badge uses the number of paired duels. SE is the Elo standard error."));
  } catch (error) {
    panel.replaceChildren(title, node("p", { role: "alert" }, error.message));
  }
}

export async function showDuels(panel, api, session, selection) {
  const title = workspaceTitle("Blind duels", "One-pair decks: two outcomes, exactly one factor changed, builders hidden until settled.");
  panel.replaceChildren(title, node("p", { role: "status" }, "Loading duels…"));
  let duels;
  try {
    ({ duels } = await api("/api/duels"));
  } catch (error) {
    panel.replaceChildren(title, node("p", { role: "alert" }, error.message));
    return;
  }
  const focus = selection.focus && duels.find((duel) => duel.id === selection.focus);
  if (focus) {
    selection.lane = focus.lane;
    selection.ids[focus.lane] = focus.id;
    selection.focus = null;
  }
  const laneBar = node("div", { class: "vx-actions vx-lanes", role: "group", "aria-label": "Judging lane" });
  const detail = node("div", { class: "vx-duel-detail" });
  const tabs = lanes.map((lane) => {
    const button = node("button", { class: "vx-button", type: "button" }, laneName(lane));
    button.addEventListener("click", () => {
      selection.lane = lane;
      renderLane();
    });
    return button;
  });
  laneBar.append(...tabs);
  panel.replaceChildren(title, laneBar, detail);
  renderLane();

  function renderLane() {
    for (const video of detail.querySelectorAll("video")) video.pause();
    const lane = selection.lane;
    tabs.forEach((tab, index) => tab.setAttribute("aria-pressed", String(lane === lanes[index])));
    const available = duels.filter((duel) => duel.lane === lane);
    if (!available.length) {
      detail.replaceChildren(node("p", {}, "No duels in this lane."));
      return;
    }
    const picker = node("select", { id: "duel-picker", "aria-label": "Duel" }, available.map((duel) =>
      node("option", { value: duel.id }, `${duel.title} · ${duel.status}`)));
    picker.value = available.some((duel) => duel.id === selection.ids[lane]) ? selection.ids[lane] : available[0].id;
    const comparison = node("section", { class: "vx-comparison", "aria-labelledby": "duel-question" });
    const chooseDuel = () => {
      selection.ids[lane] = picker.value;
      renderDuel(comparison, available.find((duel) => duel.id === picker.value));
    };
    picker.addEventListener("change", chooseDuel);
    detail.replaceChildren(node("label", { class: "vx-picker" }, "Duel", picker), comparison);
    chooseDuel();
  }

  function renderDuel(comparison, duel) {
    for (const video of comparison.querySelectorAll("video")) video.pause();
    const feedback = node("p", { class: "vx-workspace-note", role: "status" });
    const controls = node("div", { class: "vx-actions" });
    const seatFamilies = session.frontier_preview;
    const seats = seatFamilies ? node("select", { "aria-label": "Frontier judge model" },
      Object.keys(seatFamilies).map((model) => node("option", { value: model }, model))) : null;
    const frontier = duel.lane === "frontier_agent";
    const canVote = frontier ? seats || session.frontier_seat : !session.frontier_seat;
    const zoomMedia = node("div", { class: "lightbox-media" });
    const zoomActions = node("div", { class: "lightbox-bar" });
    const close = node("button", { class: "pill lightbox-close", type: "button" }, "Close");
    const zoomPlayback = judgePlaybackControls();
    const dialog = node("dialog", { class: "lightbox", "aria-label": "Candidate preview" }, zoomActions, zoomMedia, zoomPlayback.element);
    let activeVideos = [];
    let activeVideo;
    let resume;
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      zoomMedia.querySelector("video")?.pause();
      zoomPlayback.show();
      zoomMedia.replaceChildren();
      for (const { playback, video } of activeVideos) playback.show(video);
      if (resume?.isConnected) playVideo(resume);
      resume = undefined;
    });
    const assetsBySlot = new Map(duel.arms.map(({ slot, payload }) => [slot, judgeAssets(payload)]));
    const hasView = (id) => [...assetsBySlot.values()].some((assets) => assets.some((asset) => asset.id === id));
    let mode = "desktop";
    const selectableModes = [
      ["desktop", "Desktop", [...assetsBySlot.values()].some((assets) => assets.some((asset) => !asset.video))],
      ["video", "Video", hasView("video")],
      ["mobile", "Mobile", hasView("mobile")],
    ].filter(([, , available]) => available);
    const viewport = node("div", { class: "viewport-switch", role: "group", "aria-label": "Preview viewport" });
    const cards = armCards(duel.arms.map((arm) => ({ ...arm, label: arm.slot })), (payload, label) => {
      if (!assetsBySlot.get(label).length) return [node("h3", {}, payload.title), node("p", { class: "vx-arm-body" }, payload.copy ?? payload.body)];
      return [
        /^build result$/i.test(payload.title.trim()) ? null : node("h3", {}, payload.title),
        node("div", { class: "judge-preview", "data-preview": label }),
      ];
    });
    function selectVideo(video) {
      if (activeVideo === video) return;
      if (activeVideo) {
        activeVideo.pause();
        delete activeVideo.dataset.active;
      }
      activeVideo = video;
      video.dataset.active = "true";
    }
    function renderPreviews() {
      cards.classList.toggle("is-mobile-preview", mode === "mobile");
      for (const { video } of activeVideos) video.pause();
      activeVideos = [];
      activeVideo = undefined;
      for (const { slot, payload } of duel.arms) {
        const target = cards.querySelector(`[data-preview="${slot}"]`);
        if (!target) continue;
        const asset = judgeAsset(assetsBySlot.get(slot), mode);
        const clip = candidateVideoSrc(payload);
        const label = `${slot} · ${asset.label}`;
        const visual = judgeAssetNode(asset, label);
        const zoom = node("button", { type: "button", "aria-label": `Zoom ${slot}` }, "Zoom");
        zoom.addEventListener("click", () => {
          resume = activeVideo && !activeVideo.paused ? activeVideo : undefined;
          activeVideo?.pause();
          const expanded = judgeAssetNode(asset, label, "lightbox-node");
          zoomActions.replaceChildren(...(clip ? [openVideoLink(clip)] : []), close);
          zoomMedia.replaceChildren(expanded);
          zoomPlayback.show(asset.video ? expanded : undefined);
          dialog.showModal();
          if (asset.video) playVideo(expanded);
        });
        target.replaceChildren(node("div", { class: "judge-media" }, visual, node("div", { class: "judge-media-tools" }, zoom)));
        if (asset.video) {
          const playback = judgePlaybackControls();
          playback.show(visual);
          visual.addEventListener("play", () => {
            if (visual.paused) return;
            selectVideo(visual);
            playback.show(visual);
          });
          target.append(playback.element);
          activeVideos.push({ playback, video: visual });
        }
        if (clip) target.append(openVideoLink(clip));
      }
      const first = activeVideos[0]?.video;
      if (first) {
        selectVideo(first);
        playVideo(first);
      }
    }
    for (const [id, label] of selectableModes) {
      const button = node("button", { type: "button", class: "viewport-choice", "aria-pressed": String(id === mode) }, label);
      button.addEventListener("click", () => {
        if (mode === id) return;
        mode = id;
        for (const peer of viewport.children) peer.setAttribute("aria-pressed", String(peer === button));
        renderPreviews();
      });
      viewport.append(button);
    }
    const highlight = (slot) => {
      for (const card of cards.children) card.classList.toggle("vx-chosen", card.dataset.slot === slot || slot === "tie");
    };
    const locked = () => controls.querySelectorAll("button, select").forEach((el) => { el.disabled = true; });
    const run = async (action, failedButton) => {
      locked();
      try {
        await action();
      } catch (error) {
        controls.querySelectorAll("button, select").forEach((el) => { el.disabled = false; });
        if (failedButton.isConnected) failedButton.focus();
        feedback.textContent = error.message;
      }
    };
    highlight(duel.my_vote);

    if (duel.status === "open" && !duel.my_vote && canVote) {
      if (frontier && seats) controls.append(node("label", { class: "vx-picker vx-seat" }, "Local judge seat", seats));
      for (const slot of ["A", "B", "tie"]) {
        const side = { A: "left", B: "right", tie: "tie" }[slot];
        const keys = { A: "ArrowLeft A", B: "ArrowRight B", tie: "T" }[slot];
        const hint = node("kbd", { "aria-hidden": "true" }, { left: "a", right: "b", tie: "t" }[side]);
        const button = node("button", {
          class: "vx-button", type: "button", "data-duel-choice": side, "aria-keyshortcuts": keys,
        }, choiceLabel(slot), hint);
        button.addEventListener("click", () => run(async () => {
          const seat = !frontier ? {} : seats ? { judge_model: seats.value, judge_family: seatFamilies[seats.value] } : session.frontier_seat;
          await api(`/api/duels/${encodeURIComponent(duel.id)}/vote`, { method: "POST", body: { winner_slot: slot, ...seat } });
          duel.my_vote = slot;
          renderDuel(comparison, duel);
          comparison.querySelector(".vx-workspace-note").focus();
        }, button));
        controls.append(button);
      }
    } else if (duel.my_vote) {
      feedback.textContent = `Your vote is recorded · ${duel.my_vote === "tie" ? "Tie" : `Arm ${duel.my_vote}`}`;
    } else if (duel.status === "open") {
      feedback.textContent = frontier ? "Voting requires an assigned Frontier judging seat." : "Voting requires a human Access identity.";
    }

    if (duel.can_settle) {
      const button = node("button", { class: "vx-button vx-settle", type: "button" }, "Settle & reveal");
      button.addEventListener("click", () => run(async () => {
        if (!confirm("Settle this duel and reveal both builders? This closes voting.")) {
          controls.querySelectorAll("button, select").forEach((el) => { el.disabled = false; });
          return;
        }
        const updated = await api(`/api/duels/${encodeURIComponent(duel.id)}/settle`, { method: "POST", body: {} });
        Object.assign(duel, updated);
        if (comparison.isConnected) {
          renderLane();
          detail.querySelector("#duel-question")?.focus();
        }
      }, button));
      controls.append(button);
    }

    feedback.tabIndex = -1;
    comparison.replaceChildren(...[
      node("div", { class: "vx-duel-meta" },
        node("p", { class: "vx-kicker" }, `Varying ${duel.varied_factor}`),
        node("span", { class: "vx-badge" }, duel.status === "open" ? "Open · blind" : duel.status === "settled" ? "Settled · revealed" : "Cancelled")),
      node("h2", { id: "duel-question", tabindex: "-1" }, duel.title),
      selectableModes.length > 1 ? viewport : null, cards, controls, feedback, dialog,
      duel.base_sha ? node("p", { class: "vx-kicker" }, `Base ${duel.base_sha}`) : null,
    ].filter(Boolean));
    renderPreviews();
  }
}
