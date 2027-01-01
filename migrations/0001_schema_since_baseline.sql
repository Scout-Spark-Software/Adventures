-- IF NOT EXISTS: `drizzle-kit push` already added this column wherever PR 106 was deployed before
-- migrations took over.
ALTER TABLE "user_profiles" ADD COLUMN IF NOT EXISTS "share_unit_publicly" boolean DEFAULT false NOT NULL;
