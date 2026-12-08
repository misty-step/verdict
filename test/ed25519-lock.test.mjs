import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { handle } from "../src/app.mjs";
import { createEnv } from "../src/dev-server.mjs";
import {
  BOOT_MANIFEST_DOMAIN, VISION_RECEIPT_DOMAIN, canonicalJson, importVerifierKey, signPayload, verifyPayload,
} from "../src/ed25519-lock.mjs";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const privateDer = privateKey.export({ type: "pkcs8", format: "der" });
const rawPublic = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
const verifier = { VERDICT_VERIFIER_PUBKEY: `ed25519:${rawPublic.toString("hex")}` };
const deck = "/api/lists/presentation-studies";
const items = `${deck}/items`;
const asset = "https://artifacts.mistystep.io/a";

const proof = {
  passed: true, checked_at: "2026-12-08T00:00:00Z", images_checked: 2, interactive_checks_passed: 2,
  broken_images: 0, console_errors: 0, page_errors: 0, desktop_overflow_px: 0, mobile_overflow_px: 0,
};
const live = {
  id: "layout-a", candidate_kind: "live_code", title: "Calm composition", axis: "Navigation density",
  url: `${asset}/layout-a/index.html`, playability_proof: proof,
};
const video = { id: "clip-b", title: "Open composition", media: { video: `${asset}/clip-b/motion.mp4` } };

async function signed(candidate, { boot = {}, vision = {} } = {}) {
  const boot_manifest = {
    harness: "codex", model: "gpt-6", family: "openai", reasoning_effort: "high",
    context_digests: { owner_taste: "a".repeat(64), brand_kit: `sha256:${"b".repeat(64)}` },
    ...boot,
  };
  const vision_receipt = {
    candidate_id: candidate.id, verdict: "PASS", critic_family: "anthropic",
    live_browser: true, hard_auto_rejects: [], desktop_overflow_px: 0, mobile_overflow_px: 0,
    ...vision,
  };
  return {
    ...candidate, boot_manifest, vision_receipt,
    boot_manifest_sig: await signPayload(BOOT_MANIFEST_DOMAIN, boot_manifest, privateDer),
    vision_receipt_sig: await signPayload(VISION_RECEIPT_DOMAIN, vision_receipt, privateDer),
  };
}

async function setup(t, vars = verifier, kind = "visual") {
  const env = createEnv({ vars });
  t.after(() => env.DB.close());
  const send = async (path, body) => {
    const response = await handle(new Request(`https://verdict.example.test${path}`, {
      method: body === undefined ? "GET" : "POST", headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await send("/api/lists", { title: "Presentation studies", kind })).status, 201);
  return send;
}

function assertInvalid({ status, data }, problem, index = 0) {
  assert.equal(status, 422, JSON.stringify(data));
  assert.equal(data.error, "unsigned_or_invalid_candidate_proof");
  assert.match(data.reasons.find((reason) => reason.index === index)?.problems.join("\n") ?? "", problem);
}

test("canonical Ed25519 messages interoperate with independent Node signing and all key formats", async () => {
  const payload = JSON.parse('{"z":[{"y":"é","b":1},true,null],"2":2,"10":10,"__proto__":{"b":2,"a":1}}');
  const expected = '{"10":10,"2":2,"__proto__":{"a":1,"b":2},"z":[{"b":1,"y":"é"},true,null]}';
  assert.equal(canonicalJson(payload), expected);
  assert.throws(() => canonicalJson(JSON.parse('{"large":1e400}')), TypeError);
  const wireSignature = `ed25519:${sign(null, Buffer.from(`overmind-boot-manifest/v1\n${expected}`), privateKey).toString("hex")}`;
  for (const encoded of [privateDer, privateDer.toString("hex"), privateDer.subarray(-32).toString("hex"),
    privateKey.export({ type: "pkcs8", format: "pem" })]) {
    assert.equal(await signPayload(BOOT_MANIFEST_DOMAIN, payload, encoded), wireSignature);
  }
  for (const encoded of [verifier.VERDICT_VERIFIER_PUBKEY, rawPublic.toString("hex"), rawPublic.toString("base64"),
    publicKey.export({ type: "spki", format: "pem" })]) {
    const key = await importVerifierKey(encoded);
    assert.equal(await verifyPayload(BOOT_MANIFEST_DOMAIN, payload, wireSignature, key), true);
    assert.equal(await verifyPayload(VISION_RECEIPT_DOMAIN, payload, wireSignature, key), false);
    assert.equal(await verifyPayload(BOOT_MANIFEST_DOMAIN, payload, wireSignature.slice(8), key), false);
    assert.equal(await verifyPayload(BOOT_MANIFEST_DOMAIN, payload, `${wireSignature}\n`, key), false);
  }
});

test("signed live code and inferred video enter a blind deck and form a judgeable pair", async (t) => {
  const send = await setup(t);
  const candidates = [
    await signed(live),
    await signed(video, { boot: { kind: "media_render", reasoning_effort: "none" },
      vision: { verdict: "PASS_WITH_MINOR_FINDINGS" } }),
  ];
  const { status, data } = await send(items, { candidates });
  assert.equal(status, 201, JSON.stringify(data));
  assert.equal(data.count, 2);
  const { pair } = (await send(`${deck}/lenses/default/next`)).data;
  assert.deepEqual(Object.fromEntries([pair.left, pair.right].map((candidate) => [candidate.id, candidate.candidate_kind])),
    { [live.id]: "live_code", [video.id]: "visual_concept" });
  assert.doesNotMatch(JSON.stringify(pair), /boot_manifest|vision_receipt|gpt-6|anthropic/);
  assert.equal((await send(items, candidates[0])).status, 201);
  assert.equal((await send(deck)).data.items.length, 2);
});

test("unsigned, tampered, wrong-domain and replayed proofs reject visual ingest atomically", async (t) => {
  const send = await setup(t);
  const signedLive = await signed(live);
  const signedVideo = await signed({ ...video, candidate_kind: "visual_concept" });
  assertInvalid(await send(items, live), /boot_manifest_sig.*vision_receipt_sig/s);
  assertInvalid(await send(items, { candidates: [signedLive, video] }), /boot_manifest_sig.*vision_receipt_sig/s, 1);
  assertInvalid(await send(items, { ...signedVideo, boot_manifest: { ...signedVideo.boot_manifest, reasoning_effort: "xhigh" } }),
    /boot_manifest_sig/);
  assertInvalid(await send(items, { ...signedVideo, vision_receipt_sig: `${signedVideo.vision_receipt_sig.slice(0, -1)}${
    signedVideo.vision_receipt_sig.endsWith("0") ? "1" : "0"}` }), /vision_receipt_sig/);
  assertInvalid(await send(items, { ...signedVideo, vision_receipt_sig: await signPayload(
    BOOT_MANIFEST_DOMAIN, signedVideo.vision_receipt, privateDer) }), /vision_receipt_sig/);
  assertInvalid(await send(items, { ...signedVideo, id: "clip-copy" }), /vision_receipt.candidate_id/);
  assert.deepEqual((await send(deck)).data.items, []);
});

test("verifier fallback and required-signature configuration fail closed", async (t) => {
  const publicKey = verifier.VERDICT_VERIFIER_PUBKEY;
  const send = await setup(t, { EVOKE_VERIFIER_PUBKEY: publicKey }, "text");
  assertInvalid(await send(items, video), /vision_receipt_sig/);
  assert.equal((await send(items, await signed(video))).status, 201);

  for (const vars of [{ REQUIRE_VERIFIER_SIGNATURES: "true" },
    { VERDICT_VERIFIER_PUBKEY: "malformed", EVOKE_VERIFIER_PUBKEY: publicKey }]) {
    const send = await setup(t, vars);
    const { status, data } = await send(items, await signed(video));
    assert.equal(status, 422);
    assert.equal(data.error, "unsigned_or_invalid_candidate_proof");
    assert.match(data.reasons[0].problems.join(" "), /valid Ed25519 verifier public key/);
    assert.deepEqual((await send(deck)).data.items, []);
  }
});

test("valid signatures still require grounded boot manifests and passing cross-family browser receipts", async (t) => {
  const send = await setup(t);
  for (const [boot, field] of [
    [{ reasoning_effort: "none" }, "reasoning_effort"],
    [{ reasoning_effort: "medium" }, "reasoning_effort"],
    [{ kind: "media_render", reasoning_effort: "none" }, "reasoning_effort"],
    [{ harness: "OpenRouter-Fetch " }, "harness"],
    [{ model: "" }, "model"],
    [{ family: "" }, "family"],
    [{ context_digests: { owner_taste: "not-a-digest" } }, "context_digests.owner_taste"],
    [{ context_digests: { owner_taste: "a".repeat(64) } }, "context_digests.brand_kit"],
  ]) {
    assertInvalid(await send(items, await signed(live, { boot })), new RegExp(`boot_manifest\\.${field}`));
  }
  for (const [field, value] of Object.entries({
    verdict: "FAIL", critic_family: " OpenAI ", live_browser: false, hard_auto_rejects: ["broken layout"],
    mobile_overflow_px: 1, desktop_overflow_px: "0", candidate_id: "different",
  })) {
    assertInvalid(await send(items, await signed(video, { vision: { [field]: value } })), new RegExp(`vision_receipt\\.${field}`));
  }
  assert.deepEqual((await send(deck)).data.items, []);
});

test("unsigned mode still requires zero overflow in supplied playability reports", async (t) => {
  const send = await setup(t, {});
  for (const candidate of [live, video]) {
    for (const field of ["mobile_overflow_px", "desktop_overflow_px"]) {
      const { status, data } = await send(items, { ...candidate, playability_proof: { ...proof, [field]: 1 } });
      assert.equal(status, 422);
      assert.equal(data.error, "playability_gate_failed");
      assert.ok(data.details[0].problems.includes(`${field} must be 0`));
    }
  }
  assert.deepEqual((await send(deck)).data.items, []);
  assert.equal((await send(items, { candidates: [live, video] })).status, 201);
});

test("distinct-arm checks reject repeated digests, addresses, generation tuples and IDs", async (t) => {
  const first = { ...live, content_sha256: "c".repeat(64), provenance: { model: "gpt-6" } };
  const clones = [
    [{ ...video, provenance: { content_sha256: `sha256:${"C".repeat(64)}` } }, /duplicate content_sha256/],
    [{ ...video, candidate_kind: "visual_concept", media: { preview_url: first.url } }, /duplicate url/],
    [{ ...video, axis: live.axis, title: live.title, model: "gpt-6" }, /duplicate \(model, axis, title\)/],
    [{ ...video, id: first.id }, /duplicate id/],
  ];
  for (const vars of [{}, verifier]) {
    const send = await setup(t, vars);
    const prepare = async (candidate) => vars.VERDICT_VERIFIER_PUBKEY ? signed(candidate) : candidate;
    for (const [clone, problem] of clones) {
      const candidates = [await prepare(first), await prepare(clone)];
      assertInvalid(await send(items, { candidates, allow_partial: true }), problem, 1);
    }
    const candidates = [await prepare(video), await prepare({ ...video, id: "clip-copy" })];
    assertInvalid(await send(items, { candidates }), /duplicate url/, 1);
    assert.deepEqual((await send(deck)).data.items, []);
  }
});
