const encoder = new TextEncoder();

export async function sha256(value) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return new Uint8Array(bytes);
}

/** A single unbiased bit is enough to shuffle two arms. The Worker never seeds from caller data. */
export async function blindOrder(first, second, seed) {
  // The seeded bit matches the two-arm Fisher–Yates draw from the legacy SHA-256 counter.
  const draw = seed === undefined ? crypto.getRandomValues(new Uint8Array(1))[0] : (await sha256(`${seed}:0`))[3];
  return draw & 1 ? { A: first, B: second } : { A: second, B: first };
}

const patterns = {
  model: /claude|\b(?:opus|fable|sonnet|haiku)(?=\d|[._-]|\b)|\bgpt(?:[-_ ]?[a-z0-9._-]+|\b)|gemini|\bgrok\b|\bdeepseek\b|\bllama\b|\bmistral\b|\bqwen\b/i,
  vendor: /open[\s_-]*ai|anthropic|deep[\s_-]*mind|\bgoogle\b|\bxai\b|codex|antigravity/i,
  file: /(?:^|[^\w])\.?[\w-]+\.(?:jsonl?|ya?ml|toml|jsx?|tsx?|mjs|css|html?|md|txt|svg|png|webp|mp4|py|env)\b|private-key|\bDockerfile\b/i,
  path: /\bfile:\/\/|(?:^|[\s("'=])(?:\.{0,2}[\\/]|[a-z]:[\\/])[^\s]+|\b[\w.-]+[\\/][\w.-]+[\\/][\w.-]+|\b[\w.-]+[\\/][\w.-]+\.[a-z]{2,6}\b/i,
  credential: /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_|lin_api_|cfast_)[\w-]{16,}|\bBearer\s+[\w.~+/-]{16,}|[?&](?:token|api_key|access_token|client_secret)=\S+|[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i,
};

const generic = new Set(["human", "unknown", "none", "null", "default", "other", "test", "owner", "agent", "model", "baseline", "control", "treatment", "true", "false"]);
const tokensOf = (value) => String(value).normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function declaredPattern(value) {
  const tokens = tokensOf(value);
  if (tokens.join("").length < 2 || generic.has(tokens.join(""))) return null;
  const body = tokens.join("[\\s._/:@+\\p{Pd}−]*");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "iu");
}

function normalize(text) {
  // Payloads render as text. Decode common paste/escaping formats as an extra hygiene check.
  return text.replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(x[\da-f]+|\d+);?/gi, (_, code) => {
      const point = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : Number(code);
      return point <= 0x10ffff ? String.fromCodePoint(point) : "\ufffd";
    })
    .replace(/&(sol|bsol|period|lowbar|hyphen|colon|Tab|NewLine|commat);/g, (_, name) => ({
      sol: "/", bsol: "\\", period: ".", lowbar: "_", hyphen: "-", colon: ":", Tab: "\t", NewLine: "\n", commat: "@",
    })[name])
    .normalize("NFKC").replace(/\p{Cf}/gu, "");
}

/** Return leak categories only. No raw provenance goes into error messages. */
export function scanProvenance(payload, declared = [], { artifactLink = false } = {}) {
  const terms = declared.map(declaredPattern).filter(Boolean);
  const hits = new Set();
  const stack = [payload];
  while (stack.length) {
    const value = stack.pop();
    if (value && typeof value === "object") {
      for (const [key, field] of Object.entries(value)) stack.push(key, field);
    } else if (typeof value === "string") {
      for (const text of new Set([value, normalize(value)])) {
        for (const [kind, pattern] of Object.entries(patterns)) {
          if (artifactLink && (kind === "file" || kind === "path")) continue;
          if (pattern.test(text)) hits.add(kind);
        }
        if (terms.some((term) => term.test(text))) hits.add("declared");
      }
    }
  }
  return [...hits];
}
