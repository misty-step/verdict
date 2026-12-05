-- Historical votes retain their original meaning. Both weak uses the existing tie slot.
ALTER TABLE votes ADD COLUMN conviction TEXT CHECK (
  conviction IS NULL OR (kind = 'vote' AND (
    (conviction = 'clear') OR
    (conviction = 'edge' AND outcome IN ('left', 'right')) OR
    (conviction = 'both_weak' AND outcome = 'tie')
  ))
);

ALTER TABLE duel_votes ADD COLUMN conviction TEXT CHECK (
  conviction IS NULL OR conviction = 'clear' OR
  (conviction = 'edge' AND winner_slot IN ('A', 'B')) OR
  (conviction = 'both_weak' AND winner_slot = 'tie')
);
