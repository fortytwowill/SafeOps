-- Sign-in, invitation and password reset emails carry a one-time link. New ones
-- are logged without their content; this clears the content logged earlier. The
-- rule is `holdsSignInLink` in packages/jobs/src/queues/email.ts. The rows, their
-- sizes and every other column stay.
--
-- Some of these rows have no tenant, so no tenant context can reach them. FORCE
-- is lifted for the owner role only, inside the migration's transaction.
ALTER TABLE "email_log" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "email_log"
SET "html_body" = NULL, "text_body" = NULL
WHERE ("html_body" IS NOT NULL OR "text_body" IS NOT NULL)
  AND (
    "category_key" = 'auth'
    OR strpos("html_body", '/api/auth/') > 0
    OR strpos("text_body", '/api/auth/') > 0
  );--> statement-breakpoint
ALTER TABLE "email_log" FORCE ROW LEVEL SECURITY;
