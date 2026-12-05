CREATE TABLE item_promotions (
  list_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('evolve', 'ship_ready', 'hold')),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (list_id, item_id)
);
