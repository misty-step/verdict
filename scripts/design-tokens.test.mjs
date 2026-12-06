import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const tokens = JSON.parse(readFileSync(new URL("../design/tokens.json", import.meta.url), "utf8"));

function luminance(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`design/tokens.json: ${JSON.stringify(hex)} is not a #rrggbb colour`);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** [foreground, background, minimum ratio]: text pairs need 4.5:1 (WCAG 1.4.3), focus and selection 3:1 (1.4.11). */
const CONTRAST_PAIRS = [
  ...["ink", "muted", "accent", "note", "danger"].flatMap((fg) => [[fg, "canvas", 4.5], [fg, "surface", 4.5]]),
  ["onAccent", "accent", 4.5],
  ["focus", "canvas", 3], ["focus", "surface", 3],
];

/** A CSS pixel length, validated whole before any number is read from it: "48%" and "48px-invalid" both fail. */
const PX_LENGTH = /^\d+(\.\d+)?px$/;

function checkTokens(tokens) {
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

test("the tokens contract catches weak contrast and small touch targets", () => {
  assert.deepEqual(checkTokens(tokens), []);
  const weak = structuredClone(tokens);
  weak.color.dark.muted = "#4A4A4A";
  weak.layout.touchTarget = "40px";
  const problems = checkTokens(weak).join("\n");
  assert.match(problems, /dark: muted on canvas is \d\.\d\d:1, needs 4\.5:1/);
  assert.match(problems, /touchTarget must be at least 44px/);
});

test("touchTarget must be a whole CSS pixel length before its number is read", () => {
  const withTarget = (value) => {
    const t = structuredClone(tokens);
    if (value === undefined) delete t.layout.touchTarget;
    else t.layout.touchTarget = value;
    return checkTokens(t).join("\n");
  };
  for (const bad of ["48%", "48px-invalid", "48", "48 px", "px", "-48px", "48.px", " 48px", "48PX", "4.8e1px", 48, null, undefined]) {
    assert.match(withTarget(bad), /touchTarget must be a CSS pixel length/, `${JSON.stringify(bad)} should be rejected`);
  }
  for (const good of ["44px", "48px", "48.5px", "60px"]) assert.equal(withTarget(good), "", `${good} should pass`);
  assert.match(withTarget("43.9px"), /touchTarget must be at least 44px \(got 43\.9px\)/);
});
