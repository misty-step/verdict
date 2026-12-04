// Runs before the first paint to apply the shared workspace and landing preference.
(() => {
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  const key = "verdict.theme";
  let theme = "system";
  try { theme = localStorage.getItem(key) ?? theme; } catch {}
  if (!["light", "dark"].includes(theme)) theme = "system";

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
  });
})();
