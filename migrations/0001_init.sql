-- Verdict v0.1 schema (Cloudflare D1 / SQLite).
-- The vote log is the truth (PRODUCT.md doctrine 1): `votes` is append-only, enforced here by triggers, so no code
-- path can edit or delete a judgment. Undo appends a `retract` row. Ratings are never stored; they are views.

CREATE TABLE lists (
  id          TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description TEXT NOT NULL DEFAULT '',
  source      TEXT NOT NULL DEFAULT '',
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

CREATE TABLE lenses (
  list_id    TEXT NOT NULL REFERENCES lists(id),
  id         TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 64),
  title      TEXT NOT NULL,
  question   TEXT NOT NULL,
  k          INTEGER NOT NULL DEFAULT 32,
  filter     TEXT,
  position   INTEGER NOT NULL DEFAULT 0,
  archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (list_id, id)
);

CREATE TABLE items (
  list_id    TEXT NOT NULL REFERENCES lists(id),
  id         TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 128),
  title      TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('text', 'url', 'image', 'html')),
  body       TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 600),
  url        TEXT,
  meta       TEXT NOT NULL DEFAULT '{}',
  position   INTEGER NOT NULL DEFAULT 0,
  retired    INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (list_id, id)
);

-- One row per judgment (kind = 'vote') or undo (kind = 'retract'). `id` is the order of record (seq).
CREATE TABLE votes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id    TEXT NOT NULL,
  lens_id    TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'vote' CHECK (kind IN ('vote', 'retract')),
  left_id    TEXT,
  right_id   TEXT,
  outcome    TEXT CHECK (outcome IN ('left', 'right', 'tie')),
  note       TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500),
  judge      TEXT NOT NULL CHECK (length(judge) BETWEEN 1 AND 320),
  ms         INTEGER CHECK (ms IS NULL OR ms >= 0),
  retracts   INTEGER REFERENCES votes(id),
  created_at TEXT NOT NULL,
  CHECK (
    (kind = 'vote' AND left_id IS NOT NULL AND right_id IS NOT NULL AND left_id <> right_id
      AND outcome IS NOT NULL AND retracts IS NULL)
    OR
    (kind = 'retract' AND retracts IS NOT NULL AND left_id IS NULL AND right_id IS NULL
      AND outcome IS NULL AND note IS NULL AND ms IS NULL)
  )
);

CREATE INDEX votes_by_list_lens ON votes (list_id, lens_id, id);

-- A vote can be retracted at most once ([LOG-2]); a concurrent second undo fails here instead of double-counting.
CREATE UNIQUE INDEX votes_one_retraction ON votes (retracts) WHERE kind = 'retract';

-- A retraction must name an earlier vote by the same judge in the same list and lens ([LOG-2]).
CREATE TRIGGER votes_retract_names_own_vote
BEFORE INSERT ON votes
WHEN NEW.kind = 'retract'
BEGIN
  SELECT RAISE(ABORT, 'retract must name a vote by the same judge in the same list and lens')
  WHERE NOT EXISTS (
    SELECT 1 FROM votes t
    WHERE t.id = NEW.retracts AND t.kind = 'vote'
      AND t.judge = NEW.judge AND t.list_id = NEW.list_id AND t.lens_id = NEW.lens_id
  );
END;

-- Append-only ([LOG-1]): history is never edited or erased.
CREATE TRIGGER votes_append_only_no_update
BEFORE UPDATE ON votes
BEGIN
  SELECT RAISE(ABORT, 'votes is append-only: judgments are never edited');
END;

CREATE TRIGGER votes_append_only_no_delete
BEFORE DELETE ON votes
BEGIN
  SELECT RAISE(ABORT, 'votes is append-only: judgments are never deleted');
END;

-- The log with each vote's retraction resolved: `retracted_by` is derived, never stored, so votes stay immutable.
CREATE VIEW vote_log AS
SELECT
  v.id, v.list_id, v.lens_id, v.kind, v.left_id, v.right_id, v.outcome, v.note, v.judge, v.ms, v.retracts,
  (SELECT r.id FROM votes r WHERE r.kind = 'retract' AND r.retracts = v.id) AS retracted_by,
  v.created_at
FROM votes v;
