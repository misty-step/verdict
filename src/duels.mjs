import { validateTaste } from "./taste.mjs";
import { blindOrder, scanProvenance, sha256 } from "./science/blind.mjs";
import { duelLeaderboard } from "./science/elo.mjs";
import { pairedStats } from "./science/stats.mjs";
import { StoreError } from "./store.mjs";
import { isLocalImage, isLocalVideo } from "./import.mjs";
import { validConviction } from "./elo.mjs";

export const FRONTIER_SEATS = Object.freeze({
  "claude-fable-5-2": "anthropic",
  "gpt-6.2-astra": "openai",
  "gemini-4-carbon-high": "google",
});

const LANES = ["human", "frontier_agent"];
const SLUG = /^[a-z][a-z0-9_-]{0,47}$/;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const string = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const onlyKeys = (value, keys) => object(value) && Object.keys(value).every((key) => keys.includes(key));
const bad = (message) => { throw new StoreError(message, 400); };
const unprocessable = (message) => { throw new StoreError(message, 422); };
const localMode = (env) => String(env.REQUIRE_ACCESS ?? "false") !== "true";
const demoDuel = "demo-retry-copy";
const demoScience = "demo-release-note";

function familyOf(value) {
  const family = value.replaceAll("_", "-");
  switch (family) {
    case "claude": return "anthropic";
    case "gpt": case "open-ai": return "openai";
    case "gemini": case "deepmind": case "google-deepmind": return "google";
    default: return family;
  }
}

function knownModelFamily(model) {
  if (!model) return null;
  const name = model.toLowerCase().trim();
  if (/^(?:claude|anthropic)(?:[-/_:.]|$)/.test(name)) return "anthropic";
  if (/^(?:gpt|openai|o[134])(?:[-/_:.]|$)/.test(name)) return "openai";
  if (/^(?:gemini|google|deepmind)(?:[-/_:.]|$)/.test(name)) return "google";
  return null;
}

export function frontierSeat(env, judge) {
  try {
    const seats = JSON.parse(env.FRONTIER_JUDGES ?? "{}");
    const model = Object.hasOwn(seats, judge) && seats[judge];
    return typeof model === "string" && Object.hasOwn(FRONTIER_SEATS, model)
      ? { judge_model: model, judge_family: FRONTIER_SEATS[model] }
      : null;
  } catch {
    return null;
  }
}

export function frontierPreview(env) {
  return localMode(env) ? FRONTIER_SEATS : null;
}

const ARTIFACT_LINK = /!?\[([^\]\n]+)\]\((https?:\/\/[^\s<>()]+|\/(?:media|brand-kits)\/[^\s<>()]+)\)|(https?:\/\/[^\s<>()]+|\/(?:media|brand-kits)\/[^\s<>()]+)/gi;

const IMAGE_PATH = /\.(webp|png|jpe?g|gif|avif|svg)$/i;
const VIDEO_PATH = /\.(mp4|webm|mov)$/i;
const PREVIEW_PATH = /(?:^|[\/_-])(?:preview|screenshot)(?:[\/_-]|$)/i;
const MEDIA_FIELDS = { desktop: "image", desktop_dark: "image", mobile: "image", video: "video", images: "image", preview_url: "preview" };

function artifact(href, declared, label, expected) {
  if (!string(href, 2048) || !/^(?:https?:\/\/|\/(?!\/))/i.test(href)) return null;
  const relative = href.startsWith("/");
  let url;
  try { url = new URL(href, "https://verdict.invalid"); } catch { return null; }
  if (url.username || url.password || (relative && url.origin !== "https://verdict.invalid")
    || !["http:", "https:"].includes(url.protocol) || /[\\\u0000-\u0020]/.test(href)
    || scanProvenance(href, declared, { artifactLink: true }).length
    || (label && scanProvenance(label, declared).length)) return null;
  const path = url.pathname;
  let kind = "link";
  if (relative) {
    if (isLocalImage(path)) kind = "image";
    else if (isLocalVideo(path)) kind = "video";
    else return null;
  } else if (url.protocol === "https:") {
    if (IMAGE_PATH.test(path)) kind = "image";
    else if (VIDEO_PATH.test(path)) kind = "video";
    else if (expected || (!/\.[a-z0-9]+$/i.test(path) && PREVIEW_PATH.test(path))) {
      kind = expected === "video" ? "video" : "image";
    }
  }
  if (expected && (kind === "link" || (expected !== "preview" && kind !== expected))) return null;
  const fallback = kind === "image" || IMAGE_PATH.test(path) ? "Open image"
    : kind === "video" || VIDEO_PATH.test(path) ? "Open video" : "Open artifact";
  return { href, label: label || fallback, kind };
}

function blindMedia(value, declared) {
  if (value === undefined) return { media: undefined, invalid: false };
  if (!onlyKeys(value, Object.keys(MEDIA_FIELDS))) return { invalid: true };
  const media = {};
  let invalid = false;
  for (const [field, href] of Object.entries(value)) {
    if (field === "images") {
      if (!Array.isArray(href) || href.length > 12) { invalid = true; continue; }
      media.images = href.filter((image) => artifact(image, declared, undefined, "image"));
      if (media.images.length !== href.length) invalid = true;
    } else if (artifact(href, declared, undefined, MEDIA_FIELDS[field])) {
      media[field] = href;
    } else {
      invalid = true;
    }
  }
  return { media, invalid };
}

// Remove complete JSON values embedded in prose, including nested objects and arrays.
function stripJson(text) {
  try { JSON.parse(text); return ""; } catch {}
  const stack = [];
  let from = 0;
  let prose = "";
  for (const { 0: token, index } of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]]/g)) {
    if (token === "{" || token === "[") stack.push({ token, index });
    if (token !== "}" && token !== "]") continue;
    const opening = stack.pop();
    if (opening?.token !== (token === "}" ? "{" : "[")) { stack.length = 0; continue; }
    if (stack.length) continue;
    try { JSON.parse(text.slice(opening.index, index + 1)); } catch { continue; }
    prose += text.slice(from, opening.index) + " ";
    from = index + 1;
  }
  return prose + text.slice(from);
}

function runnerBody(body) {
  if (/"(?:exitCode|stderrOffset|stdoutOffset)"\s*:|"type"\s*:\s*"exit"/i.test(body)) return true;
  try {
    const value = JSON.parse(body);
    return object(value) && ["exitCode", "status", "type"].some((key) => Object.hasOwn(value, key));
  } catch {
    return false;
  }
}

function validateHumanPayload(payload, content) {
  const visual = Object.values(content.media ?? {}).some((value) => Array.isArray(value) ? value.length : value)
    || content.links.some(({ kind }) => kind === "image" || kind === "video");
  const prose = stripJson(payload.body).replace(ARTIFACT_LINK, " ").replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi, " ").trim();
  if (!visual && (prose.length < 12 || !/\p{L}/u.test(prose))) {
    unprocessable("Each human duel arm needs a visual preview or at least 12 characters of human-readable prose.");
  }
}

const kitMedia = (kit) => [
  ["hero_desktop", "Desktop preview", isLocalImage], ["hero_mobile", "Mobile preview", isLocalImage],
  ["mid_desktop", "Page detail", isLocalImage], ["motion", "Play motion", isLocalVideo],
].flatMap(([key, label, valid]) => valid(kit?.[key]) ? [{ href: kit[key], label }] : []);

function blindPayload(payload, declared, { legacyKinds = false } = {}) {
  const links = new Map();
  const { media, invalid: invalidMedia } = blindMedia(payload.media, declared);
  let invalid = invalidMedia;
  const add = (href, label) => {
    const link = artifact(href, declared, label);
    if (!link) { invalid = true; return ""; }
    if (legacyKinds && /^https?:/i.test(href)) link.kind = "link";
    if (!links.has(href)) links.set(href, link);
    return label || "";
  };
  const body = typeof payload.body === "string" ? payload.body : JSON.stringify(payload.body ?? "");
  const copy = body.replace(ARTIFACT_LINK, (match, label, markdown, bare, offset, text) => {
    if (bare && offset > 0 && !/[\s("'=]/.test(text[offset - 1])) return match;
    const href = markdown ?? bare.replace(/[.,!?;:\]\x22\x27]+$/, "");
    const tail = bare ? bare.slice(href.length) : "";
    return add(href, label) + tail;
  });
  if (Array.isArray(payload.links)) for (const link of payload.links) {
    if (object(link)) add(link.href, typeof link.label === "string" ? link.label : undefined);
    else add(link);
  }
  for (const { href, label } of kitMedia(payload.brand_kit)) add(href, label);
  return { invalid, body: invalid ? copy.trim() : body, copy: copy.trim(), links: [...links.values()], media };
}

const declaredProvenance = (base, arms) => [base, ...arms.flatMap((arm) => [
  arm.builder_family, arm.builder_model, arm.builder_id, ...Object.values(arm.factors ?? {}),
])].filter(Boolean);

function armManifest(value, lane) {
  if (!onlyKeys(value, ["builder_family", "builder_model", "builder_id", "factors", "payload"])
      || typeof value.builder_family !== "string" || !SLUG.test(value.builder_family)) {
    bad("Each arm needs a canonical builder_family, factors and a payload.");
  }
  const { builder_model, builder_id, factors, payload } = value;
  if (lane === "human" && object(payload)) {
    const body = typeof payload.body === "string" ? payload.body : JSON.stringify(payload.body ?? "");
    if ((typeof payload.title === "string" && /^build result$/i.test(payload.title.trim())) || runnerBody(body)) {
      unprocessable("Human duel arms must describe the work without Build result titles or runner JSON.");
    }
  }
  const builder_family = familyOf(value.builder_family);
  if ((builder_model !== undefined && !string(builder_model, 120)) || (builder_id !== undefined && !string(builder_id, 120))) {
    bad("Builder model and identity must be nonempty strings when supplied.");
  }
  if (!object(factors) || Object.keys(factors).length > 24
      || Object.entries(factors).some(([key, val]) => !SLUG.test(key) || !string(val, 120) || val !== val.trim())) {
    bad("Factors must be named, nonempty string values.");
  }
  const family = knownModelFamily(builder_model ?? factors.model);
  if (family && family !== builder_family) bad("Builder model and family disagree.");
  if (builder_model !== undefined && factors.model !== undefined && builder_model !== factors.model) {
    bad("Builder model and the model factor must agree.");
  }
  if (!onlyKeys(payload, ["title", "body", "links", "brand_kit", "media"]) || !string(payload.title, 160)
      || (lane === "human" ? (payload.body != null && (typeof payload.body !== "string" || payload.body.length > 12000))
        : !string(payload.body, 12000))
      || (payload.links !== undefined && (!Array.isArray(payload.links) || payload.links.length > 12 || !payload.links.every((url) => string(url, 2048))))
      || (payload.brand_kit !== undefined && (!object(payload.brand_kit) || !kitMedia(payload.brand_kit).length))) {
    bad("Each blinded payload needs a plain-text title and body.");
  }
  return { builder_family, builder_model, builder_id, factors, payload: { ...payload, title: payload.title.trim(), body: (payload.body ?? "").trim() } };
}

export async function createDuel(db, body, judge) {
  const { lane = "human", varied_factor, base_sha = null } = body ?? {};
  if (lane === "human" && object(body) && (body.title == null
      || (typeof body.title === "string" && /^(?:build comparison)?$/i.test(body.title.trim())))) {
    unprocessable("Human duels need a descriptive title. Build comparison is a placeholder.");
  }
  if (!onlyKeys(body, ["title", "lane", "varied_factor", "base_sha", "arm_a_manifest", "arm_b_manifest"])
      || !string(body.title, 160) || !LANES.includes(lane)
      || typeof body.varied_factor !== "string" || !SLUG.test(body.varied_factor)) {
    bad("Provide a title, lane and varied_factor.");
  }
  if (base_sha !== null && (typeof base_sha !== "string" || !/^[a-f0-9]{7,64}$/i.test(base_sha))) bad("base_sha must be a Git SHA.");
  const a = armManifest(body.arm_a_manifest, lane);
  const b = armManifest(body.arm_b_manifest, lane);
  const keysA = Object.keys(a.factors);
  const keysB = Object.keys(b.factors);
  const differences = keysA.filter((key) => a.factors[key] !== b.factors[key]);
  const modelChanged = (a.builder_model ?? a.factors.model) !== (b.builder_model ?? b.factors.model);
  if (keysA.length !== keysB.length || keysA.some((key) => !Object.hasOwn(b.factors, key))
      || differences.length !== 1 || differences[0] !== varied_factor
      || (varied_factor !== "model" && (modelChanged || a.builder_family !== b.builder_family))) {
    bad("Arm factors must match except for exactly one value named by varied_factor.");
  }
  // Factor names are public. Factor values and builder data only appear after settlement.
  const declared = declaredProvenance(base_sha, [a, b]);
  const content = [a.payload, b.payload].map((payload) => blindPayload(payload, declared));
  if (lane === "human") [a, b].forEach(({ payload }, index) => validateHumanPayload(payload, content[index]));
  if (content.some((arm) => arm.invalid) ||
      scanProvenance([body.title, varied_factor, a.payload.title, b.payload.title, ...content.map((arm) => arm.copy)], declared).length) {
    bad("Blinded content contains potential provenance. Remove identifying terms, filenames or paths.");
  }
  const id = crypto.randomUUID();
  const order = await blindOrder("a", "b");
  await db.prepare(`INSERT INTO duels
    (id, title, lane, varied_factor, base_sha, arm_a_json, arm_b_json, blind_order, created_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, body.title.trim(), lane, varied_factor, base_sha, JSON.stringify(a), JSON.stringify(b),
      JSON.stringify(order), new Date().toISOString(), judge).run();
  return duelView(await findDuel(db, id, judge), { judge });
}

const duelQuery = `SELECT d.*, v.winner_slot AS my_vote, v.conviction AS my_conviction
  FROM duels d LEFT JOIN duel_votes v ON v.duel_id = d.id AND v.judge_id = ?`;
const armsOf = (row) => ({ a: JSON.parse(row.arm_a_json), b: JSON.parse(row.arm_b_json) });

async function findDuel(db, id, judge) {
  const row = await db.prepare(`${duelQuery} WHERE d.id = ?`).bind(judge, id).first();
  if (!row) throw new StoreError("Duel not found.", 404);
  return row;
}

const ownsDuel = (row, judge, local) => row.created_by === judge || (row.created_by === null && local);

function duelView(row, { judge, local = false, forceBlind = false } = {}) {
  const { id, title, lane, varied_factor, created_at } = row;
  const order = JSON.parse(row.blind_order);
  const manifests = armsOf(row);
  const status = forceBlind ? "open" : row.status;
  const revealed = status === "settled";
  const declared = revealed ? [] : declaredProvenance(row.base_sha, Object.values(manifests));
  const overrides = row.media_override_json ? JSON.parse(row.media_override_json) : {};
  const arms = ["A", "B"].map((slot) => {
    const key = order[slot];
    const original = manifests[key].payload;
    const payload = overrides[slot] ? { ...original, media: { ...original.media, ...overrides[slot] } } : original;
    const { body, copy, links, media } = blindPayload(payload, declared, { legacyKinds: lane === "frontier_agent" });
    return {
      slot, label: `Arm ${slot}`,
      payload: { title: payload.title, body, ...(copy !== body ? { copy } : {}), ...(links.length ? { links } : {}),
        ...(media && Object.keys(media).length ? { media } : {}) },
      ...(revealed ? { role: key === "a" ? "control" : "treatment", manifest: manifests[key] } : {}),
    };
  });
  return {
    id, title, lane, varied_factor, status, created_at, arms,
    ...(forceBlind ? {} : { my_vote: row.my_vote, can_settle: status === "open" && !row.archived_at && ownsDuel(row, judge, local) }),
    ...(!forceBlind && row.archived_at ? { archived_at: row.archived_at } : {}),
    ...(!forceBlind && row.my_conviction ? { my_conviction: row.my_conviction } : {}),
    ...(revealed ? { base_sha: row.base_sha, settled_at: row.settled_at, blind_order: order } : {}),
  };
}

export async function listDuels(db, judge, env) {
  const { results } = await db.prepare(`${duelQuery} WHERE d.archived_at IS NULL OR d.status != 'open' ORDER BY d.created_at DESC, d.id`).bind(judge).all();
  return results.map((row) => duelView(row, { judge, local: localMode(env) }));
}

export async function listOpenDuelDecks(db, judge, env) {
  const { results } = await db.prepare(`SELECT d.id, d.title, d.lane, d.varied_factor, v.winner_slot AS my_vote
    FROM duels d LEFT JOIN duel_votes v ON v.duel_id = d.id AND v.judge_id = ?
    WHERE d.status = 'open' AND d.archived_at IS NULL ORDER BY v.winner_slot IS NOT NULL, d.created_at DESC, d.id`).bind(judge).all();
  const seat = frontierSeat(env, judge);
  return results.map((duel) => ({
    id: `duel/${duel.id}`,
    kind: "duel",
    duel: duel.id,
    title: "Twincast",
    question: duel.title,
    collection: "Twincast",
    tags: ["Twincast", duel.varied_factor.replace(/_/g, " ")],
    lane: duel.lane,
    varied_factor: duel.varied_factor,
    status: "open",
    entries: 2,
    pairs: 1,
    unjudged: duel.my_vote ? 0 : 1,
    votes: null,
    myVotes: duel.my_vote ? 1 : 0,
    canJudge: duel.lane === "human" ? !seat : Boolean(seat || localMode(env)),
    covers: [],
    href: `/app/judge/duels/${encodeURIComponent(duel.id)}`,
  }));
}

export async function getDuel(db, id, judge, env) {
  return duelView(await findDuel(db, id, judge), { judge, local: localMode(env) });
}

export async function archiveDuel(db, id, judge, env) {
  const row = await findDuel(db, id, judge);
  if (!ownsDuel(row, judge, localMode(env))) throw new StoreError("Only the duel creator can archive it.", 403);
  await db.prepare("UPDATE duels SET archived_at = ? WHERE id = ? AND archived_at IS NULL")
    .bind(new Date().toISOString(), id).run();
  return getDuel(db, id, judge, env);
}

export async function updateDuelMedia(db, id, body, judge, env) {
  if (!onlyKeys(body, ["A", "B"]) || !Object.keys(body).length) bad("Supply a media object for blinded slot A or B.");
  const row = await findDuel(db, id, judge);
  if (!ownsDuel(row, judge, localMode(env))) throw new StoreError("Only the duel creator can update its media.", 403);
  const declared = declaredProvenance(row.base_sha, Object.values(armsOf(row)));
  for (const value of Object.values(body)) {
    if (!object(value) || blindMedia(value, declared).invalid) bad("Supply valid, blinded image or video URLs.");
  }
  // Update display media separately so votes and the original manifests stay intact.
  const result = await db.prepare(`UPDATE duels SET media_override_json = json_patch(COALESCE(media_override_json, '{}'), ?)
    WHERE id = ? AND status = 'open' AND archived_at IS NULL`)
    .bind(JSON.stringify(body), id).run();
  if (!result.meta.changes) throw new StoreError("Only active open duels can update media.", 409);
  return getDuel(db, id, judge, env);
}

export async function voteOnDuel(db, id, body, judge, env) {
  if (!onlyKeys(body, ["winner_slot", "rationale", "judge_model", "judge_family", "conviction", "taste_note", "taste_tags"])
      || !["A", "B", "tie"].includes(body.winner_slot) || !validConviction(body.conviction, body.winner_slot === "tie")
      || (body.rationale !== undefined && (typeof body.rationale !== "string" || body.rationale.length > 2000))) {
    bad("Choose winner_slot A, B or tie. Rationale can be up to 2,000 characters.");
  }
  const row = await findDuel(db, id, judge);
  const { lane } = row;
  if (row.status !== "open" || row.archived_at || row.my_vote) throw new StoreError("This duel is closed or you already voted.", 409);
  const seat = frontierSeat(env, judge);
  const { winner_slot, conviction = null } = body;
  let judge_model = null;
  let judge_family = null;
  if (lane === "frontier_agent") {
    judge_model = body.judge_model;
    judge_family = body.judge_family;
    const arms = armsOf(row);
    if (typeof judge_model !== "string" || !Object.hasOwn(FRONTIER_SEATS, judge_model)
        || FRONTIER_SEATS[judge_model] !== judge_family
        || Object.values(arms).some((arm) => familyOf(arm.builder_family) === judge_family)) {
      bad("Choose a Frontier seat whose family differs from both builders.");
    }
    if (!localMode(env) && seat?.judge_model !== judge_model) throw new StoreError("This Access identity is not assigned to that Frontier seat.", 403);
  } else if (seat || body.judge_model !== undefined || body.judge_family !== undefined) {
    bad("The human lane accepts human judgments only.");
  }

  const { taste_note, taste_tags } = validateTaste(body);
  const winner_arm = winner_slot === "tie" ? "tie" : JSON.parse(row.blind_order)[winner_slot];
  const rationale = body.rationale?.trim() || null;
  const vote_id = crypto.randomUUID();
  const created_at = new Date().toISOString();
  const fields = [vote_id, id, lane, judge, judge_family, judge_model, winner_slot, winner_arm, rationale];
  const signature = taste_note || taste_tags ? ["verdict.duel-vote/v3", ...fields, conviction, taste_note, taste_tags, created_at]
    : conviction === null ? ["verdict.duel-vote/v1", ...fields, created_at]
    : ["verdict.duel-vote/v2", ...fields, conviction, created_at];
  const signature_sha256 = Array.from(await sha256(JSON.stringify(signature)),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
  const result = await db.prepare(`INSERT OR IGNORE INTO duel_votes
    (vote_id, duel_id, lane, judge_id, judge_family, judge_model, winner_slot, winner_arm, rationale, signature_sha256, created_at, conviction, taste_note, taste_tags)
    SELECT ?, id, lane, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM duels WHERE id = ? AND status = 'open' AND archived_at IS NULL`)
    .bind(vote_id, judge, judge_family, judge_model, winner_slot, winner_arm, rationale, signature_sha256, created_at, conviction, taste_note, taste_tags && JSON.stringify(taste_tags), id).run();
  if (!result.meta.changes) throw new StoreError("This duel is closed or you already voted.", 409);
  return { vote_id, winner_slot, signature_sha256, created_at, ...(conviction === null ? {} : { conviction }),
    ...(taste_note ? { taste_note } : {}), ...(taste_tags ? { taste_tags } : {}) };
}

export async function settleDuel(db, id, judge, env) {
  const row = await findDuel(db, id, judge);
  if (!ownsDuel(row, judge, localMode(env))) throw new StoreError("Only the duel creator can settle it.", 403);
  const result = await db.prepare(`UPDATE duels SET status = 'settled', settled_at = ?
    WHERE id = ? AND status = 'open' AND archived_at IS NULL AND EXISTS (SELECT 1 FROM duel_votes WHERE duel_id = duels.id)`)
    .bind(new Date().toISOString(), id).run();
  if (!result.meta.changes) throw new StoreError("Only open duels with at least one vote can settle.", 409);
  return getDuel(db, id, judge, env);
}

export async function science(db, demo = false) {
  const { results } = await db.prepare(`SELECT d.id, d.varied_factor, d.lane, d.arm_a_json, d.arm_b_json, v.rowid AS seq, v.winner_arm, v.conviction
    FROM duels d JOIN duel_votes v ON v.duel_id = d.id
    WHERE d.status = 'settled' AND (? IS NULL OR d.id = ?) ORDER BY v.rowid`)
    .bind(demo ? demoScience : null, demo ? demoScience : null).all();
  const cases = new Map();
  const votes = [];
  for (const row of results) {
    if (!cases.has(row.id)) {
      const arms = armsOf(row);
      cases.set(row.id, {
        lane: row.lane, varied_factor: row.varied_factor,
        control: arms.a.factors[row.varied_factor], treatment: arms.b.factors[row.varied_factor],
        margin: 0,
      });
    }
    const pair = cases.get(row.id);
    pair.margin += row.winner_arm === "a" ? 1 : row.winner_arm === "b" ? -1 : 0;
    votes.push({
      seq: row.seq, lane: pair.lane, varied_factor: pair.varied_factor, left: pair.control, right: pair.treatment,
      outcome: row.winner_arm === "a" ? "left" : row.winner_arm === "b" ? "right" : "tie",
      conviction: row.conviction,
    });
  }

  const groups = new Map();
  for (const { margin, ...pair } of cases.values()) {
    const key = JSON.stringify([pair.lane, pair.varied_factor, pair.control, pair.treatment]);
    if (!groups.has(key)) groups.set(key, { pair, tally: [0, 0, 0] });
    groups.get(key).tally[margin > 0 ? 0 : margin < 0 ? 1 : 2]++;
  }
  const paired = [...groups.keys()].sort().map((key) => {
    const { pair, tally } = groups.get(key);
    return { ...pair, ...pairedStats(...tally) };
  });
  return { elo: duelLeaderboard(votes), paired };
}

export async function showcase(db) {
  const [duel, stats] = await Promise.all([findDuel(db, demoDuel, null), science(db, true)]);
  return { duel: duelView(duel, { forceBlind: true }), science: stats };
}
