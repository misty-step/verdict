#!/usr/bin/env node
// Seed lists for Verdict.
//   node scripts/seed.mjs extract [taste-dir]   read supercortex taste/ → seed/lists.json + reference previews
//   node scripts/seed.mjs kits                  public/brand-kits/<slug>/kit.json → meta.brand_kit in seed/lists.json
//                                               (companies, plus LATE_ITEMS in other lists, which also get a preview)
//   node scripts/seed.mjs build                 seed/lists.json → seed/seed.sql + migrations/0002_seed.sql
//                                               + migrations/0003_company_brand_kits.sql
//                                               + migrations/0004_reference_previews.sql
//                                               + migrations/0005_lens_questions.sql
//                                               + migrations/0006_anthropic_hero_capture.sql
//                                               + one migration per LATE_ITEMS group (0007_add_superlogical.sql)
//                                               (refuses when an aesthetic list holds a bare-text item)
//   node scripts/seed.mjs check                 exit 1 if the SQL files drift from seed/lists.json
// Only taste/companies.md, taste/names.md and taste/references/ are read. Nothing else from supercortex is seeded.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const SEED_JSON = join(root, "seed", "lists.json");
const SQL_FILES = [join(root, "seed", "seed.sql"), join(root, "migrations", "0002_seed.sql")];
const KIT_SQL = join(root, "migrations", "0003_company_brand_kits.sql");
const PREVIEW_SQL = join(root, "migrations", "0004_reference_previews.sql");
const LENS_SQL = join(root, "migrations", "0005_lens_questions.sql");
const ANTHROPIC_KIT_SQL = join(root, "migrations", "0006_anthropic_hero_capture.sql");
const KITS = join(root, "public", "brand-kits");
const KIT_MEDIA = { hero_desktop: "hero-desktop.webp", mid_desktop: "mid-desktop.webp", hero_mobile: "hero-mobile.webp", motion: "motion.mp4" };
const CREATED_AT = "2026-12-03T00:00:00.000Z";

const clip = (t, max = 600) => {
  const s = String(t).replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const stop = cut.lastIndexOf(". ");
  return stop > max * 0.6 ? cut.slice(0, stop + 1) : `${cut.trimEnd()}…`;
};
const unmd = (s) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\*([^*]+)\*/g, "$1").replace(/`([^`]+)`/g, "$1").trim();

function companies(taste) {
  const md = readFileSync(join(taste, "companies.md"), "utf8");
  const items = [];
  for (const line of md.split("\n")) {
    const m = /^- \*\*(.+?)\*\* — (.+)$/.exec(line);
    if (!m || !m[1].includes("](")) continue;
    const [head, body] = [m[1], unmd(m[2])];
    const links = [...head.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)];
    const group = /^([^([]+?)\s*\(/.exec(head)?.[1];
    if (group && links.length > 1) {
      // "Frontier Labs (Anthropic, OpenAI, Google DeepMind)": one item per lab, each keeping the group's description.
      for (const [, title, url] of links) {
        const singular = body.replace(/^Three places to watch/, "A place to watch").replace(/\btheir evaluations\b/, "its evaluations");
        items.push({ title, url, body: singular === body ? `One of the ${group}. ${body}` : singular, meta: { group } });
      }
    } else {
      items.push({ title: links[0][1], url: links[0][2], body, meta: {} });
    }
  }
  const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return {
    id: "companies",
    title: "Admired companies",
    description: "Teams whose craft, product model or way of working is worth studying. An editorial reference list, not a ranking.",
    source: "supercortex taste/companies.md",
    lenses: [
      { id: "aesthetic", title: "Aesthetic craft", question: "Which company's aesthetic craft — typography, visual restraint, motion, and surface polish — would you rather study?" },
      { id: "product", title: "Product model", question: "Which company's product & business model — what they build, how value compounds, and how they win customers — do you admire more?" },
      { id: "work", title: "Way of working", question: "Which company's way of working — org craft, engineering velocity, team size, and operating culture — do you admire more?" },
    ],
    items: items.map((it) => ({ id: slug(it.title), title: it.title, kind: "url", url: it.url, body: clip(it.body), meta: it.meta })),
  };
}

// Curated standouts from the Naming Atlas: the Top 15 engine standouts (minus `chimera`, which is claimed), plus the
// most evocative unclaimed names from the ten veins. Hooks and veins come from the atlas tables verbatim.
const NAME_PICKS = [
  "castra", "athanor", "homeostat", "ur", "quipu", "hypogeum", "siphonophore", "thran", "ziggurat", "auriga", "rubedo",
  "undying", "groma", "remora", "eridu", "bulla", "ostracon", "ecdysis", "nudibranch", "stomatopod", "copal",
  "lagerstatte", "weatherlight", "thamus", "compline", "anamnesis", "flyball", "fata-morgana", "parhelion", "derinkuyu",
  "testudo", "lethe",
];

function names(taste) {
  const md = readFileSync(join(taste, "names.md"), "utf8");
  const claimed = /## Currently Claimed[\s\S]*?\n---/.exec(md)[0];
  const atlas = new Map();
  let vein = null;
  for (const line of md.split("\n")) {
    const h = /^### (V\d+) · (.+)$/.exec(line);
    if (h) { vein = { code: h[1], name: h[2].trim() }; continue; }
    if (/^## /.test(line)) vein = null;
    const row = /^\| `([a-z-]+)` \| (.+?) \| (.+?) \|$/.exec(line);
    if (vein && row && !atlas.has(row[1])) atlas.set(row[1], { hook: unmd(row[2]), fit: unmd(row[3]), vein });
  }
  const seeds = /## Raw Sparks[\s\S]*?\n---/.exec(md)[0];
  for (const line of seeds.split("\n")) {
    const row = /^\| `([a-z-]+)` \| (.+?) \| (.+?) \|$/.exec(line);
    if (row && !atlas.has(row[1])) atlas.set(row[1], { hook: unmd(row[2]), fit: unmd(row[3]), vein: { code: "Seed", name: "Raw sparks" } });
  }
  const items = NAME_PICKS.map((name) => {
    const entry = atlas.get(name);
    if (!entry) throw new Error(`names.md: no atlas row for ${name}`);
    if (new RegExp(`\`${name}\``).test(claimed)) throw new Error(`names.md: ${name} is already claimed`);
    return {
      id: name,
      title: name,
      kind: "text",
      url: null,
      body: clip(entry.hook),
      meta: { origin: `${entry.vein.code} · ${entry.vein.name}`, fit: entry.fit },
    };
  });
  return {
    id: "names",
    title: "Misty Step naming atlas",
    description: "Unclaimed standout names from the Naming Atlas, each with its origin vein.",
    source: "supercortex taste/names.md",
    lenses: [
      { id: "product-name", title: "Flagship product", question: "Which name carries more authority and staying power for a flagship software product?" },
      { id: "systems-tool", title: "Systems tool", question: "Which name fits a sharp developer CLI or agent infrastructure engine better?" },
      { id: "memorable", title: "Memorable", question: "Which name is easier to pronounce, spell, and remember after hearing it aloud?" },
    ],
    items,
  };
}

function references(taste) {
  const dir = join(taste, "references");
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
  const media = join(root, "public", "media", "references");
  mkdirSync(media, { recursive: true });
  const items = index.items.map((ref) => {
    const asset = ref.assets?.desktop ?? ref.assets?.image ?? null;
    let preview = null;
    const name = `${ref.id}.webp`;
    if (asset && existsSync(join(dir, asset))) {
      copyFileSync(join(dir, asset), join(media, name));
      preview = `/media/references/${name}`;
    } else if (existsSync(join(media, name))) {
      preview = `/media/references/${name}`; // captured here after the fact (see LATE_PREVIEWS in src/seed.mjs)
    }
    const meta = { tags: ref.tags ?? [], status: ref.status ?? "", provenance: ref.provenance ?? "" };
    if (preview) meta.preview = preview;
    return { id: ref.id, title: ref.title, kind: "url", url: ref.url, body: clip(ref.note ?? ""), meta };
  });
  return {
    id: "references",
    title: "Aesthetic references",
    description: "The owner's aesthetic reference set: favourites, live surfaces and scout suggestions, with captured previews.",
    source: "supercortex taste/references/index.json",
    lenses: [
      { id: "editorial", title: "Editorial restraint", question: "Which reference achieves stronger editorial restraint — hierarchy, whitespace, and quiet typographic clarity?" },
      { id: "density", title: "Information density", question: "Which reference handles rich operational information density without clutter or fatigue?" },
      { id: "warmth", title: "Warmth", question: "Which reference feels warmer, calmer, and more timeless — like a well-made physical instrument?" },
    ],
    items,
  };
}

/** The compact, UI-facing summary of a captured kit.json that lives in the item's meta.brand_kit. */
function brandKit(slug) {
  const file = join(KITS, slug, "kit.json");
  if (!existsSync(file)) return null;
  const kit = JSON.parse(readFileSync(file, "utf8"));
  const media = Object.entries(KIT_MEDIA).filter(([, f]) => existsSync(join(KITS, slug, f)) && statSync(join(KITS, slug, f)).size > 0);
  if (media.length !== Object.keys(KIT_MEDIA).length) return null; // gated or partial capture: leave the item unchanged
  const type = (t) => t && {
    family: t.family, stack: t.stack, weight: t.weight, size_px: t.size_px, line_height_px: t.line_height_px,
    letter_spacing: t.letter_spacing, text_transform: t.text_transform, sample: t.sample,
  };
  return {
    version: 1,
    kit: `/brand-kits/${slug}/kit.json`,
    captured_at: kit.captured_at,
    source_url: kit.source.final_url,
    used_fallback: kit.source.used_fallback,
    capture_note: kit.capture_note ?? null,
    theme: kit.theme,
    ...Object.fromEntries(media.map(([k, f]) => [k, `/brand-kits/${slug}/${f}`])),
    colors: kit.colors.map(({ role, hex, usage }) => ({ role, hex, usage })),
    typography: Object.fromEntries(["h1", "h2", "body", "code"].map((k) => [k, type(kit.typography?.[k]) ?? null])),
  };
}

/** A 960×600 WebP list preview (the size every reference preview uses), derived from a captured kit's desktop hero. */
function previewFromKit(slug, id) {
  const name = `${id}.webp`;
  const out = join(root, "public", "media", "references", name);
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", join(KITS, slug, KIT_MEDIA.hero_desktop),
    "-vf", "scale=960:600:flags=lanczos", "-c:v", "libwebp", "-quality", "82", "-compression_level", "6", out]);
  return `/media/references/${name}`;
}

async function kits() {
  const { LATE_ITEMS } = await import("../src/seed.mjs");
  const seed = JSON.parse(readFileSync(SEED_JSON, "utf8"));
  const companies = seed.lists.find((l) => l.id === "companies");
  for (const item of companies.items) {
    const kit = brandKit(item.id);
    if (kit) item.meta = { ...item.meta, brand_kit: kit };
    console.log(`${item.id}: ${kit ? `brand kit (${kit.colors.length} colours)` : "no complete brand kit; unchanged"}`);
  }
  // Late items in other lists that share a company's capture (e.g. references/superlogical): kit plus list preview.
  for (const late of LATE_ITEMS.filter((l) => l.list !== "companies" && l.kit)) {
    const item = seed.lists.find((l) => l.id === late.list)?.items.find((it) => it.id === late.item);
    const kit = item && brandKit(late.kit);
    if (kit) {
      const preview = item.meta?.preview === kit.hero_desktop ? kit.hero_desktop : previewFromKit(late.kit, item.id);
      item.meta = { ...item.meta, preview, brand_kit: kit };
    }
    console.log(`${late.list}/${late.item}: ${kit ? `brand kit (${kit.colors.length} colours) + preview` : "no complete brand kit; unchanged"}`);
  }
  writeFileSync(SEED_JSON, JSON.stringify(seed, null, 2) + "\n");
}

async function build() {
  const {
    renderSeedSql, renderBrandKitSql, renderLatePreviewSql, renderLensQuestionsSql, renderAnthropicHeroCaptureSql, renderLateItemsSql,
    seedVisualProofProblems, LATE_ITEMS,
  } = await import("../src/seed.mjs");
  const seed = JSON.parse(readFileSync(SEED_JSON, "utf8"));
  const bare = seedVisualProofProblems(seed);
  if (bare.length) {
    for (const b of bare) console.error(`seed: ${b.list}/${b.id} (${b.title}) has no visual proof: ${b.problems.join("; ")}`);
    throw new Error("seed: every item in an aesthetic list needs a brand_kit or a same-origin image");
  }
  return [
    ...SQL_FILES.map((f) => [f, renderSeedSql(seed)]),
    [KIT_SQL, renderBrandKitSql(seed)],
    [PREVIEW_SQL, renderLatePreviewSql(seed)],
    [LENS_SQL, renderLensQuestionsSql(seed)],
    [ANTHROPIC_KIT_SQL, renderAnthropicHeroCaptureSql(seed)],
    ...[...new Set(LATE_ITEMS.map((l) => l.migration))].map((m) => [join(root, "migrations", m), renderLateItemsSql(m, seed)]),
  ];
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "extract") {
  const source = arg ?? (process.env.SUPERCORTEX_REF && join(process.env.SUPERCORTEX_REF, "taste"));
  if (!source) throw new Error("Supply a taste directory or set SUPERCORTEX_REF.");
  const taste = resolve(source);
  const seed = { version: 1, createdAt: CREATED_AT, lists: [companies(taste), names(taste), references(taste)] };
  mkdirSync(join(root, "seed"), { recursive: true });
  writeFileSync(SEED_JSON, JSON.stringify(seed, null, 2) + "\n");
  for (const l of seed.lists) console.log(`${l.id}: ${l.items.length} items, ${l.lenses.length} lenses`);
} else if (cmd === "kits") {
  await kits();
} else if (cmd === "build") {
  const out = await build();
  for (const [f, sql] of out) writeFileSync(f, sql);
  console.log(`wrote ${out.map(([f]) => f.slice(root.length + 1)).join(", ")}`);
} else if (cmd === "check") {
  const stale = (await build()).filter(([f, sql]) => !existsSync(f) || readFileSync(f, "utf8") !== sql).map(([f]) => f);
  for (const f of stale) console.error(`seed: ${f.slice(root.length + 1)} is stale; run \`node scripts/seed.mjs build\``);
  process.exitCode = stale.length ? 1 : 0;
} else {
  console.error("usage: node scripts/seed.mjs extract [taste-dir] | kits | build | check");
  process.exitCode = 2;
}
