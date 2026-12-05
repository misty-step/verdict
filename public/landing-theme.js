// Runs before the first paint to apply the shared landing + cockpit theme preference ("verdict.theme").
// The control is a compact icon-only button that cycles Auto → Light → Dark → Auto. "Auto" follows the system.
// Legacy <select data-theme-select> controls keep working. No View Transitions: the swap is a plain repaint.
(() => {
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  const key = "verdict.theme";
  const order = ["system", "light", "dark"];
  const label = { system: "Auto", light: "Light", dark: "Dark" };
  let theme = "system";
  try { theme = localStorage.getItem(key) ?? theme; } catch {}
  if (!order.includes(theme)) theme = "system";

  const nextOf = (t) => order[(order.indexOf(t) + 1) % order.length];

  function paint() {
    if (theme === "system") delete root.dataset.theme;
    else root.dataset.theme = theme;
    const dark = theme === "dark" || (theme === "system" && system.matches);
    const colors = [...document.querySelectorAll('meta[name="theme-color"]')];
    if (colors.length) {
      colors[0].removeAttribute("media");
      colors[0].content = dark ? "#10141C" : "#F4F5F6";
      for (const meta of colors.slice(1)) meta.remove();
    }
    for (const select of document.querySelectorAll("[data-theme-select]")) select.value = theme;
    for (const button of document.querySelectorAll("[data-theme-cycle]")) {
      button.dataset.mode = theme === "system" ? "auto" : theme;
      const text = `Theme: ${label[theme]}. Switch to ${label[nextOf(theme)]}.`;
      button.setAttribute("aria-label", text);
      button.title = `Theme: ${label[theme]}`;
    }
  }

  function setTheme(next) {
    theme = order.includes(next) ? next : "system";
    try {
      if (theme === "system") localStorage.removeItem(key);
      else localStorage.setItem(key, theme);
    } catch {}
    paint();
    document.dispatchEvent(new CustomEvent("verdict:theme", { detail: { theme } }));
  }

  paint();
  system.addEventListener("change", paint);
  document.addEventListener("DOMContentLoaded", () => {
    paint();
    for (const select of document.querySelectorAll("[data-theme-select]")) {
      select.addEventListener("change", () => setTheme(select.value));
    }
  });
  // Delegated, so buttons rendered later (the cockpit draws its chrome from script) cycle too.
  document.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-theme-cycle]") : null;
    if (button) setTheme(nextOf(theme));
  });
})();
