import { StoreError } from "./store.mjs";

export const TASTE_TAGS = Object.freeze([
  "Clearer offer", "Too wordy", "Better motion", "Stronger hierarchy", "Better footer", "Brand fit",
]);

export function validateTaste({ taste_note, taste_tags }) {
  if (taste_note != null && typeof taste_note !== "string") {
    throw new StoreError("Taste note must be text.", 400);
  }
  const note = taste_note?.trim() || null;
  if (note && (note.length > 280 || /[\r\n\u0085\u2028\u2029]/.test(note))) {
    throw new StoreError("Taste note must be one line of at most 280 characters.", 400);
  }
  let tags = null;
  if (taste_tags != null) {
    if (!Array.isArray(taste_tags) || taste_tags.length > TASTE_TAGS.length ||
        taste_tags.some((tag) => !TASTE_TAGS.includes(tag))) {
      throw new StoreError("Choose up to six supported taste tags.", 400);
    }
    const selected = TASTE_TAGS.filter((tag) => taste_tags.includes(tag));
    if (selected.length) tags = selected;
  }
  return { taste_note: note, taste_tags: tags };
}
