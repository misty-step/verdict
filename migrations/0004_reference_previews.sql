-- Late reference previews, generated from seed/lists.json by `node scripts/seed.mjs build`. Do not edit by hand.
-- Visual proof for aesthetic items captured after 0002_seed.sql shipped (public/media/references/<id>.webp).
-- Idempotent: json_set replaces only meta.preview on the listed items; votes and their triggers are untouched.

UPDATE items SET meta = json_set(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.preview', '/media/references/xai-grok.webp') WHERE list_id = 'references' AND id = 'xai-grok';
