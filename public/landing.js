import { armCards, choiceLabel, laneName, node, scienceTables } from "./landing-components.js";

const duelPanel = document.querySelector("#showcase-duel");
const sciencePanel = document.querySelector("#showcase-science");

// The navbar starts translucent over the full-viewport hero and turns solid with a hairline once the hero has passed.
const bar = document.querySelector("[data-landing-bar]");
const hero = document.querySelector("[data-hero]");
if (bar && hero) {
  const update = () => {
    const past = hero.getBoundingClientRect().bottom <= bar.offsetHeight + 1;
    bar.classList.toggle("is-solid", past);
    bar.classList.toggle("is-lifted", window.scrollY > 8);
  };
  addEventListener("scroll", update, { passive: true });
  addEventListener("resize", update, { passive: true });
  update();
}

function renderDuel(duel) {
  const arms = armCards(duel.arms);
  const feedback = node("p", { class: "landing-feedback", role: "status" }, "Try a choice to see how blind voting feels.");
  const buttons = ["A", "B", "tie"].map((slot) => {
    const key = { A: "←", B: "→" }[slot];
    const button = node("button", { class: "vx-button", type: "button", "aria-pressed": "false" },
      choiceLabel(slot), key ? node("kbd", { "aria-hidden": "true" }, key) : null);
    button.addEventListener("click", () => {
      for (const choice of buttons) choice.setAttribute("aria-pressed", String(choice === button));
      for (const arm of arms.children) arm.classList.toggle("vx-chosen", arm.dataset.slot === slot || slot === "tie");
      feedback.textContent = slot === "tie" ? "Tie previewed. No vote was saved." : `Arm ${slot} previewed. No vote was saved.`;
    });
    return button;
  });
  duelPanel.replaceChildren(
    node("p", { class: "vx-kicker" }, `${laneName(duel.lane)} · Varying ${duel.varied_factor}`),
    node("h3", { class: "landing-question" }, duel.title),
    arms,
    node("div", { class: "vx-actions", role: "group", "aria-label": "Preview a choice" }, buttons),
    feedback);
}

try {
  const response = await fetch("/api/public/showcase");
  if (!response.ok) throw new Error("Showcase unavailable");
  const { duel, science } = await response.json();
  renderDuel(duel);
  sciencePanel.replaceChildren(scienceTables(science));
} catch {
  duelPanel.replaceChildren(node("p", { role: "status" }, "The demo is temporarily unavailable."));
  sciencePanel.replaceChildren(node("p", { role: "status" }, "Example results are temporarily unavailable."));
} finally {
  duelPanel.removeAttribute("aria-busy");
  sciencePanel.removeAttribute("aria-busy");
}
