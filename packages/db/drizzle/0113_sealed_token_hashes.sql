-- Printed badge and certificate tokens are stored sealed from here on, so lookups go
-- through a hash. migrate.ts seals the existing rows after this migration.
ALTER TABLE "people" ADD COLUMN IF NOT EXISTS "badge_token_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "people_badge_token_hash_ux"
  ON "people" USING btree ("badge_token_hash") WHERE "badge_token_hash" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "training_certificates" ADD COLUMN IF NOT EXISTS "verify_token_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "training_certificates_verify_token_hash_ux"
  ON "training_certificates" USING btree ("verify_token_hash");--> statement-breakpoint
ALTER TABLE "training_skill_certificates" ADD COLUMN IF NOT EXISTS "verify_token_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "training_skill_certificates_verify_token_hash_ux"
  ON "training_skill_certificates" USING btree ("verify_token_hash");
