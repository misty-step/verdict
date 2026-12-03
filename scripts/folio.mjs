#!/usr/bin/env node
// Active Folio compiler: intent/NN-*.md (Atomic Intent Units) -> PRODUCT.md, plus the design/tokens.json contract.
// Zero dependencies (Node >= 22). `build` rewrites PRODUCT.md; `check` exits 1 on any drift or broken contract.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export class FolioError extends Error {}

const UNIT_FILE = /^\d{2}-[a-z0-9-]+\.md$/;
const UNIT_ID = /^[A-Z]{2,8}$/;
const CRITERION = /^- \[([A-Z]{2,8})-(\d+)\]/;
const REFERENCE = /\[([A-Z]{2,8})-(\d+)\]/g;

/** Lines outside fenced code blocks, with their 1-based line numbers. */
function proseLines(body) {
  let fenced = false;
  return body.split("\n").flatMap((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return []; }
    return fenced ? [] : [[line, i + 1]];
  });
}

export function parseUnit(file, text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) throw new FolioError(`${file}: must open with --- front matter ---`);
  const meta = {};
  for (const line of m[1].split("\n")) {
    const kv = /^(id|title): (.+)$/.exec(line);
    if (!kv) throw new FolioError(`${file}: front matter allows only "id: …" and "title: …" lines`);
    if (kv[1] in meta) throw new FolioError(`${file}: duplicate front matter key ${kv[1]}`);
    meta[kv[1]] = kv[2].trim();
  }
  if (!UNIT_ID.test(meta.id ?? "")) throw new FolioError(`${file}: id must be 2-8 capital letters`);
  if (!meta.title) throw new FolioError(`${file}: title is required`);
  const body = text.slice(m[0].length).trim();
  const criteria = [];
  for (const [line, n] of proseLines(body)) {
    if (/^#{1,2} /.test(line)) throw new FolioError(`${file}:${n}: use ### or deeper; the compiler owns # and ##`);
    const c = CRITERION.exec(line);
    if (!c) continue;
    if (c[1] !== meta.id) throw new FolioError(`${file}:${n}: criterion [${c[1]}-${c[2]}] must use this unit's id ${meta.id}`);
    criteria.push(Number(c[2]));
  }
  criteria.forEach((num, i) => {
    if (num !== i + 1) throw new FolioError(`${file}: criteria must number ${meta.id}-1, ${meta.id}-2, … without gaps (found ${meta.id}-${num} at position ${i + 1})`);
  });
  return { file, id: meta.id, title: meta.title, body, criteria: criteria.length };
}

/**
 * Every [PREFIX-N] in prose must name a known criterion: the prefix must be a known id (a typo such as [JUDG-2]
 * fails as surely as [PAIR-99]) and N must exist under it.
 */
function checkReferences(file, text, known) {
  for (const [line, n] of proseLines(text)) {
    for (const [ref, id, num] of line.matchAll(REFERENCE)) {
      if (!known.has(id)) {
        throw new FolioError(`${file}:${n}: reference ${ref} names no unit (known: ${[...known.keys()].join(", ")})`);
      }
      if (Number(num) < 1 || Number(num) > known.get(id)) {
        throw new FolioError(`${file}:${n}: reference ${ref} does not exist`);
      }
    }
  }
}

/** DESIGN.md numbers its own acceptance criteria [DSN-1], [DSN-2], … without gaps; returns how many. */
export const DESIGN_ID = "DSN";
export function designCriteria(text) {
  const nums = [];
  for (const [line, n] of proseLines(text)) {
    const c = CRITERION.exec(line);
    if (!c) continue;
    if (c[1] !== DESIGN_ID) throw new FolioError(`DESIGN.md:${n}: criterion [${c[1]}-${c[2]}] must use DESIGN.md's id ${DESIGN_ID}`);
    nums.push(Number(c[2]));
  }
  nums.forEach((num, i) => {
    if (num !== i + 1) throw new FolioError(`DESIGN.md: criteria must number ${DESIGN_ID}-1, ${DESIGN_ID}-2, … without gaps (found ${DESIGN_ID}-${num} at position ${i + 1})`);
  });
  return nums.length;
}

export function loadUnits(root) {
  const dir = join(root, "intent");
  const files = readdirSync(dir).filter((f) => f !== "README.md").sort();
  const stray = files.filter((f) => !UNIT_FILE.test(f));
  if (stray.length) throw new FolioError(`intent/: unexpected file(s) ${stray.join(", ")} (units are NN-slug.md)`);
  if (!files.length) throw new FolioError("intent/: no units");
  const units = files.map((f) => parseUnit(`intent/${f}`, readFileSync(join(dir, f), "utf8")));
  const seen = new Map();
  for (const u of units) {
    if (seen.has(u.id)) throw new FolioError(`${u.file}: id ${u.id} already used by ${seen.get(u.id)}`);
    seen.set(u.id, u.file);
  }
  const known = criteriaById(units);
  for (const u of units) checkReferences(u.file, u.body, known);
  return units;
}

const criteriaById = (units) => new Map(units.map((u) => [u.id, u.criteria]));

/** GitHub's heading anchor. */
const anchor = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s/g, "-");

export function compile(units) {
  const total = units.reduce((s, u) => s + u.criteria, 0);
  const out = [
    "# Verdict — PRODUCT",
    "",
    "> Active Folio, part 1 of 2: what Verdict promises. `DESIGN.md` is part 2: how it looks, moves and feels.",
    "> Compiled from the Atomic Intent Units in [`intent/`](intent/) by `node scripts/folio.mjs build`. Do not edit",
    "> this file by hand; edit a unit and rebuild. Code that disagrees with the Folio is a bug in the code, or a Folio",
    "> change that has not been written yet.",
    "",
    `${units.length} units · ${total} acceptance criteria`,
    "",
    "## Contents",
    "",
    ...units.map((u, i) => `${i + 1}. [${u.title}](#${anchor(`${i + 1}. ${u.title}`)}) · \`${u.id}\` · ${u.criteria} criteria`),
  ];
  units.forEach((u, i) => {
    out.push("", "---", "", `## ${i + 1}. ${u.title}`, "", `<sub>\`${u.id}\` · source: [\`${u.file}\`](${u.file})</sub>`, "", u.body);
  });
  return out.join("\n") + "\n";
}

// ---- design/tokens.json contract (DESIGN.md §2) ----

function luminance(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new FolioError(`design/tokens.json: ${JSON.stringify(hex)} is not a #rrggbb colour`);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** [foreground, background, minimum ratio]: text pairs need 4.5:1 (WCAG 1.4.3), focus and selection 3:1 (1.4.11). */
export const CONTRAST_PAIRS = [
  ...["ink", "muted", "accent", "note", "danger"].flatMap((fg) => [[fg, "canvas", 4.5], [fg, "surface", 4.5]]),
  ["onAccent", "accent", 4.5],
  ["focus", "canvas", 3], ["focus", "surface", 3],
];

/** A CSS pixel length, validated whole before any number is read from it: "48%" and "48px-invalid" both fail. */
const PX_LENGTH = /^\d+(\.\d+)?px$/;

export function checkTokens(tokens) {
  const problems = [];
  for (const theme of ["light", "dark"]) {
    const palette = tokens?.color?.[theme];
    if (!palette) { problems.push(`color.${theme} is missing`); continue; }
    for (const [fg, bg, min] of CONTRAST_PAIRS) {
      if (!palette[fg] || !palette[bg]) { problems.push(`color.${theme}.${palette[fg] ? bg : fg} is missing`); continue; }
      const ratio = contrast(palette[fg], palette[bg]);
      if (ratio < min) problems.push(`${theme}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
    }
  }
  const raw = tokens?.layout?.touchTarget;
  if (typeof raw !== "string" || !PX_LENGTH.test(raw)) {
    problems.push(`layout.touchTarget must be a CSS pixel length such as "48px" (got ${JSON.stringify(raw)})`);
  } else if (Number.parseFloat(raw) < 44) {
    problems.push(`layout.touchTarget must be at least 44px (got ${raw})`);
  }
  return problems;
}

export function check(root) {
  const problems = [];
  try {
    const units = loadUnits(root);
    const expected = compile(units);
    let design = "";
    try { design = readFileSync(join(root, "DESIGN.md"), "utf8"); } catch { problems.push("DESIGN.md is missing"); }
    const known = criteriaById(units);
    if (known.has(DESIGN_ID)) throw new FolioError(`intent/: unit id ${DESIGN_ID} is reserved for DESIGN.md's own criteria`);
    known.set(DESIGN_ID, designCriteria(design));
    checkReferences("DESIGN.md", design, known);
    let actual = "";
    try { actual = readFileSync(join(root, "PRODUCT.md"), "utf8"); } catch {}
    if (actual !== expected) problems.push("PRODUCT.md is stale: run `node scripts/folio.mjs build` and commit it");
  } catch (err) {
    if (!(err instanceof FolioError)) throw err;
    problems.push(err.message);
  }
  try {
    problems.push(...checkTokens(JSON.parse(readFileSync(join(root, "design", "tokens.json"), "utf8"))).map((p) => `design/tokens.json: ${p}`));
  } catch (err) {
    if (err instanceof FolioError) problems.push(err.message);
    else problems.push(`design/tokens.json: ${err.code === "ENOENT" ? "missing" : "not valid JSON"}`);
  }
  return problems;
}

function main([cmd, rootArg]) {
  const root = resolve(rootArg ?? join(fileURLToPath(import.meta.url), "..", ".."));
  if (cmd === "build") {
    const units = loadUnits(root);
    writeFileSync(join(root, "PRODUCT.md"), compile(units));
    console.log(`PRODUCT.md: ${units.length} units, ${units.reduce((s, u) => s + u.criteria, 0)} acceptance criteria`);
    return 0;
  }
  if (cmd === "check") {
    const problems = check(root);
    for (const p of problems) console.error(`folio: ${p}`);
    if (!problems.length) console.log("folio: PRODUCT.md matches intent/; design/tokens.json meets its contract");
    return problems.length ? 1 : 0;
  }
  console.error("usage: node scripts/folio.mjs build|check [repo-root]");
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (err) {
    if (!(err instanceof FolioError)) throw err;
    console.error(`folio: ${err.message}`);
    process.exitCode = 1;
  }
}
