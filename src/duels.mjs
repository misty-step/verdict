import { blindOrder, scanProvenance, sha256 } from "./science/blind.mjs";
import { duelLeaderboard } from "./science/elo.mjs";
import { pairedStats } from "./science/stats.mjs";
import { StoreError } from "./store.mjs";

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

function armManifest(value) {
  if (!onlyKeys(value, ["builder_family", "builder_model", "builder_id", "factors", "payload"])
      || typeof value.builder_family !== "string" || !SLUG.test(value.builder_family)) {
    bad("Each arm needs a canonical builder_family, factors and a payload.");
  }
  const { builder_model, builder_id, factors, payload } = value;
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
  if (!onlyKeys(payload, ["title", "body"]) || !string(payload.title, 160) || !string(payload.body, 12000)) {
    bad("Each blinded payload needs a plain-text title and body.");
  }
  return { builder_family, builder_model, builder_id, factors, payload: { title: payload.title.trim(), body: payload.body.trim() } };
}

export async function createDuel(db, body, judge) {
  if (!onlyKeys(body, ["title", "lane", "varied_factor", "base_sha", "arm_a_manifest", "arm_b_manifest"])
      || !string(body.title, 160) || !LANES.includes(body.lane)
      || typeof body.varied_factor !== "string" || !SLUG.test(body.varied_factor)) {
    bad("Provide a title, lane and varied_factor.");
  }
  const { lane, varied_factor, base_sha = null } = body;
  if (base_sha !== null && (typeof base_sha !== "string" || !/^[a-f0-9]{7,64}$/i.test(base_sha))) bad("base_sha must be a Git SHA.");
  const a = armManifest(body.arm_a_manifest);
  const b = armManifest(body.arm_b_manifest);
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
  const declared = [base_sha, ...[a, b].flatMap((arm) => [
    arm.builder_family, arm.builder_model, arm.builder_id, ...Object.values(arm.factors),
  ])].filter(Boolean);
  if (scanProvenance([body.title, varied_factor, a.payload.title, a.payload.body, b.payload.title, b.payload.body], declared).length) {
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

const duelQuery = `SELECT d.*, (SELECT winner_slot FROM duel_votes v WHERE v.duel_id = d.id AND v.judge_id = ?) AS my_vote FROM duels d`;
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
  const arms = ["A", "B"].map((slot) => {
    const key = order[slot];
    return {
      slot, label: `Arm ${slot}`, payload: manifests[key].payload,
      ...(revealed ? { role: key === "a" ? "control" : "treatment", manifest: manifests[key] } : {}),
    };
  });
  return {
    id, title, lane, varied_factor, status, created_at, arms,
    ...(forceBlind ? {} : { my_vote: row.my_vote, can_settle: status === "open" && ownsDuel(row, judge, local) }),
    ...(revealed ? { base_sha: row.base_sha, settled_at: row.settled_at, blind_order: order } : {}),
  };
}

export async function listDuels(db, judge, env) {
  const { results } = await db.prepare(`${duelQuery} ORDER BY d.created_at DESC, d.id`).bind(judge).all();
  return results.map((row) => duelView(row, { judge, local: localMode(env) }));
}

export async function getDuel(db, id, judge, env) {
  return duelView(await findDuel(db, id, judge), { judge, local: localMode(env) });
}

export async function voteOnDuel(db, id, body, judge, env) {
  if (!onlyKeys(body, ["winner_slot", "rationale", "judge_model", "judge_family"])
      || !["A", "B", "tie"].includes(body.winner_slot)
      || (body.rationale !== undefined && (typeof body.rationale !== "string" || body.rationale.length > 2000))) {
    bad("Choose winner_slot A, B or tie. Rationale can be up to 2,000 characters.");
  }
  const row = await findDuel(db, id, judge);
  const { lane } = row;
  if (row.status !== "open" || row.my_vote) throw new StoreError("This duel is closed or you already voted.", 409);
  const seat = frontierSeat(env, judge);
  const { winner_slot } = body;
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

  const winner_arm = winner_slot === "tie" ? "tie" : JSON.parse(row.blind_order)[winner_slot];
  const rationale = body.rationale?.trim() || null;
  const vote_id = crypto.randomUUID();
  const created_at = new Date().toISOString();
  const fields = [vote_id, id, lane, judge, judge_family, judge_model, winner_slot, winner_arm, rationale];
  const signature_sha256 = Array.from(await sha256(JSON.stringify(["verdict.duel-vote/v1", ...fields, created_at])),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
  const result = await db.prepare(`INSERT OR IGNORE INTO duel_votes
    (vote_id, duel_id, lane, judge_id, judge_family, judge_model, winner_slot, winner_arm, rationale, signature_sha256, created_at)
    SELECT ?, id, lane, ?, ?, ?, ?, ?, ?, ?, ? FROM duels WHERE id = ? AND status = 'open'`)
    .bind(vote_id, judge, judge_family, judge_model, winner_slot, winner_arm, rationale, signature_sha256, created_at, id).run();
  if (!result.meta.changes) throw new StoreError("This duel is closed or you already voted.", 409);
  return { vote_id, winner_slot, signature_sha256, created_at };
}

export async function settleDuel(db, id, judge, env) {
  const row = await findDuel(db, id, judge);
  if (!ownsDuel(row, judge, localMode(env))) throw new StoreError("Only the duel creator can settle it.", 403);
  const result = await db.prepare(`UPDATE duels SET status = 'settled', settled_at = ?
    WHERE id = ? AND status = 'open' AND EXISTS (SELECT 1 FROM duel_votes WHERE duel_id = duels.id)`)
    .bind(new Date().toISOString(), id).run();
  if (!result.meta.changes) throw new StoreError("Only open duels with at least one vote can settle.", 409);
  return getDuel(db, id, judge, env);
}

export async function science(db, demo = false) {
  const { results } = await db.prepare(`SELECT d.id, d.varied_factor, d.lane, d.arm_a_json, d.arm_b_json, v.rowid AS seq, v.winner_arm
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
