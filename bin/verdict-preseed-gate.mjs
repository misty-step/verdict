#!/usr/bin/env node
import { parseArgs } from "node:util";
import { checkPlayability } from "../src/preseed-gate.mjs";

try {
  const { values, positionals } = parseArgs({
    options: { "require-self-hosted-images": { type: "boolean" } },
    allowPositionals: true,
  });
  if (positionals.length !== 1) {
    throw new Error("Usage: verdict-preseed-gate.mjs [--require-self-hosted-images] <preview-url-or-directory>");
  }
  const playability_proof = await checkPlayability(positionals[0], {
    requireSelfHostedImages: values["require-self-hosted-images"],
  });
  process.stdout.write(JSON.stringify({ playability_proof }, null, 2) + "\n");
  if (!playability_proof.passed) process.exitCode = 1;
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
