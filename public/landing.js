import { armCards, laneName, node, scienceTables } from "./landing-components.js";

const duelPanel = document.querySelector("#showcase-duel");
const sciencePanel = document.querySelector("#showcase-science");

function renderDuel(duel) {
  const arms = armCards(duel.arms);
  const feedback = node("p", { class: "landing-feedback", role: "status" }, "Try a choice to see how blind voting feels.");
  const buttons = ["A", "B", "tie"].map((slot) => {
    const button = node("button", { class: "vx-button", type: "button", "aria-pressed": "false" }, slot === "tie" ? "Tie" : `Choose ${slot}`);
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
