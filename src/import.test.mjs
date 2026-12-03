// node --test src/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ImportError, assignIds, matchesFilter, parseBullet, parseSource, slugify } from "./import.mjs";

const repo = resolve(fileURLToPath(import.meta.url), "..", "..");

test("testdata/companies.md previews as seven URL items plus three lens-definition text items ([LIST-1])", () => {
  const { format, title, items } = parseSource(readFileSync(join(repo, "testdata", "companies.md"), "utf8"));
  assert.equal(format, "markdown");
  assert.equal(title, "Cool Companies & Admired Operators");
  assert.equal(items.filter((i) => i.kind === "url").length, 7);
  assert.equal(items.filter((i) => i.kind === "text").length, 3);
  const labs = items.find((i) => i.title.startsWith("Frontier Labs"));
  assert.equal(labs.title, "Frontier Labs (Anthropic, OpenAI, Google DeepMind)");
  assert.equal(labs.url, "https://www.anthropic.com/research");
  const flexport = items.find((i) => i.title === "Flexport");
  assert.match(flexport.body, /^Freight forwarding made legible in software\./);
  assert.deepEqual(items.filter((i) => i.kind === "text").map((i) => i.title), ["Aesthetic reference", "Potential career or partnership opportunities", "Product inspiration"]);
});

test("bullets: bold or linked title, first link as URL, text after — or : as the body", () => {
  assert.deepEqual(parseBullet("**[Stripe](https://stripe.com)** — editorial product craft"), { title: "Stripe", url: "https://stripe.com", body: "editorial product craft" });
  assert.deepEqual(parseBullet("[Linear](https://linear.app): disciplined *dark* surfaces"), { title: "Linear", url: "https://linear.app", body: "disciplined dark surfaces" });
  assert.deepEqual(parseBullet("**Label:** the body"), { title: "Label", url: null, body: "the body" });
  assert.deepEqual(parseBullet("Plain title — plain body"), { title: "Plain title", url: null, body: "plain body" });
  assert.deepEqual(parseBullet("Just a title"), { title: "Just a title", url: null, body: "" });
  assert.deepEqual(parseBullet("https://example.com/path/"), { title: "example.com/path", url: "https://example.com/path/", body: "" });
  assert.equal(parseBullet("`castra` — a camp raised at dusk").title, "castra");
});

test("pasted text with no bullets becomes one item per line; URLs become URL items", () => {
  const { items } = parseSource("Alpha\n\nBeta — the second\nhttps://www.example.org\n");
  assert.deepEqual(items.map((i) => [i.title, i.kind, i.body]), [["Alpha", "text", ""], ["Beta", "text", "the second"], ["example.org", "url", ""]]);
});

test("tables become one item per row with the other columns in meta; fences are skipped", () => {
  const md = "# Names\n\n```md\n- not an item\n```\n\n| Name | Hook | Best fit |\n| :--- | :--- | :--- |\n| `castra` | A camp. | Engine |\n| `quipu` | Knots. | Ledger |\n";
  const { items } = parseSource(md);
  assert.deepEqual(items.map((i) => i.title), ["castra", "quipu"]);
  assert.deepEqual(items[0].meta, { hook: "A camp.", best_fit: "Engine" });
});

test("a Markdown section can be imported on its own, and nested bullets fold into their parent", () => {
  const md = "# Atlas\n\n## Veins\n\n### V1\n\n- **eridu** — the first city\n  - aside one\n- **bulla** — a sealed clay ball\n\n### V2\n\n- **remora** — rides the shark\n";
  const all = parseSource(md);
  assert.deepEqual(all.sections.map((s) => s.title), ["Veins", "V1", "V2"]);
  assert.equal(all.items.length, 3);
  assert.equal(all.items[0].body, "the first city · aside one");
  assert.equal(all.items[0].meta.section, "V1");
  assert.deepEqual(parseSource(md, { section: "V2" }).items.map((i) => i.title), ["remora"]);
  assert.equal(parseSource(md, { section: "Veins" }).items.length, 3);
});

test("JSON imports: arrays, JSONL, {items}, strings, explicit ids and meta", () => {
  const arr = parseSource('[{"id":"s","title":"Stripe","url":"https://stripe.com","body":"craft","meta":{"tier":1,"tags":["a"]}},"Linear"]');
  assert.equal(arr.format, "json");
  assert.deepEqual(arr.items[0], { id: "s", title: "Stripe", kind: "url", url: "https://stripe.com/", body: "craft", meta: { tier: 1, tags: ["a"] } });
  assert.equal(arr.items[1].title, "Linear");
  const lines = parseSource('{"title":"A"}\n{"name":"B","description":"bee"}\n');
  assert.deepEqual(lines.items.map((i) => [i.title, i.body]), [["A", ""], ["B", "bee"]]);
  const wrapped = parseSource('{"title":"Refs","items":[{"title":"X","tags":["calm"]}]}');
  assert.equal(wrapped.title, "Refs");
  assert.deepEqual(wrapped.items[0].meta, { tags: ["calm"] });
  assert.throws(() => parseSource('[{"body":"no title"}]'), /needs a title/);
  assert.throws(() => parseSource("{not json"), ImportError);
  assert.throws(() => parseSource("   "), /Paste a list/);
});

test("unsafe URLs are dropped and bodies are capped at 600 characters", () => {
  const { items } = parseSource(JSON.stringify([{ title: "X", url: "javascript:alert(1)", body: "y".repeat(900) }]));
  assert.equal(items[0].url, null);
  assert.equal(items[0].kind, "text");
  assert.equal(items[0].body.length, 600);
  assert.ok(items[0].body.endsWith("…"));
});

test("ids are stable: explicit ids kept, else a slug, with -2, -3 on collision ([LIST-2])", () => {
  assert.equal(slugify("Café & Co. — Ünïcode!"), "cafe-and-co-unicode");
  assert.equal(slugify("***"), "item");
  const out = assignIds([{ title: "Stripe" }, { title: "stripe" }, { title: "Stripe!" }, { id: "keep-me", title: "Stripe" }], new Set(["stripe-2"]));
  assert.deepEqual(out.map((i) => i.id), ["stripe", "stripe-3", "stripe-4", "keep-me"]);
  assert.throws(() => assignIds([{ id: "a", title: "A" }, { id: "a", title: "B" }]), /appears twice/);
  assert.throws(() => assignIds([{ id: "has space", title: "A" }]), /no spaces/);
});

test("lens filters match every key, and arrays match by membership ([LENS-6])", () => {
  assert.ok(matchesFilter({ hiring: true, tags: ["calm", "warm"] }, { hiring: true, tags: "warm" }));
  assert.ok(!matchesFilter({ hiring: false }, { hiring: true }));
  assert.ok(!matchesFilter({}, { tags: "warm" }));
  assert.ok(matchesFilter({ anything: 1 }, null));
});
