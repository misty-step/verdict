export const BOOT_MANIFEST_DOMAIN = "overmind-boot-manifest/v1";
export const VISION_RECEIPT_DOMAIN = "overmind-vision-receipt/v1";

const encoder = new TextEncoder();
const ed25519SpkiPrefix = "302a300506032b6570032100";
const ed25519Pkcs8Prefix = "302e020100300506032b657004220420";

/** Serialize JSON with lexicographically sorted object keys and unchanged array order. */
export function canonicalJson(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string" || Number.isFinite(value)) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${Array.from(value, canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype === Object.prototype || prototype === null) {
      const fields = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
      return `{${fields.join(",")}}`;
    }
  }
  throw new TypeError("Expected a JSON value.");
}

const message = (domain, payload) => encoder.encode(`${domain}\n${canonicalJson(payload)}`);
const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (byte) => Number.parseInt(byte, 16));
const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromBase64 = (value) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

function pemBytes(value, label) {
  const match = new RegExp(`^-----BEGIN ${label}-----([a-zA-Z0-9+/=\\s]+)-----END ${label}-----$`).exec(value);
  if (!match) throw new TypeError(`Expected ${label} PEM.`);
  return fromBase64(match[1]);
}

export async function importVerifierKey(value) {
  if (typeof value !== "string") throw new TypeError("Expected an Ed25519 public key.");
  const encoded = value.trim();
  const hex = /^(?:ed25519:)?([0-9a-fA-F]{64})$/.exec(encoded);
  let bytes;
  if (hex) {
    bytes = fromHex(hex[1]);
  } else if (encoded.startsWith("-----BEGIN PUBLIC KEY-----")) {
    const spki = toHex(pemBytes(encoded, "PUBLIC KEY"));
    if (spki.length === ed25519SpkiPrefix.length + 64 && spki.startsWith(ed25519SpkiPrefix)) {
      bytes = fromHex(spki.slice(ed25519SpkiPrefix.length));
    }
  } else if (/^[A-Za-z0-9+/]{43}=?$/.test(encoded)) {
    bytes = fromBase64(encoded);
  }
  if (bytes?.length !== 32) throw new TypeError("Expected a 32-byte Ed25519 public key.");
  return crypto.subtle.importKey("raw", bytes, { name: "Ed25519" }, false, ["verify"]);
}

export async function verifyPayload(domain, payload, signature, key) {
  const hex = typeof signature === "string" && /^ed25519:([0-9a-fA-F]{128})$/.exec(signature);
  if (!hex) return false;
  try {
    return await crypto.subtle.verify("Ed25519", key, fromHex(hex[1]), message(domain, payload));
  } catch {
    return false;
  }
}

/** Sign with PKCS#8 DER/PEM or a hex-encoded PKCS#8 key or 32-byte seed. */
export async function signPayload(domain, payload, privateKeyPkcs8OrHex) {
  let der = privateKeyPkcs8OrHex;
  if (typeof der === "string") {
    const encoded = der.trim();
    const hex = /^(?:ed25519:)?((?:[0-9a-fA-F]{2})+)$/.exec(encoded)?.[1];
    der = hex ? fromHex(hex.length === 64 ? ed25519Pkcs8Prefix + hex : hex) : pemBytes(encoded, "PRIVATE KEY");
  }
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "Ed25519" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("Ed25519", key, message(domain, payload));
  return `ed25519:${toHex(new Uint8Array(signature))}`;
}
