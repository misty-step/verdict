// node --test src/brand-kit-gate.test.mjs — the structural visual-proof gate (anti-bare-text regression).
// Every item in an aesthetic list must carry visual proof: a complete brand_kit (desktop + mobile screenshots, a motion
// clip, colours, typography) or a same-origin image. Bare text in an aesthetic list must fail, in the seed, on import,
// and on disk. The judging API must hand the judging screen the dossier, and the CSP must let it load.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openSync, readFileSync, readSync, closeSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ImportError, VisualProofError, assertVisualProof, brandKitProblems, isAestheticList, parseSource, publicBrandKit, visualProof,
} from "./import.mjs";
import {
  LATE_ITEMS, SEED_LISTS, renderAnthropicHeroCaptureSql, renderBrandKitSql, renderLateItemsSql, renderLatePreviewSql, renderLensQuestionsSql,
  renderSeedSql, seedVisualProofProblems,
} from "./seed.mjs";
import { ACCESS_HEADER, CSP, handle } from "./app.mjs";
import { createEnv } from "./dev-server.mjs";
import * as workerMod from "../worker/index.mjs";
const worker = workerMod.default;

const repo = resolve(fileURLToPath(import.meta.url), "..", "..");
const ORIGIN = "http://verdict.test";
const clone = (v) => JSON.parse(JSON.stringify(v));
const companies = () => SEED_LISTS.lists.find((l) => l.id === "companies");
const goodKit = () => clone(companies().items[0].meta.brand_kit);

function client() {
  const env = createEnv({ dbPath: ":memory:" });
  const call = async (method, path, body, headers = {}) => {
    const h = { ...headers };
    if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await handle(new Request(ORIGIN + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, json, text };
  };
  return { env, get: (p, headers) => call("GET", p, undefined, headers), post: (p, b = {}) => call("POST", p, b), sql: (q, ...a) => env.DB.sqlite.prepare(q).all(...a) };
}

/** The first bytes of a file, to prove it is really the format its name claims. */
function head(file, n = 12) {
  const fd = openSync(file, "r");
  const buf = Buffer.alloc(n);
  readSync(fd, buf, 0, n, 0);
  closeSync(fd);
  return buf;
}

test("aesthetic lists are recognised: Companies (aesthetic lens) and Aesthetic references, never the naming atlas", () => {
  const byId = Object.fromEntries(SEED_LISTS.lists.map((l) => [l.id, isAestheticList(l)]));
  assert.deepEqual(byId, { companies: true, names: false, references: true });
  assert.equal(isAestheticList({ id: "x", title: "Typefaces" }, [{ id: "craft", title: "Craft" }]), false);
  assert.equal(isAestheticList({ id: "x", title: "Typefaces" }, [{ id: "aesthetic", title: "Look" }]), true);
  assert.equal(isAestheticList({ id: "x", title: "Moodboard", visual: true }, []), true);
});

test("the seed passes the gate: every item in every aesthetic list carries visual proof", () => {
  assert.deepEqual(seedVisualProofProblems(), []);
  for (const item of companies().items) assert.equal(visualProof(item.meta).kind, "brand_kit", `${item.id} has a complete brand kit`);
  const refs = SEED_LISTS.lists.find((l) => l.id === "references");
  for (const item of refs.items) {
    // A reference that shares a company's capture (Superlogical) carries the full kit and still has its list preview.
    const shared = LATE_ITEMS.some((l) => l.list === "references" && l.item === item.id && l.kit);
    assert.equal(visualProof(item.meta).kind, shared ? "brand_kit" : "image", `${item.id} has ${shared ? "a brand kit" : "a preview"}`);
    assert.equal(visualProof({ preview: item.meta.preview }).kind, "image", `${item.id} has a same-origin preview`);
  }
});

test("REGRESSION: a bare-text item in an aesthetic list fails the gate, by name", () => {
  const seed = clone(SEED_LISTS);
  seed.lists.find((l) => l.id === "references").items.push({ id: "bare", title: "Just Words", kind: "url", url: "https://example.com", body: "Nice vibes.", meta: { tags: [] } });
  delete seed.lists.find((l) => l.id === "companies").items[0].meta.brand_kit;
  const problems = seedVisualProofProblems(seed);
  assert.deepEqual(problems.map((p) => `${p.list}/${p.id}`), ["companies/flexport", "references/bare"]);
  assert.match(problems[0].problems[0], /bare text/);
  // The naming atlas is not aesthetic: bare text is exactly right there.
  seed.lists.find((l) => l.id === "names").items.push({ id: "plain", title: "plain", kind: "text", body: "", meta: {} });
  assert.equal(seedVisualProofProblems(seed).length, 2);
  assert.throws(() => assertVisualProof({ id: "references", title: "Aesthetic references" }, [{ title: "Just Words", meta: {} }]), (err) => err instanceof VisualProofError && err instanceof ImportError && /Just Words/.test(err.message) && err.offenders.length === 1);
});

test("a brand kit must be complete: screenshots, motion, colours, typography, same-origin only", () => {
  assert.deepEqual(brandKitProblems(goodKit()), []);
  const broken = (mutate) => { const k = goodKit(); mutate(k); return brandKitProblems(k); };
  assert.match(broken((k) => delete k.hero_desktop).join(), /hero_desktop/);
  assert.match(broken((k) => delete k.hero_mobile).join(), /hero_mobile/);
  assert.match(broken((k) => delete k.motion).join(), /motion/);
  assert.match(broken((k) => { k.motion = "/brand-kits/x/hero-desktop.webp"; }).join(), /motion/, "a still is not a motion clip");
  assert.match(broken((k) => { k.hero_desktop = "https://evil.example/x.webp"; }).join(), /hero_desktop/, "off-origin media would break the CSP");
  assert.match(broken((k) => { k.hero_desktop = "/brand-kits/../../etc/passwd.webp"; }).join(), /hero_desktop/);
  assert.match(broken((k) => { k.colors = []; }).join(), /colors/);
  assert.match(broken((k) => { k.colors[0].hex = "red"; }).join(), /#rrggbb/);
  assert.match(broken((k) => { delete k.typography; }).join(), /typography/);
  assert.match(broken((k) => { k.typography.h1 = null; k.typography.h2 = null; }).join(), /display face/);
  assert.match(broken((k) => { k.typography.body = { family: "" }; }).join(), /body face/);
  assert.match(broken((k) => { k.source_url = "javascript:alert(1)"; }).join(), /source_url/);
  assert.deepEqual(broken((k) => { delete k.mid_desktop; }), [], "the mid-page shot is optional");
  // An image alone is proof too, but only same-origin.
  assert.equal(visualProof({ preview: "/media/references/linear.webp" }).kind, "image");
  assert.equal(visualProof({ image: "/media/x/y.png" }).kind, "image");
  assert.equal(visualProof({ preview: "https://cdn.example/x.webp" }).kind, null);
  assert.equal(visualProof({ tags: ["nice"] }).kind, null);
});

test("every referenced visual-proof file exists on disk, non-empty, in the format its name claims", () => {
  for (const list of SEED_LISTS.lists.filter((l) => isAestheticList(l))) {
    for (const item of list.items) {
      const kit = item.meta.brand_kit;
      const files = [...(kit ? [kit.hero_desktop, kit.mid_desktop, kit.hero_mobile, kit.motion, kit.kit] : []), item.meta.preview].filter(Boolean);
      for (const f of files) {
        const path = join(repo, "public", f);
        assert.ok(statSync(path).size > 1000, `${list.id}/${item.id}: ${f} is non-trivial`);
        const magic = head(path);
        if (f.endsWith(".webp")) assert.ok(magic.subarray(0, 4).toString() === "RIFF" && magic.subarray(8, 12).toString() === "WEBP", `${f} is WebP`);
        if (f.endsWith(".mp4")) assert.equal(magic.subarray(4, 8).toString(), "ftyp", `${f} is MP4`);
        if (f.endsWith(".json")) assert.doesNotThrow(() => JSON.parse(readFileSync(path, "utf8")), `${f} is JSON`);
      }
    }
  }
});

test("migrations stay in step with the seed: 0002 frozen, 0003 brand kits frozen, 0004 late previews, 0005 lens questions, 0006 anthropic recapture, 0007 superlogical", () => {
  const read = (f) => readFileSync(join(repo, "migrations", f), "utf8");
  assert.equal(read("0002_seed.sql"), renderSeedSql());
  assert.doesNotMatch(read("0002_seed.sql"), /xai-grok\.webp|brand_kit/, "0002 is exactly what shipped");
  assert.equal(read("0003_company_brand_kits.sql"), renderBrandKitSql());
  assert.match(read("0003_company_brand_kits.sql"), /"captured_at":"2026-12-03T17:46:00\.336Z"/, "0003 keeps its original applied Anthropic timestamp");
  assert.equal(read("0004_reference_previews.sql"), renderLatePreviewSql());
  assert.match(read("0004_reference_previews.sql"), /'\$\.preview', '\/media\/references\/xai-grok\.webp'\) WHERE list_id = 'references' AND id = 'xai-grok'/);
  assert.equal(read("0005_lens_questions.sql"), renderLensQuestionsSql());
  assert.match(read("0005_lens_questions.sql"), /product & business model/i);
  assert.match(read("0005_lens_questions.sql"), /way of working/i);
  assert.equal(read("0006_anthropic_hero_capture.sql"), renderAnthropicHeroCaptureSql());
  assert.match(read("0006_anthropic_hero_capture.sql"), /"captured_at":"2026-12-03T19:47:32\.484Z"/);
  assert.equal(read("0007_add_superlogical.sql"), renderLateItemsSql("0007_add_superlogical.sql"));
  assert.doesNotMatch(read("0002_seed.sql") + read("0003_company_brand_kits.sql"), /superlogical/i, "late items never leak into frozen migrations");
});

test("after migrations 0001..0008, the live database passes the gate too", async () => {
  const c = client();
  assert.deepEqual(c.sql("SELECT name FROM d1_migrations ORDER BY id").map((r) => r.name), [
    "0001_init.sql", "0002_seed.sql", "0003_company_brand_kits.sql", "0004_reference_previews.sql", "0005_lens_questions.sql", "0006_anthropic_hero_capture.sql",
    "0007_add_superlogical.sql", "0008_duels_and_science.sql",
  ]);
  for (const list of (await c.get("/api/lists")).json.lists) {
    const detail = (await c.get(`/api/lists/${list.id}`)).json;
    const offenders = detail.items.filter((it) => !visualProof(it.meta).kind).map((it) => it.id);
    if (isAestheticList(detail.list, detail.lenses)) assert.deepEqual(offenders, [], `${list.id} has no bare-text items`);
  }
});

/** Width × height from a WebP header (VP8, VP8L or VP8X). */
function webpSize(file) {
  const b = readFileSync(file);
  const chunk = b.subarray(12, 16).toString();
  if (chunk === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  if (chunk === "VP8L") { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
  if (chunk === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  throw new Error(`${file}: unknown WebP chunk ${chunk}`);
}

test("Superlogical is in Admired companies AND Aesthetic references with a complete, live-captured brand kit; 0007 is idempotent", async () => {
  const c = client();
  const rows = () => c.sql("SELECT list_id, id, title, url, position, retired, created_at, meta FROM items WHERE id = 'superlogical' ORDER BY list_id");
  const first = rows();
  assert.deepEqual(first.map((r) => r.list_id), ["companies", "references"], "exactly one row in each list");

  const disk = JSON.parse(readFileSync(join(repo, "public", "brand-kits", "superlogical", "kit.json"), "utf8"));
  assert.equal(disk.source.final_url, "https://www.superlogical.com/");
  assert.equal(disk.source.status, 200);
  assert.equal(disk.source.used_fallback, false, "captured from the live brand root, not a fallback");
  for (const row of first) {
    assert.equal(row.title, "Superlogical");
    assert.equal(row.url, "https://www.superlogical.com/");
    const meta = JSON.parse(row.meta);
    const kit = meta.brand_kit;
    assert.deepEqual(brandKitProblems(kit), [], `${row.list_id}: brand kit is complete`);
    assert.equal(visualProof(meta).kind, "brand_kit");
    assert.equal(kit.source_url, "https://www.superlogical.com/");
    assert.equal(kit.captured_at, disk.captured_at, `${row.list_id}: kit metadata matches kit.json`);
    assert.deepEqual(kit.colors, disk.colors.map(({ role, hex, usage }) => ({ role, hex, usage })));
    assert.equal(kit.typography.h1.family, disk.typography.h1.family);
    assert.ok(kit.colors.some((x) => x.role === "background") && kit.colors.some((x) => x.role === "ink-primary"));
    // The media is real: right container, right dimensions, non-trivial size.
    assert.deepEqual(webpSize(join(repo, "public", kit.hero_desktop)), [1440, 900]);
    assert.deepEqual(webpSize(join(repo, "public", kit.mid_desktop)), [1440, 900]);
    assert.deepEqual(webpSize(join(repo, "public", kit.hero_mobile)), [390, 844]);
    for (const f of [kit.hero_desktop, kit.hero_mobile]) assert.ok(statSync(join(repo, "public", f)).size > 10_000, `${f} is a real render, not a blank frame`);
    const mp4 = statSync(join(repo, "public", kit.motion)).size;
    assert.ok(mp4 > 20_000 && mp4 <= 1_000_000, `motion.mp4 is ${mp4} bytes`);
    assert.equal(head(join(repo, "public", kit.motion)).subarray(4, 8).toString(), "ftyp");
  }
  const refMeta = JSON.parse(first[1].meta);
  assert.equal(refMeta.preview, "/media/references/superlogical.webp");
  assert.deepEqual(webpSize(join(repo, "public", refMeta.preview)), [960, 600], "reference preview matches the other references");
  assert.equal(refMeta.provenance, "owner_anchor");

  // The API hands both lists the dossier.
  for (const list of ["companies", "references"]) {
    const item = (await c.get(`/api/lists/${list}`)).json.items.find((it) => it.id === "superlogical");
    assert.ok(item, `${list} lists Superlogical`);
    assert.equal((await c.get(item.meta.brand_kit.hero_desktop)).status, 200);
  }

  // Idempotent: applying 0007 twice more converges on the same single rows and never touches votes.
  const { pair } = (await c.get("/api/lists/companies/lenses/aesthetic/pair")).json;
  await c.post("/api/lists/companies/lenses/aesthetic/votes", { left: pair.left.id, right: pair.right.id, outcome: "left" });
  const votes = c.sql("SELECT * FROM votes");
  const counts = () => c.sql("SELECT list_id, COUNT(*) AS n FROM items GROUP BY list_id ORDER BY list_id").map((r) => [r.list_id, r.n]);
  const before = counts();
  assert.deepEqual(before, [["companies", 10], ["names", 32], ["references", 19]]);
  const sql = readFileSync(join(repo, "migrations", "0007_add_superlogical.sql"), "utf8");
  c.env.DB.sqlite.exec(sql);
  c.env.DB.sqlite.exec(sql);
  assert.deepEqual(rows(), first, "same rows, same positions, same meta");
  assert.deepEqual(counts(), before, "no duplicates");
  assert.deepEqual(c.sql("SELECT * FROM votes"), votes);
  // A retired or edited row is brought back in line on its meta but keeps its retirement and place.
  c.env.DB.sqlite.exec("UPDATE items SET retired = 1, meta = '{}' WHERE list_id = 'companies' AND id = 'superlogical'");
  c.env.DB.sqlite.exec(sql);
  const healed = c.sql("SELECT retired, position, meta FROM items WHERE list_id = 'companies' AND id = 'superlogical'")[0];
  assert.equal(healed.retired, 1);
  assert.equal(healed.position, first[0].position);
  assert.equal(healed.meta, first[0].meta);
});

test("import refuses bare text into an aesthetic list, writes nothing, and names the offenders", async () => {
  const c = client();
  const before = c.sql("SELECT COUNT(*) AS n FROM items")[0].n;
  const bare = await c.post("/api/lists/import", { text: "- **[Stripe](https://stripe.com)** — editorial craft", list: "references" });
  assert.equal(bare.status, 400);
  assert.match(bare.json.error, /aesthetic list.*visual proof.*Stripe/s);
  assert.equal(bare.json.offenders[0].title, "Stripe");
  // Re-importing the companies source would wipe the kits: refused, not silently degraded.
  const resync = await c.post("/api/lists/import", { text: readFileSync(join(repo, "testdata", "companies.md"), "utf8"), list: "companies" });
  assert.equal(resync.status, 400);
  // A new list with an aesthetic lens is held to the same rule.
  const fresh = await c.post("/api/lists/import", { text: "- one\n- two", title: "Logos", lens: { title: "Aesthetic", question: "Which looks better?" } });
  assert.equal(fresh.status, 400);
  assert.equal(c.sql("SELECT COUNT(*) AS n FROM items")[0].n, before, "nothing was written");
  assert.equal((await c.get("/api/lists")).json.lists.length, 3);

  // With visual proof it goes through: an image, or a complete brand kit carried by a JSON import.
  const withImage = await c.post("/api/lists/import", { text: JSON.stringify([{ id: "linear-2", title: "Linear again", url: "https://linear.app", meta: { preview: "/media/references/linear.webp" } }]), list: "references" });
  assert.equal(withImage.status, 201, withImage.text);
  const kitItem = { id: "flexport-2", title: "Flexport twin", url: "https://www.flexport.com/", meta: { brand_kit: goodKit() } };
  assert.equal(parseSource(JSON.stringify([kitItem])).items[0].meta.brand_kit.motion, goodKit().motion, "a complete kit survives parsing");
  const withKit = await c.post("/api/lists/import", { text: JSON.stringify([kitItem]), list: "companies" });
  assert.equal(withKit.status, 201, withKit.text);
  const broken = clone(kitItem);
  delete broken.meta.brand_kit.motion;
  assert.equal(parseSource(JSON.stringify([broken])).items[0].meta.brand_kit, undefined, "an incomplete kit is dropped");
  assert.equal((await c.post("/api/lists/import", { text: JSON.stringify([{ ...broken, id: "flexport-3" }]), list: "companies" })).status, 400);
  // Non-aesthetic lists are untouched by the gate.
  assert.equal((await c.post("/api/lists/import", { text: "- one\n- two", title: "Plain names" })).status, 201);
});

test("the judging API hands both cards their dossier: media, palette and type, never a rating", async () => {
  const c = client();
  const seen = new Set();
  let skip = "";
  for (let i = 0; i < 60 && seen.size < 10; i++) {
    const { pair } = (await c.get(`/api/lists/companies/lenses/aesthetic/pair?salt=${i}${skip}`)).json;
    for (const card of [pair.left, pair.right]) {
      seen.add(card.id);
      const kit = card.brandKit;
      assert.ok(kit, `${card.id} carries a dossier`);
      for (const k of ["hero", "motion", "mid", "mobile"]) assert.match(kit.media[k], new RegExp(`^/brand-kits/${card.id}/[a-z-]+\\.(webp|mp4)$`));
      assert.match(kit.site, /^https:\/\//);
      assert.ok(kit.colors.length >= 2 && kit.colors.every((x) => /^#[0-9a-f]{6}$/.test(x.hex) && x.role));
      assert.ok(kit.type.display.family && kit.type.body.family);
      // Whole words: a captured sample like "local development" contains "elo" and is not a rating.
      assert.ok(!/\b(rating|rank|elo)\b/i.test(JSON.stringify(card)), "blind");
    }
    skip = `&skip=${pair.left.id}~${pair.right.id}`;
  }
  assert.equal(seen.size, 10, "all ten companies reachable");
  assert.ok(seen.has("superlogical"));
  const ref = (await c.get("/api/lists/references/lenses/editorial/pair")).json.pair;
  assert.ok(ref.left.preview && ref.right.preview);
  for (const card of [ref.left, ref.right]) assert.equal(card.brandKit === null, card.id !== "superlogical", `${card.id}: only shared-capture references carry a kit`);
  assert.equal(publicBrandKit({ ...goodKit(), motion: null }), null, "an incomplete kit never reaches the screen");
});

test("CSP allows self-hosted screenshots (img-src 'self' data:) and motion clips (media-src 'self'), in the Worker too", async () => {
  assert.deepEqual(Object.keys(workerMod), ["default"], "worker entrypoint must only export default for workerd");
  assert.match(CSP, /(^|; )img-src 'self' data:(;|$)/);
  assert.match(CSP, /(^|; )media-src 'self'(;|$)/);
  assert.match(CSP, /(^|; )default-src 'self'(;|$)/);
  const env = createEnv({ dbPath: ":memory:" });
  const res = await worker.fetch(new Request(`${ORIGIN}/brand-kits/warp/motion.mp4`, { headers: { Range: "bytes=0-1023" } }), env);
  assert.equal(res.status, 206, "video byte ranges pass through");
  assert.equal(res.headers.get("Content-Type"), "video/mp4");
  assert.equal(res.headers.get("Content-Range"), `bytes 0-1023/${statSync(join(repo, "public", "brand-kits", "warp", "motion.mp4")).size}`);
  assert.equal(res.headers.get("Content-Security-Policy"), CSP);
  assert.equal((await res.arrayBuffer()).byteLength, 1024);
  const img = await worker.fetch(new Request(`${ORIGIN}/brand-kits/warp/hero-mobile.webp`), env);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("Content-Type"), "image/webp");
  const api = await worker.fetch(new Request(`${ORIGIN}/api/session`, { headers: { [ACCESS_HEADER]: "a@b.c" } }), env);
  assert.equal(api.headers.get("Content-Security-Policy"), CSP);
});
