-- Default permissions an administrator removed from a built-in role, so the next
-- migration does not add them back.
ALTER TABLE "roles" ADD COLUMN IF NOT EXISTS "removed_permissions" jsonb DEFAULT '[]'::jsonb NOT NULL;
