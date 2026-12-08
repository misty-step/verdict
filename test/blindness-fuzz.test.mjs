import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRng } from "../src/elo.mjs";
import { scanProvenance } from "../src/science/blind.mjs";

test("provenance scan survives mixed encodings in nested keys, prose and artifact addresses", () => {
  const seed = process.env.VERDICT_FUZZ_SEED ?? String(Date.now());
  const random = makeRng(seed);
  const encoders = [
    (char) => char.toLowerCase(),
    (char) => char.toUpperCase(),
    (char) => `%${char.charCodeAt(0).toString(16)}`,
    (char) => `&#${char.charCodeAt(0)};`,
    (char) => String.fromCharCode(char.charCodeAt(0) + 0xfee0),
  ];
  const declared = ["Example Maker"];
  for (let trial = 0; trial < 500; trial++) {
    const encode = (word) => [...word].map((char) => {
      const encoder = encoders[Math.floor(random() * encoders.length)];
      return encoder(char) + (random() < 0.25 ? "\u200b" : "");
    }).join("");
    const alias = `${encode("Example")}${["-", ".", "_"][trial % 3]}${encode("Maker")}`;
    const model = encode("gpt");
    const context = `seed=${seed} trial=${trial}`;
    assert.ok(scanProvenance({ card: [{ [model]: "Study the spacing" }] }).includes("model"), context);
    assert.ok(scanProvenance({ notes: [{ axis: alias }] }, declared).includes("declared"), context);
    assert.ok(scanProvenance(`https://prototype.example.test/${alias}/entry`, declared, { artifactLink: true }).includes("declared"), context);
    assert.deepEqual(scanProvenance({ notes: [{ axis: encode("fold") }] }, declared), [], context);
  }
});
