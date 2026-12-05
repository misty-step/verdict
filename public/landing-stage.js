// The landing hero's balance stage: two competing page planes hang from one beam, weigh against each other, and
// resolve. Pure Canvas 2D, no dependencies. Pointer position leans the beam; reduced motion draws one calm, balanced
// frame and never animates. Colours come from the live CSS tokens, so light and dark themes repaint the scene.

const canvas = document.querySelector("[data-balance-stage]");
const hero = document.querySelector("[data-hero]");

if (canvas && hero && canvas.getContext) {
  const ctx = canvas.getContext("2d");
  const root = document.documentElement;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const DEG = Math.PI / 180;
  const MAX_TILT = 11 * DEG;

  let W = 0;
  let H = 0;
  let dpr = 1;
  let palette = null;
  let raf = 0;
  let visible = true;
  let last = 0;

  // Beam physics: a damped spring toward a target angle (positive = right side down).
  const beam = { angle: 0, velocity: 0, target: 0 };
  const pointer = { x: 0.5, y: 0.5, active: false, lean: 0 };
  // The cycle: weigh (oscillate) → resolve (one side wins and glows) → settle back to level.
  const cycle = { phase: "weigh", t: 0, winner: 1, glowL: 0, glowR: 0 };
  const motes = Array.from({ length: 34 }, (_, i) => ({
    x: (i * 0.6180339887) % 1, y: ((i * 0.37) % 1), r: 0.6 + ((i * 7) % 5) * 0.28, s: 0.006 + ((i * 13) % 7) * 0.0016, p: i * 1.7,
  }));

  const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();

  function readPalette() {
    const dark = root.dataset.resolvedTheme === "dark";
    palette = {
      dark,
      canvas: css("--canvas") || (dark ? "#10141c" : "#f4f5f6"),
      surface: css("--surface") || (dark ? "#191f29" : "#fbfcfd"),
      ink: css("--ink") || (dark ? "#f5f5f4" : "#171717"),
      muted: css("--muted") || (dark ? "#a8a29e" : "#44403c"),
      border: css("--border") || (dark ? "#343d4b" : "#d1d7df"),
      primary: css("--primary") || (dark ? "#4d8dff" : "#0562ef"),
    };
  }

  function rgba(hex, alpha) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }

  function resize() {
    const box = canvas.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, Math.round(box.width));
    H = Math.max(1, Math.round(box.height));
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (reduce.matches) draw(0);
  }

  /** Where the scene sits: to the right of the headline on wide screens, above it on narrow ones. */
  function layout() {
    const wide = W >= 960;
    if (wide) {
      const u = Math.min(W * 0.125, H * 0.2);
      return { wide, u, cx: W * 0.69, cy: H * 0.42 };
    }
    const u = Math.min(W * 0.24, H * 0.17);
    return { wide, u, cx: W * 0.5, cy: Math.max(u * 1.45, H * 0.2) + 24 };
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** One hanging page: an abstract homepage composition. Side -1 is the paper page, +1 the slate page. */
  function plane(side, x, y, w, h, glow, sway) {
    const p = palette;
    const paper = side < 0;
    const face = paper ? (p.dark ? "#e9e7e1" : "#ffffff") : (p.dark ? "#0b0e14" : "#141a24");
    const ink = paper ? "#171717" : "#eef1f6";
    const soft = paper ? "rgba(23,23,23,0.16)" : "rgba(238,241,246,0.18)";
    const accent = p.primary;

    ctx.save();
    ctx.translate(x, y);
    // A slight turn in depth while the beam swings: compress one edge, like a card catching the light.
    ctx.transform(1, sway * 0.08 * side, 0, 1, 0, 0);

    // Luminous halo for the side that is winning.
    if (glow > 0.01) {
      const halo = ctx.createRadialGradient(0, h * 0.55, h * 0.1, 0, h * 0.55, h * 1.25);
      halo.addColorStop(0, rgba(accent, 0.34 * glow));
      halo.addColorStop(1, rgba(accent, 0));
      ctx.fillStyle = halo;
      ctx.fillRect(-w * 1.2, -h * 0.6, w * 2.4, h * 2.4);
    }

    // Shadow + face.
    ctx.shadowColor = p.dark ? "rgba(0,0,0,0.55)" : "rgba(16,20,28,0.18)";
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 14;
    roundRect(-w / 2, 0, w, h, 6);
    ctx.fillStyle = face;
    ctx.fill();
    ctx.shadowColor = "transparent";

    ctx.save();
    roundRect(-w / 2, 0, w, h, 6);
    ctx.clip();
    const pad = w * 0.075;
    const left = -w / 2 + pad;
    const inner = w - pad * 2;
    // Top bar.
    ctx.fillStyle = soft;
    ctx.fillRect(left, h * 0.07, inner * 0.16, h * 0.035);
    for (let i = 0; i < 3; i++) ctx.fillRect(left + inner * (0.55 + i * 0.13), h * 0.075, inner * 0.09, h * 0.025);
    if (paper) {
      // Editorial page: big serif headline bars, a quiet lede, one image block.
      ctx.fillStyle = ink;
      ctx.fillRect(left, h * 0.22, inner * 0.78, h * 0.075);
      ctx.fillRect(left, h * 0.32, inner * 0.56, h * 0.075);
      ctx.fillStyle = accent;
      ctx.fillRect(left + inner * 0.58, h * 0.32, h * 0.075, h * 0.075);
      ctx.fillStyle = soft;
      for (let i = 0; i < 3; i++) ctx.fillRect(left, h * (0.47 + i * 0.055), inner * (0.62 - i * 0.12), h * 0.026);
      const img = ctx.createLinearGradient(left, h * 0.68, left + inner, h * 0.95);
      img.addColorStop(0, "#d9dde4");
      img.addColorStop(1, "#b9c2d0");
      ctx.fillStyle = img;
      ctx.fillRect(left, h * 0.69, inner, h * 0.24);
      ctx.fillStyle = "#171717";
      ctx.fillRect(left + inner * 0.06, h * 0.75, inner * 0.2, h * 0.032);
    } else {
      // Slate page: a cobalt hero band, a centred headline, a row of cards.
      const band = ctx.createLinearGradient(left, h * 0.18, left + inner, h * 0.55);
      band.addColorStop(0, rgba(accent, 0.95));
      band.addColorStop(1, rgba(accent, 0.35));
      ctx.fillStyle = band;
      ctx.fillRect(left, h * 0.18, inner, h * 0.36);
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.fillRect(left + inner * 0.16, h * 0.28, inner * 0.68, h * 0.06);
      ctx.fillRect(left + inner * 0.28, h * 0.38, inner * 0.44, h * 0.06);
      ctx.fillStyle = "rgba(255,255,255,0.5)";
      ctx.fillRect(left + inner * 0.36, h * 0.47, inner * 0.28, h * 0.03);
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = "rgba(238,241,246,0.08)";
        ctx.fillRect(left + i * (inner * 0.345), h * 0.62, inner * 0.31, h * 0.3);
        ctx.fillStyle = soft;
        ctx.fillRect(left + i * (inner * 0.345) + inner * 0.03, h * 0.67, inner * 0.16, h * 0.026);
        ctx.fillRect(left + i * (inner * 0.345) + inner * 0.03, h * 0.72, inner * 0.24, h * 0.02);
      }
    }
    ctx.restore();

    // Hairline edge, turning cobalt as this side wins.
    roundRect(-w / 2 + 0.5, 0.5, w - 1, h - 1, 6);
    ctx.lineWidth = 1 + glow * 1.5;
    ctx.strokeStyle = glow > 0.05 ? rgba(accent, 0.35 + glow * 0.65) : (paper ? "rgba(23,23,23,0.14)" : "rgba(238,241,246,0.12)");
    ctx.stroke();

    // Side tag.
    const tag = paper ? "A" : "B";
    const ts = Math.max(18, w * 0.085);
    ctx.fillStyle = glow > 0.5 ? accent : (p.dark ? "rgba(245,245,244,0.12)" : "rgba(23,23,23,0.06)");
    roundRect(-w / 2 - ts * 0.3, -ts * 0.3, ts, ts, 3);
    ctx.fill();
    ctx.fillStyle = glow > 0.5 ? "#ffffff" : p.muted;
    ctx.font = `500 ${Math.round(ts * 0.56)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(tag, -w / 2 + ts * 0.2, ts * 0.2 + 1);
    ctx.restore();
  }

  function draw(dt) {
    if (!palette) readPalette();
    const p = palette;
    const { wide, u, cx, cy } = layout();
    ctx.clearRect(0, 0, W, H);

    // Luminous wash that leans toward the heavier side.
    const lean = beam.angle / MAX_TILT;
    const wash = ctx.createRadialGradient(cx + lean * u * 0.9, cy + u * 0.6, u * 0.2, cx, cy + u * 0.4, u * (wide ? 2.6 : 2.2));
    wash.addColorStop(0, rgba(p.primary, p.dark ? 0.2 : 0.12));
    wash.addColorStop(1, rgba(p.primary, 0));
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, W, H);

    // Dust motes drifting up through the light.
    if (!reduce.matches) {
      for (const m of motes) {
        m.y -= m.s * dt;
        if (m.y < -0.05) m.y = 1.05;
        const mx = cx + (m.x - 0.5) * u * 4.2 + Math.sin(last / 1800 + m.p) * 10;
        const my = cy - u * 1.1 + m.y * u * 3.2;
        ctx.fillStyle = rgba(p.dark ? "#cfd9ff" : p.primary, 0.08 + 0.16 * Math.sin(m.p + last / 900) ** 2);
        ctx.beginPath();
        ctx.arc(mx, my, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const pivot = { x: cx, y: cy - u * 0.62 };
    const L = u * (wide ? 1.4 : 1.28);

    // The dial: an instrument arc above the pivot with ticks, and a needle that reads the beam.
    ctx.save();
    ctx.translate(pivot.x, pivot.y);
    ctx.strokeStyle = rgba(p.ink, p.dark ? 0.16 : 0.12);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, u * 0.42, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62);
    ctx.stroke();
    for (let i = -6; i <= 6; i++) {
      const a = -Math.PI / 2 + i * 0.1;
      const r1 = u * 0.42;
      const r2 = r1 + (i === 0 ? 10 : i % 3 === 0 ? 7 : 4);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.rotate(beam.angle * 2.2);
    ctx.strokeStyle = p.primary;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -u * 0.48);
    ctx.stroke();
    ctx.restore();

    // Column and floor.
    ctx.strokeStyle = rgba(p.ink, p.dark ? 0.35 : 0.28);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(pivot.x, pivot.y);
    ctx.lineTo(pivot.x, cy + u * 1.38);
    ctx.stroke();
    ctx.save();
    ctx.translate(cx, cy + u * 1.42);
    ctx.scale(1, 0.16);
    const floor = ctx.createRadialGradient(0, 0, 2, 0, 0, u * 1.6);
    floor.addColorStop(0, rgba(p.ink, p.dark ? 0.28 : 0.14));
    floor.addColorStop(1, rgba(p.ink, 0));
    ctx.fillStyle = floor;
    ctx.beginPath();
    ctx.arc(0, 0, u * 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Beam.
    const cos = Math.cos(beam.angle);
    const sin = Math.sin(beam.angle);
    const ends = [-1, 1].map((s) => ({ s, x: pivot.x + s * L * cos, y: pivot.y + s * L * sin }));
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(ends[0].x, ends[0].y);
    ctx.lineTo(ends[1].x, ends[1].y);
    ctx.stroke();
    // Pivot: the emblem's little prism cap.
    ctx.fillStyle = p.ink;
    ctx.beginPath();
    ctx.moveTo(pivot.x - 7, pivot.y + 5);
    ctx.lineTo(pivot.x + 7, pivot.y + 5);
    ctx.lineTo(pivot.x + 3, pivot.y - 7);
    ctx.lineTo(pivot.x - 3, pivot.y - 7);
    ctx.closePath();
    ctx.fill();

    // Hangers and planes.
    const pw = u * 1.22;
    const ph = pw * 0.68;
    const drop = u * 0.5;
    const sway = beam.velocity * 6;
    for (const end of ends) {
      const glow = end.s < 0 ? cycle.glowL : cycle.glowR;
      const top = end.y + drop;
      ctx.strokeStyle = rgba(p.ink, 0.4);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(end.x - pw * 0.36, top);
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(end.x + pw * 0.36, top);
      ctx.stroke();
      ctx.fillStyle = p.ink;
      ctx.beginPath();
      ctx.arc(end.x, end.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      plane(end.s, end.x + (pointer.active ? (pointer.x - 0.5) * 6 : 0), top, pw, ph, glow, sway);
    }
  }

  function step(dt) {
    cycle.t += dt;
    const ease = (v, to, rate) => v + (to - v) * Math.min(1, dt * rate);
    if (cycle.phase === "weigh") {
      // Uncertain: the beam searches back and forth.
      beam.target = Math.sin(cycle.t / 520) * 6 * DEG * Math.max(0.25, 1 - cycle.t / 4200);
      cycle.glowL = ease(cycle.glowL, 0, 0.004);
      cycle.glowR = ease(cycle.glowR, 0, 0.004);
      if (cycle.t > 3600) { cycle.phase = "resolve"; cycle.t = 0; cycle.winner = -cycle.winner; }
    } else if (cycle.phase === "resolve") {
      beam.target = cycle.winner * 8.5 * DEG;
      if (cycle.winner < 0) cycle.glowL = ease(cycle.glowL, 1, 0.004);
      else cycle.glowR = ease(cycle.glowR, 1, 0.004);
      if (cycle.t > 2600) { cycle.phase = "weigh"; cycle.t = 0; }
    }
    // Pointer leans the beam toward the side under the cursor, gently.
    pointer.lean = ease(pointer.lean, pointer.active ? (pointer.x - 0.5) * 2 : 0, 0.003);
    const target = Math.max(-MAX_TILT, Math.min(MAX_TILT, beam.target + pointer.lean * 4.5 * DEG));
    const k = 0.000022;
    const c = 0.0072;
    const steps = Math.max(1, Math.ceil(dt / 8));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const acc = k * (target - beam.angle) - c * beam.velocity;
      beam.velocity += acc * h;
      beam.angle += beam.velocity * h;
    }
  }

  function frame(now) {
    raf = 0;
    const dt = last ? Math.min(48, now - last) : 16;
    last = now;
    step(dt);
    draw(dt);
    schedule();
  }

  function schedule() {
    if (!raf && visible && !document.hidden && !reduce.matches) raf = requestAnimationFrame(frame);
  }

  function calm() {
    // Reduced motion: one level, quiet frame.
    beam.angle = 0;
    beam.velocity = 0;
    cycle.glowL = 0;
    cycle.glowR = 0.55;
    draw(0);
  }

  function restart() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
    if (reduce.matches) calm();
    else schedule();
  }

  hero.addEventListener("pointermove", (e) => {
    const box = canvas.getBoundingClientRect();
    pointer.x = (e.clientX - box.left) / box.width;
    pointer.y = (e.clientY - box.top) / box.height;
    pointer.active = true;
  });
  hero.addEventListener("pointerleave", () => { pointer.active = false; });

  new ResizeObserver(() => { resize(); if (reduce.matches) calm(); }).observe(canvas);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; restart(); }).observe(hero);
  document.addEventListener("visibilitychange", restart);
  document.addEventListener("verdict:theme", () => { readPalette(); if (reduce.matches) calm(); });
  reduce.addEventListener("change", restart);
  if (document.fonts?.ready) document.fonts.ready.then(() => { if (reduce.matches) calm(); });

  resize();
  readPalette();
  restart();
}
