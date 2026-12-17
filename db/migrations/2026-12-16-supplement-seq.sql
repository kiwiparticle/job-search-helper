-- One time, before the code that writes supplement `seq` ships: npx wrangler d1 execute job-search --remote --file db/migrations/2026-12-16-supplement-seq.sql
ALTER TABLE supplement ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS supplement_seq ON supplement (seq);
