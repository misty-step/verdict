import { armCards, choiceLabel, laneName, node } from "./landing-components.js";

// Verdict landing: hero entrance, scroll-revealing navbar, scroll reveals, the Elo plumb line, the pairwise balance
// canvas, the read-only sample duel and the footer's playful verdict chips. Same-origin only; no inline anything.

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const hero = document.querySelector("#hero");
const nav = document.querySelector("#site-nav");

requestAnimationFrame(() => hero?.classList.add("is-loaded"));

// ---- Scroll-revealing navbar: transparent over the hero, solid after it, tucked while reading downwards. ----
let lastY = window.scrollY;
function updateNav() {
  if (!nav || !hero) return;
  const y = window.scrollY;
  const pastHero = y > Math.max(80, hero.offsetHeight - 120);
  nav.classList.toggle("is-scrolled", pastHero);
  const goingDown = y > lastY + 4;
  const goingUp = y < lastY - 4;
  if (pastHero && goingDown && y > hero.offsetHeight + 200 && !nav.contains(document.activeElement)) nav.classList.add("is-tucked");
  else if (goingUp || !pastHero) nav.classList.remove("is-tucked");
  lastY = y;
}
window.addEventListener("scroll", updateNav, { passive: true });
nav?.addEventListener("focusin", () => nav.classList.remove("is-tucked"));
updateNav();

// ---- Reveals ----
const revealEls = document.querySelectorAll("[data-reveal]");
if ("IntersectionObserver" in window && !reduceMotion.matches) {
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-visible");
      io.unobserve(entry.target);
    }
  }, { threshold: 0.12 });
  revealEls.forEach((el) => io.observe(el));
} else {
  revealEls.forEach((el) => el.classList.add("is-visible"));
}

// ---- Elo diagram: a scroll-driven plumb line, then the discs. ----
const eloDiagram = document.querySelector("#elo-diagram");
const eloPlumb = document.querySelector("#elo-plumb");
function updateEloPlumb() {
  if (!eloDiagram || !eloPlumb) return;
  if (reduceMotion.matches) {
    eloPlumb.style.setProperty("transform", "scaleY(1)");
    eloDiagram.classList.add("is-active");
    return;
  }
  const rect = eloDiagram.getBoundingClientRect();
  const progress = Math.min(1, Math.max(0, (innerHeight * 0.8 - rect.top) / (rect.height * 0.7)));
  eloPlumb.style.setProperty("transform", `scaleY(${progress.toFixed(4)})`);
  if (progress >= 0.35) eloDiagram.classList.add("is-active");
}
window.addEventListener("scroll", updateEloPlumb, { passive: true });
updateEloPlumb();

// ---- Hero: the pairwise balance stage (Canvas 2D), two real entries hanging from a calibrated beam. ----
function heroStage() {
  const canvas = document.querySelector("#hero-stage");
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const load = (src) => { const img = new Image(); img.decoding = "async"; img.src = src; img.addEventListener("load", () => draw()); return img; };
  const images = [load("/media/landing/mouse-1.webp"), load("/media/landing/mouse-6.webp")];
  let width = 0, height = 0, targetTilt = 0, currentTilt = 0, time = 0, visible = true, raf = 0;
  const buttons = [...document.querySelectorAll(".hud-vote-btn")];

  const weigh = (value) => {
    targetTilt = value;
    for (const b of buttons) {
      const on = Number(b.dataset.weigh) === value;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    }
    if (reduceMotion.matches) { currentTilt = targetTilt; draw(); } else wake();
  };
  buttons.forEach((b) => b.addEventListener("click", () => weigh(Number(b.dataset.weigh))));
  // The same keys as the cockpit, while the hero is on screen: ← / a, → / b, t.
  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || !visible || window.scrollY > hero.offsetHeight * 0.6) return;
    if (e.target instanceof Element && e.target.closest("input, textarea, select")) return;
    const map = { ArrowLeft: -1, a: -1, A: -1, ArrowRight: 1, b: 1, B: 1, t: 0, T: 0 };
    if (e.key in map) weigh(map[e.key]);
  });

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    width = rect.width; height = rect.height;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function plate(cx, cy, w, h, label, img, lead) {
    ctx.save();
    ctx.translate(cx, cy);
    const glow = ctx.createRadialGradient(0, 0, 10, 0, 0, w * 0.95);
    glow.addColorStop(0, lead > 0.2 ? "rgba(37, 99, 235, 0.38)" : "rgba(250, 245, 240, 0.12)");
    glow.addColorStop(1, "rgba(63, 13, 16, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 0, w * 0.95, 0, Math.PI * 2); ctx.fill();

    // Hanger
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, -h / 2 - 24); ctx.lineTo(-w / 2 + 18, -h / 2); ctx.moveTo(0, -h / 2 - 24); ctx.lineTo(w / 2 - 18, -h / 2); ctx.stroke();

    ctx.fillStyle = "rgba(42, 10, 13, 0.96)";
    ctx.strokeStyle = lead > 0.2 ? "rgba(96, 140, 255, 0.95)" : "rgba(255, 255, 255, 0.24)";
    ctx.lineWidth = lead > 0.2 ? 2 : 1;
    ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, 14); ctx.fill(); ctx.stroke();

    const pad = 10;
    const iw = w - pad * 2;
    const ih = h - pad * 2 - 30;
    if (img.complete && img.naturalWidth) {
      ctx.save();
      ctx.beginPath(); ctx.roundRect(-w / 2 + pad, -h / 2 + pad, iw, ih, 8); ctx.clip();
      const scale = Math.max(iw / img.naturalWidth, ih / img.naturalHeight);
      const dw = img.naturalWidth * scale, dh = img.naturalHeight * scale;
      ctx.globalAlpha = 0.95;
      ctx.drawImage(img, -dw / 2, -h / 2 + pad + (ih - dh) / 2, dw, dh);
      ctx.restore();
    }
    ctx.fillStyle = "rgba(250, 245, 240, 0.78)";
    ctx.font = '500 12px "IBM Plex Mono", monospace';
    ctx.textAlign = "center";
    ctx.fillText(label, 0, h / 2 - 12);
    ctx.restore();
  }

  function draw() {
    if (!width) return;
    ctx.clearRect(0, 0, width, height);
    const bg = ctx.createRadialGradient(width * 0.5, height * 0.38, 40, width * 0.5, height * 0.5, Math.max(width, height) * 0.85);
    bg.addColorStop(0, "#5a161b"); bg.addColorStop(0.55, "#3f0d10"); bg.addColorStop(1, "#260709");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const breath = reduceMotion.matches ? 0 : Math.sin(time * 0.015) * 0.035;
    currentTilt += (targetTilt - currentTilt) * 0.08;
    const angle = currentTilt * 0.14 + breath;
    const narrow = width < 700;
    const cx = width * 0.5;
    const cy = narrow ? height * 0.30 : height * 0.30;
    const span = Math.min(width * (narrow ? 0.27 : 0.25), 320);

    ctx.save();
    ctx.translate(cx, cy);
    // Post and base
    ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, height * 0.36); ctx.moveTo(-40, height * 0.36); ctx.lineTo(40, height * 0.36); ctx.stroke();
    ctx.rotate(angle);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.36)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-span, 0); ctx.lineTo(span, 0); ctx.stroke();
    ctx.fillStyle = "#2563eb";
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(8, 0); ctx.lineTo(0, 8); ctx.lineTo(-8, 0); ctx.closePath(); ctx.fill();
    ctx.restore();

    const ax = cx - Math.cos(angle) * span, ay = cy - Math.sin(angle) * span;
    const bx = cx + Math.cos(angle) * span, by = cy + Math.sin(angle) * span;
    const w = Math.min(width * (narrow ? 0.4 : 0.2), 250);
    const h = Math.min(height * 0.3, w * 0.95);
    // The chosen side sinks: a left verdict (tilt −1) lowers the left plate.
    plate(ax, ay + 24 + h / 2, w, h, "ENTRY A · LEFT", images[0], -currentTilt);
    plate(bx, by + 24 + h / 2, w, h, "ENTRY B · RIGHT", images[1], currentTilt);
  }

  function tick() {
    raf = 0;
    if (!visible || document.hidden) return;
    time += 1;
    draw();
    if (!reduceMotion.matches) raf = requestAnimationFrame(tick);
  }
  function wake() { if (!raf && !reduceMotion.matches) raf = requestAnimationFrame(tick); }

  new ResizeObserver(resize).observe(canvas.parentElement);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) wake(); }).observe(canvas);
  document.addEventListener("visibilitychange", wake);
  resize();
  wake();
  // The left/right verdict is the default story: tip once, gently, after the entrance.
  if (!reduceMotion.matches) setTimeout(() => { if (targetTilt === 0) weigh(-1); }, 1700);
}
try { heroStage(); } catch { /* the oxblood ground stays */ }

// ---- Sample duel (read-only) ----
const duelPanel = document.querySelector("#showcase-duel");
function renderDuel(duel) {
  const arms = armCards(duel.arms);
  const feedback = node("p", { class: "landing-feedback", role: "status" }, "Pick a side. Nothing is saved.");
  const buttons = ["A", "B", "tie"].map((slot) => {
    const button = node("button", { class: "vx-button", type: "button", "aria-pressed": "false" }, choiceLabel(slot));
    button.addEventListener("click", () => {
      for (const choice of buttons) choice.setAttribute("aria-pressed", String(choice === button));
      for (const arm of arms.children) arm.classList.toggle("vx-chosen", arm.dataset.slot === slot || slot === "tie");
      feedback.textContent = slot === "tie" ? "Tie previewed. No vote was saved." : `Arm ${slot} previewed. No vote was saved.`;
    });
    return button;
  });
  duelPanel.replaceChildren(
    node("p", { class: "vx-kicker" }, `${laneName(duel.lane)} · varies ${duel.varied_factor}`),
    node("h3", { class: "landing-question" }, duel.title),
    arms,
    node("div", { class: "vx-actions", role: "group", "aria-label": "Preview a choice" }, buttons),
    feedback);
}
if (duelPanel) {
  try {
    const response = await fetch("/api/public/showcase");
    if (!response.ok) throw new Error("Showcase unavailable");
    renderDuel((await response.json()).duel);
  } catch {
    duelPanel.replaceChildren(node("p", { role: "status" }, "The sample duel is resting. Open Verdict to judge a real deck."));
  } finally {
    duelPanel.removeAttribute("aria-busy");
  }
}

// ---- Footer: a tiny verdict of your own ----
const footerFeedback = document.querySelector("#footer-feedback");
const chips = [...document.querySelectorAll("[data-footer-vote]")];
const lines = { left: "Left it is. Bold.", tie: "A tie. Diplomatic.", right: "Right. Decisive." };
for (const chip of chips) {
  chip.setAttribute("aria-pressed", "false");
  chip.addEventListener("click", () => {
    for (const c of chips) c.setAttribute("aria-pressed", String(c === chip));
    if (footerFeedback) footerFeedback.textContent = lines[chip.dataset.footerVote];
  });
}
