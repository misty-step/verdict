// Blind codenames: a stable two-word name per candidate so a judge can say "Thorny River" out loud.
// The words are nature and craft terms only. Never add a model, vendor, engine, arm or generation word here:
// a codename is shown before provenance is revealed.
export const ADJECTIVES = [
  "Thorny", "Copper", "Moss", "Quiet", "Amber", "Cedar", "Silver", "Brisk",
  "Misty", "Solar", "Pebble", "Ivory", "Russet", "Hazel", "Slate", "Flint",
  "Birch", "Clover", "Frost", "Dusky", "Golden", "Indigo", "Juniper", "Marble",
  "Nimble", "Olive", "Plum", "Rustic", "Saffron", "Tawny", "Umber", "Velvet",
  "Woven", "Ashen", "Briar", "Chalk", "Dapper", "Ember", "Fern", "Gentle",
  "Honey", "Iron", "Jade", "Keen", "Lilac", "Mellow", "North", "Oaken",
  "Pine", "Rowan", "Salt", "Teal", "Tidal", "Walnut", "Wild", "Bright",
  "Calm", "Crisp", "Dewy", "Sandy", "Smoky", "Stony", "Sunny", "Coral",
];

export const NOUNS = [
  "River", "Finch", "Lantern", "Harbor", "Anvil", "Meadow", "Canyon", "Beacon",
  "Quarry", "Willow", "Comet", "Spruce", "Heron", "Wren", "Kestrel", "Sparrow",
  "Badger", "Fox", "Lark", "Marten", "Bridge", "Kiln", "Loom", "Chisel",
  "Mallet", "Gable", "Harp", "Inlet", "Jetty", "Knoll", "Ledge", "Mill",
  "Orchard", "Prairie", "Ridge", "Summit", "Thicket", "Vale", "Wharf", "Arbor",
  "Brook", "Cairn", "Delta", "Estuary", "Fjord", "Grove", "Hollow", "Isle",
  "Lagoon", "Marsh", "Oasis", "Pond", "Reef", "Shoal", "Tarn", "Thistle",
  "Acorn", "Bramble", "Compass", "Sextant", "Spindle", "Trellis", "Hearth", "Kettle",
];

export const CODENAME_SPACE = ADJECTIVES.length * NOUNS.length;

/** FNV-1a over UTF-16 code units with a final avalanche, so near-identical ids land far apart. */
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const slotOf = (listId, itemId) => hash(`${listId}:${itemId}`) % CODENAME_SPACE;
const nameAt = (slot) => `${ADJECTIVES[Math.floor(slot / NOUNS.length)]} ${NOUNS[slot % NOUNS.length]}`;

/** The codename a candidate gets when nothing else in its deck hashes to the same slot. */
export const codenameFor = (listId, itemId) => nameAt(slotOf(listId, itemId));

/**
 * One unique codename per candidate in a deck. Ids are placed in sorted order and a taken slot probes forward, so
 * the result depends only on the deck id and its set of item ids, never on request order, title, model or lineage.
 * Returns Map<itemId, codename>. A deck larger than the name space repeats names with a numeric suffix.
 */
export function codenamesForDeck(listId, itemIds) {
  const ids = [...new Set(itemIds)].sort();
  const taken = new Set();
  const names = new Map();
  for (const id of ids) {
    let slot = slotOf(listId, id);
    let lap = 1;
    while (taken.has(`${lap}:${slot}`)) {
      slot = (slot + 1) % CODENAME_SPACE;
      if (slot === slotOf(listId, id)) lap++;
    }
    taken.add(`${lap}:${slot}`);
    names.set(id, lap === 1 ? nameAt(slot) : `${nameAt(slot)} ${lap}`);
  }
  return names;
}
