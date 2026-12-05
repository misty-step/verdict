// node scripts/demo-votes.mjs [baseUrl] — casts reproducible demo votes against a LOCAL Verdict (REQUIRE_ACCESS off),
// so Rank and Analyze have something to show. Each demo judge has a hidden taste plus noise; a few votes carry a gut note.
// Local only: it names judges with the dev-mode identity header, which production ignores (Access JWTs only).
const base = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const JUDGES = ["ada@demo.local", "lin@demo.local", "sam@demo.local", "service:frontier-eval.access"];
const DECKS = [["companies", "aesthetic", 14], ["references", "editorial", 10], ["mistystep-persuasion-2026-12-04", "craft", 10], ["names", "product-name", 8]];
const NOTES = ["calmer type", "sharper hierarchy", "motion feels earned", "too busy above the fold", "clearer promise", "better rhythm"];

let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const taste = (judge, id) => [...`${judge}:${id}`].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 17) / 997;

async function call(path, judge, body) {
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { "Cf-Access-Authenticated-User-Email": judge, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

let cast = 0;
for (const judge of JUDGES) {
  for (const [list, lens, n] of DECKS) {
    const path = `/api/lists/${list}/lenses/${lens}`;
    let { pair } = await call(`${path}/pair`, judge);
    for (let i = 0; i < n && pair; i++) {
      // A shared quality signal (so a ranking emerges) plus each judge's own taste and a little noise.
      const score = (id) => taste("shared", id) * 1.4 + taste(judge, id) * 0.6 + rand() * 0.35;
      const d = score(pair.left.id) - score(pair.right.id);
      const outcome = Math.abs(d) < 0.06 ? "tie" : d > 0 ? "left" : "right";
      const note = rand() < 0.18 ? NOTES[Math.floor(rand() * NOTES.length)] : undefined;
      const res = await call(`${path}/votes`, judge, { left: pair.left.id, right: pair.right.id, outcome, note, ms: 1500 + Math.floor(rand() * 4000) });
      pair = res.next.pair;
      cast++;
    }
  }
}
console.log(`cast ${cast} demo votes against ${base}`);
