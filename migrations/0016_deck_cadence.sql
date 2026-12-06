ALTER TABLE lists ADD COLUMN cadence TEXT NOT NULL DEFAULT 'finite'
  CHECK (cadence IN ('finite', 'forever'));
