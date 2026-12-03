// node --test scripts/folio.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, checkTokens, compile, loadUnits, parseUnit, FolioError } from "./folio.mjs";

const repo = resolve(fileURLToPath(import.meta.url), "..", "..");

/** A scratch copy of the Folio sources, so tests can break it freely. */
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "folio-"));
  for (const p of ["intent", "design", "PRODUCT.md", "DESIGN.md"]) cpSync(join(repo, p), join(dir, p), { recursive: true });
  return dir;
}

test("the committed Folio passes check", () => {
  assert.deepEqual(check(repo), []);
});

test("compile is deterministic and every criterion appears verbatim in PRODUCT.md", () => {
  const units = loadUnits(repo);
  const out = compile(units);
  assert.equal(compile(loadUnits(repo)), out);
  for (const u of units) {
    for (let n = 1; n <= u.criteria; n++) assert.ok(out.includes(`- [${u.id}-${n}]`), `${u.id}-${n} missing`);
  }
});

test("check reports a stale PRODUCT.md after a unit changes", () => {
  const dir = scratch();
  appendFileSync(join(dir, "intent", "00-verdict.md"), "\nOne more sentence.\n");
  assert.match(check(dir).join("\n"), /PRODUCT\.md is stale/);
});

test("check reports a hand edit to PRODUCT.md", () => {
  const dir = scratch();
  writeFileSync(join(dir, "PRODUCT.md"), readFileSync(join(dir, "PRODUCT.md"), "utf8").replace("Verdict", "Verdikt"));
  assert.match(check(dir).join("\n"), /PRODUCT\.md is stale/);
});

test("a criterion must use its own unit id and number without gaps", () => {
  const head = "---\nid: PAIR\ntitle: Pairing\n---\n\n";
  assert.throws(() => parseUnit("x.md", `${head}- [LOG-1] wrong prefix\n`), /must use this unit's id PAIR/);
  assert.throws(() => parseUnit("x.md", `${head}- [PAIR-1] a\n- [PAIR-3] c\n`), /without gaps/);
  assert.equal(parseUnit("x.md", `${head}- [PAIR-1] a\n- [PAIR-2] b\n`).criteria, 2);
});

test("criterion-like lines inside code fences are ignored", () => {
  const unit = parseUnit("x.md", "---\nid: LOG\ntitle: Log\n---\n\n```text\n- [LOG-9] example\n## not a heading\n```\n- [LOG-1] real\n");
  assert.equal(unit.criteria, 1);
});

test("units reject compiler-owned headings and unknown front matter", () => {
  assert.throws(() => parseUnit("x.md", "---\nid: LOG\ntitle: Log\n---\n\n## Mine\n"), /use ### or deeper/);
  assert.throws(() => parseUnit("x.md", "---\nid: LOG\ntitle: Log\nowner: me\n---\n"), FolioError);
  assert.throws(() => parseUnit("x.md", "no front matter"), /front matter/);
});

test("duplicate ids, stray files and dangling references fail the load", () => {
  let dir = scratch();
  writeFileSync(join(dir, "intent", "99-dup.md"), "---\nid: CORE\ntitle: Again\n---\n");
  assert.throws(() => loadUnits(dir), /already used/);

  dir = scratch();
  writeFileSync(join(dir, "intent", "notes.md"), "scratch");
  assert.throws(() => loadUnits(dir), /unexpected file/);

  dir = scratch();
  appendFileSync(join(dir, "intent", "00-verdict.md"), "\nSee [PAIR-99].\n");
  assert.throws(() => loadUnits(dir), /\[PAIR-99\] does not exist/);
});

test("DESIGN.md may only cite criteria that exist", () => {
  const dir = scratch();
  appendFileSync(join(dir, "DESIGN.md"), "\nSee [JUDGE-42].\n");
  assert.match(check(dir).join("\n"), /DESIGN\.md:\d+: reference \[JUDGE-42\] does not exist/);
});

test("the tokens contract catches weak contrast and small touch targets", () => {
  const tokens = JSON.parse(readFileSync(join(repo, "design", "tokens.json"), "utf8"));
  assert.deepEqual(checkTokens(tokens), []);
  const weak = structuredClone(tokens);
  weak.color.dark.muted = "#4A4A4A";
  weak.layout.touchTarget = "40px";
  const problems = checkTokens(weak).join("\n");
  assert.match(problems, /dark: muted on canvas is \d\.\d\d:1, needs 4\.5:1/);
  assert.match(problems, /touchTarget must be at least 44px/);
});
