ALTER TABLE items ADD COLUMN generation INTEGER
  CHECK (generation IS NULL OR (typeof(generation) = 'integer' AND generation > 0));
ALTER TABLE items ADD COLUMN parent_id TEXT;
ALTER TABLE items ADD COLUMN origin TEXT
  CHECK (origin IS NULL OR origin IN ('survivor', 'mutation', 'wildcard'));
