// Runs before first paint (CSP forbids inline scripts): apply a stored theme override so there is no flash.
// No stored value means "follow the system" (prefers-color-scheme), which the stylesheet handles on its own.
try {
  const t = localStorage.getItem("verdict.theme");
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
} catch {}
