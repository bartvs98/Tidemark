-- The end-of-run retry of rate-limited tag lists, per run: how long the run waited before
-- asking again, how many tag lists it asked for and how many came back fresh. Runs from
-- before it, and runs without a refusal, read 0.
ALTER TABLE check_runs ADD COLUMN retry_wait_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE check_runs ADD COLUMN retried INTEGER NOT NULL DEFAULT 0;
ALTER TABLE check_runs ADD COLUMN retried_fresh INTEGER NOT NULL DEFAULT 0;
