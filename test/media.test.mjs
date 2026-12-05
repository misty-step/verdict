import assert from "node:assert/strict";
import { test } from "node:test";
import { handle } from "../src/app.mjs";

const version = "00000000-0000-4000-8000-000000000001";
const prefix = `versions/example/${version}/files`;
const versionedPath = `/a/example/v/${version}/media/foo.mp4`;

function media(path, bucket, headers) {
  const target = `https://artifacts.mistystep.io${path}`;
  return handle(new Request(`https://verdict.test/api/media?url=${encodeURIComponent(target)}`, { headers }), {
    ARTIFACTS_BUCKET: bucket,
    MEDIA_FETCH: () => assert.fail("Artifact requests with an R2 binding must stay on R2"),
  });
}

function assertMediaHeaders(response, type, length) {
  assert.equal(response.headers.get("Content-Type"), type);
  assert.equal(response.headers.get("Content-Length"), String(length));
  assert.equal(response.headers.get("Accept-Ranges"), "bytes");
  assert.equal(response.headers.get("Cache-Control"), "private, max-age=300");
  assert.equal(response.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
}

test("artifact aliases resolve the latest manifest and stream image bytes from R2", async () => {
  const bytes = Uint8Array.of(137, 80, 78, 71);
  const keys = [];
  const response = await media("/a/example/media/foo.png", {
    async get(key) {
      keys.push(key);
      if (key === "latest/example.json") return Response.json({ version });
      return { body: new Response(bytes).body, size: bytes.length };
    },
  });
  assert.deepEqual(keys, ["latest/example.json", `${prefix}/media/foo.png`]);
  assert.equal(response.status, 200);
  assertMediaHeaders(response, "image/png", bytes.length);
  assert.deepEqual(await response.bytes(), bytes);
});

test("versioned artifact video ranges read only the requested bytes from R2", async () => {
  const bytes = Uint8Array.of(1, 2, 3, 4, 5, 6);
  const key = `${prefix}/media/foo.mp4`;
  const bucket = {
    async head(requestedKey) {
      assert.equal(requestedKey, key);
      return { size: bytes.length };
    },
    async get(requestedKey, { range }) {
      assert.equal(requestedKey, key);
      assert.deepEqual(range, { offset: 0, length: 4 });
      return {
        body: new Response(bytes.slice(range.offset, range.offset + range.length)).body,
        size: bytes.length,
        httpMetadata: { contentType: "video/mp4" },
      };
    },
  };
  const response = await media(versionedPath, bucket, { Range: "bytes=0-3" });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("Content-Range"), "bytes 0-3/6");
  assertMediaHeaders(response, "video/mp4", 4);
  assert.deepEqual(await response.bytes(), bytes.slice(0, 4));

  const invalidRange = await media(versionedPath, bucket, { Range: "bytes=6-" });
  assert.equal(invalidRange.status, 416);
  assert.equal(invalidRange.headers.get("Content-Range"), "bytes */6");
});

test("R2 rejects non-media paths and non-media object metadata", async () => {
  const response = await media("/a/example/index.html", {});
  assert.equal(response.status, 415);
  const mislabeled = await media(versionedPath, {
    async get() {
      return { body: new Response("<html>").body, size: 6, httpMetadata: { contentType: "text/html" } };
    },
  });
  assert.equal(mislabeled.status, 415);
});

test("missing artifact manifests and objects return JSON 404 responses", async () => {
  const bucket = { async get() { return null; }, async head() { return null; } };
  for (const response of [
    await media("/a/missing/media/foo.png", bucket),
    await media(versionedPath, bucket),
    await media(versionedPath, bucket, { Range: "bytes=0-3" }),
  ]) {
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Artifact media not found." });
  }
});

test("artifact paths reject traversal, invalid escapes, and decoded leading slashes", async () => {
  for (const path of [
    "/a/example/../media/foo.png",
    "/a/example/%2e%2e/media/foo.png",
    "/a/example/media%2f..%2ffoo.png",
    "/a/example/media/%E0%A4.png",
    "/a/example/%2fmedia/foo.png",
  ]) {
    const response = await media(path, {});
    assert.equal(response.status, 400, path);
  }
});
