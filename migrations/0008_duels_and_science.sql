CREATE TABLE IF NOT EXISTS duels (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  lane TEXT NOT NULL CHECK (lane IN ('human', 'frontier_agent')),
  varied_factor TEXT NOT NULL,
  base_sha TEXT,
  arm_a_json TEXT NOT NULL,
  arm_b_json TEXT NOT NULL,
  blind_order TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled', 'cancelled')),
  created_at TEXT NOT NULL,
  settled_at TEXT,
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS duel_votes (
  vote_id TEXT PRIMARY KEY NOT NULL,
  duel_id TEXT NOT NULL REFERENCES duels(id),
  lane TEXT NOT NULL CHECK (lane IN ('human', 'frontier_agent')),
  judge_id TEXT NOT NULL,
  judge_family TEXT,
  judge_model TEXT,
  winner_slot TEXT NOT NULL CHECK (winner_slot IN ('A', 'B', 'tie')),
  winner_arm TEXT NOT NULL,
  rationale TEXT,
  signature_sha256 TEXT NOT NULL CHECK (length(signature_sha256) = 64),
  created_at TEXT NOT NULL,
  UNIQUE (duel_id, judge_id)
);

-- Public showcase uses fixed demo IDs. Workspace data never feeds the showcase.
INSERT OR IGNORE INTO duels (id, title, lane, varied_factor, base_sha, arm_a_json, arm_b_json, blind_order, status, created_at, settled_at) VALUES
  ('demo-retry-copy', 'Which retry message is clearer?', 'human', 'prompt', NULL, '{"builder_family":"anthropic","builder_model":"claude-fable-5-2","factors":{"model":"claude-fable-5-2","prompt":"State the problem"},"payload":{"title":"We couldn’t save your changes","body":"Something interrupted the save. Try again in a moment."}}', '{"builder_family":"anthropic","builder_model":"claude-fable-5-2","factors":{"model":"claude-fable-5-2","prompt":"Lead with recovery"},"payload":{"title":"Your changes are still here","body":"Reconnect to the internet, then select Save to finish."}}', '{"A":"b","B":"a"}', 'open', '2026-12-04T12:00:00.000Z', NULL);
INSERT OR IGNORE INTO duels (id, title, lane, varied_factor, base_sha, arm_a_json, arm_b_json, blind_order, status, created_at, settled_at) VALUES
  ('demo-review-handoff', 'Which handoff makes the next step clearer?', 'frontier_agent', 'model', NULL, '{"builder_family":"anthropic","builder_model":"claude-fable-5-2","factors":{"model":"claude-fable-5-2","prompt":"Summarize the handoff"},"payload":{"title":"Check the billing totals","body":"Compare the invoice totals against last month before approving the batch. Flag duplicate charges."}}', '{"builder_family":"openai","builder_model":"gpt-6.2-astra","factors":{"model":"gpt-6.2-astra","prompt":"Summarize the handoff"},"payload":{"title":"Review the invoice batch","body":"Before approving, check for duplicates and any total that changed by more than ten percent."}}', '{"A":"a","B":"b"}', 'open', '2026-12-04T12:00:00.000Z', NULL);
INSERT OR IGNORE INTO duels (id, title, lane, varied_factor, base_sha, arm_a_json, arm_b_json, blind_order, status, created_at, settled_at) VALUES
  ('demo-release-note', 'Which release note is easier to scan?', 'human', 'skill', NULL, '{"builder_family":"anthropic","builder_model":"claude-fable-5-2","factors":{"model":"claude-fable-5-2","skill":"Standard draft"},"payload":{"title":"Changes to CSV exports","body":"Date formats now use UTC, and export files are smaller when there are empty rows."}}', '{"builder_family":"anthropic","builder_model":"claude-fable-5-2","factors":{"model":"claude-fable-5-2","skill":"Plain-language edit"},"payload":{"title":"CSV exports now use UTC","body":"Dates use the same time zone for everyone. Export files are smaller because blank rows are omitted."}}', '{"A":"b","B":"a"}', 'settled', '2026-12-04T12:00:00.000Z', '2026-12-04T14:00:00.000Z');

INSERT OR IGNORE INTO duel_votes (vote_id, duel_id, lane, judge_id, judge_family, judge_model, winner_slot, winner_arm, rationale, signature_sha256, created_at)
SELECT 'demo-vote-1', 'demo-release-note', 'human', 'demo-reader-1', NULL, NULL, 'A', 'b', NULL, '977e7c7cc75afc71f055ac2048c802c46905b87ec15dba983334409e4a269be1', '2026-12-04T13:00:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM duel_votes WHERE vote_id = 'demo-vote-1')
UNION ALL SELECT 'demo-vote-2', 'demo-release-note', 'human', 'demo-reader-2', NULL, NULL, 'B', 'a', NULL, 'd987797c14b463aae3aeb384a6c36a07928c9204676701bce5d7c0cbc6f82725', '2026-12-04T13:01:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM duel_votes WHERE vote_id = 'demo-vote-2')
UNION ALL SELECT 'demo-vote-3', 'demo-release-note', 'human', 'demo-reader-3', NULL, NULL, 'A', 'b', NULL, '6b47834f2eb1d27b514d0e44cd88fd30db411a9cb2fb5488c3cb68a013bf5bd6', '2026-12-04T13:02:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM duel_votes WHERE vote_id = 'demo-vote-3')
UNION ALL SELECT 'demo-vote-4', 'demo-release-note', 'human', 'demo-reader-4', NULL, NULL, 'tie', 'tie', NULL, 'f026876087ecfaf5b35d00d5d794aaa824f8f5407df700a0890928e83abf2745', '2026-12-04T13:03:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM duel_votes WHERE vote_id = 'demo-vote-4')
UNION ALL SELECT 'demo-vote-5', 'demo-release-note', 'human', 'demo-reader-5', NULL, NULL, 'A', 'b', NULL, 'e6e84a48993b695afeb751362306372cf1f49ba88d848a003201ae49338f2007', '2026-12-04T13:04:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM duel_votes WHERE vote_id = 'demo-vote-5');

CREATE TRIGGER IF NOT EXISTS duel_votes_no_update
BEFORE UPDATE ON duel_votes
BEGIN SELECT RAISE(ABORT, 'Duel votes are append-only'); END;

CREATE TRIGGER IF NOT EXISTS duel_votes_no_delete
BEFORE DELETE ON duel_votes
BEGIN SELECT RAISE(ABORT, 'Duel votes are append-only'); END;

-- Guard REPLACE as well as UPDATE/DELETE, without requiring recursive triggers.
CREATE TRIGGER IF NOT EXISTS duel_votes_no_replace
BEFORE INSERT ON duel_votes
WHEN EXISTS (SELECT 1 FROM duel_votes WHERE vote_id = NEW.vote_id OR (duel_id = NEW.duel_id AND judge_id = NEW.judge_id))
BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER IF NOT EXISTS duel_votes_open_lane
BEFORE INSERT ON duel_votes
WHEN NOT EXISTS (
  SELECT 1 FROM duels WHERE id = NEW.duel_id AND status = 'open' AND lane = NEW.lane
    AND NEW.winner_arm = CASE NEW.winner_slot WHEN 'tie' THEN 'tie' ELSE json_extract(blind_order, '$.' || NEW.winner_slot) END
)
BEGIN SELECT RAISE(ABORT, 'Vote must match an open duel, lane and slot'); END;
