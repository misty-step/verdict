// Runs before the first paint to apply the shared workspace and landing preference.
// The 36×36 theme button cycles Auto → Light → Dark → Auto; legacy <select data-theme-select> controls still work.
(() => {
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  const key = "verdict.theme";
  const order = ["system", "light", "dark"];
  const names = { system: "Auto", light: "Light", dark: "Dark" };
  let theme = "system";
  try { theme = localStorage.getItem(key) ?? theme; } catch {}
  if (!order.includes(theme)) theme = "system";

  function paint() {
    if (theme === "system") delete root.dataset.theme;
    else root.dataset.theme = theme;
    root.dataset.themePref = theme;
    const dark = theme === "dark" || (theme === "system" && system.matches);
    root.dataset.resolvedTheme = dark ? "dark" : "light";
    const colors = [...document.querySelectorAll('meta[name="theme-color"]')];
    if (colors.length) {
      colors[0].removeAttribute("media");
      colors[0].content = dark ? "#10141C" : "#F4F5F6";
      for (const meta of colors.slice(1)) meta.remove();
    }
    for (const select of document.querySelectorAll("[data-theme-select]")) select.value = theme;
    const next = order[(order.indexOf(theme) + 1) % order.length];
    for (const button of document.querySelectorAll("[data-theme-cycle]")) {
      button.setAttribute("aria-label", `Theme: ${names[theme]}. Switch to ${names[next]}.`);
      button.title = `Theme: ${names[theme]}`;
    }
    document.dispatchEvent(new CustomEvent("verdict:theme", { detail: { theme, dark } }));
  }

  function setTheme(next) {
    theme = next;
    try {
      if (theme === "system") localStorage.removeItem(key);
      else localStorage.setItem(key, theme);
    } catch {}
    paint();
  }

  paint();
  system.addEventListener("change", paint);
  document.addEventListener("DOMContentLoaded", () => {
    paint();
    for (const select of document.querySelectorAll("[data-theme-select]")) {
      select.addEventListener("change", () => setTheme(select.value));
    }
    for (const button of document.querySelectorAll("[data-theme-cycle]")) {
      button.addEventListener("click", () => setTheme(order[(order.indexOf(theme) + 1) % order.length]));
    }
  });
})();
