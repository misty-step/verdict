-- Sharpened explicit lens questions, generated from seed/lists.json by `node scripts/seed.mjs build`. Do not edit by hand.
-- Makes every judging dimension unmistakable across Admired companies, Naming atlas, and Aesthetic references.
-- Idempotent: updates only lenses.question for seeded lenses; items and append-only votes are untouched.

UPDATE lenses SET question = 'Which company''s aesthetic craft — typography, visual restraint, motion, and surface polish — would you rather study?' WHERE list_id = 'companies' AND id = 'aesthetic';
UPDATE lenses SET question = 'Which company''s product & business model — what they build, how value compounds, and how they win customers — do you admire more?' WHERE list_id = 'companies' AND id = 'product';
UPDATE lenses SET question = 'Which company''s way of working — org craft, engineering velocity, team size, and operating culture — do you admire more?' WHERE list_id = 'companies' AND id = 'work';
UPDATE lenses SET question = 'Which name carries more authority and staying power for a flagship software product?' WHERE list_id = 'names' AND id = 'product-name';
UPDATE lenses SET question = 'Which name fits a sharp developer CLI or agent infrastructure engine better?' WHERE list_id = 'names' AND id = 'systems-tool';
UPDATE lenses SET question = 'Which name is easier to pronounce, spell, and remember after hearing it aloud?' WHERE list_id = 'names' AND id = 'memorable';
UPDATE lenses SET question = 'Which reference achieves stronger editorial restraint — hierarchy, whitespace, and quiet typographic clarity?' WHERE list_id = 'references' AND id = 'editorial';
UPDATE lenses SET question = 'Which reference handles rich operational information density without clutter or fatigue?' WHERE list_id = 'references' AND id = 'density';
UPDATE lenses SET question = 'Which reference feels warmer, calmer, and more timeless — like a well-made physical instrument?' WHERE list_id = 'references' AND id = 'warmth';
