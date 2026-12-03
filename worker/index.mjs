// Cloudflare Worker entry for Verdict. Bindings (wrangler.toml): DB (D1), ASSETS (public/), and vars ENVIRONMENT,
// RELEASE, REQUIRE_ACCESS. All routing lives in src/app.mjs so local dev runs exactly the same code.
import { handle } from "../src/app.mjs";

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
