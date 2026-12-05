(() => {
  let remaining = 3;
  const sources = new Set([
    "app.js", "app-kit.js", "app-rank.js", "app-analyze.js", "duels.js",
    "landing.js", "landing-theme.js", "landing-components.js",
  ]);
  function report(kind, event) {
    if (remaining <= 0) return;
    remaining -= 1;
    const body = { kind };
    if (event?.filename && event.lineno > 0 && event.colno > 0) {
      try {
        const source = new URL(event.filename);
        const filename = source.pathname.slice(1);
        if (source.origin === location.origin && sources.has(filename)) {
          Object.assign(body, { filename, line: event.lineno, column: event.colno });
        }
      } catch { /* A missing source location is fine. */ }
    }
    fetch("/api/client-error", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), credentials: "omit", keepalive: true,
    }).catch(() => {});
  }
  window.addEventListener("error", (event) => report("error", event));
  window.addEventListener("unhandledrejection", () => report("unhandledrejection"));
})();
