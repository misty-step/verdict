// Cloudflare Worker entry for Verdict. Bindings (wrangler.toml): DB (D1), ASSETS (public/), and vars ENVIRONMENT,
// RELEASE, REQUIRE_ACCESS. All routing lives in src/app.mjs so local dev runs exactly the same code.
//
// Every response, assets included (wrangler.toml sets run_worker_first), leaves through handle() with the CSP from
// src/app.mjs: `img-src 'self' data:` for screenshots and previews, `media-src 'self'` for the self-hosted brand-kit
// motion clips (public/brand-kits/<slug>/motion.mp4). Range requests pass straight through to the ASSETS binding.
import { CSP, handle } from "../src/app.mjs";

export { CSP };

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
