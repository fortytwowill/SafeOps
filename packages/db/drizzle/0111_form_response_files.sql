-- Which stored files belong to the answers of a form response. Answers are JSON,
-- and row security keeps PostgreSQL from using a JSON index in a tenant's query
-- (the JSON operators are not leakproof), so the owner of a file is kept in a
-- table instead. A trigger fills it whenever answers are saved. A file stays with
-- its response after the answer changes: earlier signed versions still show it.
CREATE TABLE IF NOT EXISTS "form_response_files" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "response_id" uuid NOT NULL,
  "attachment_id" uuid NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "form_response_files_tenant_response_fk" FOREIGN KEY ("tenant_id", "response_id")
    REFERENCES "form_responses"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "att_tenant_form_response_files_attachment_id_c9580993"
    FOREIGN KEY ("tenant_id", "attachment_id")
    REFERENCES "attachments"("tenant_id", "id") ON DELETE CASCADE
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "form_response_files_attachment_response_ux"
  ON "form_response_files" USING btree ("tenant_id", "attachment_id", "response_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "form_response_files_response_idx"
  ON "form_response_files" USING btree ("tenant_id", "response_id");--> statement-breakpoint
ALTER TABLE "form_response_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "form_response_files" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "form_response_files";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "form_response_files"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Photo, sketch and signature answers hold {"attachmentId": ...} at any depth; an
-- external form holds a plain list of photo ids.
CREATE OR REPLACE FUNCTION "form_answer_file_ids"("answers" jsonb)
RETURNS SETOF uuid
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT DISTINCT (found.value #>> '{}')::uuid
  FROM (
    SELECT jsonb_path_query("answers", '$.**.attachmentId') AS value
    UNION ALL
    SELECT jsonb_path_query("answers", '$.__externalPhotoIds[*]')
  ) AS found
  WHERE pg_input_is_valid(found.value #>> '{}', 'uuid')
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "record_form_response_files"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO "form_response_files" ("tenant_id", "response_id", "attachment_id")
  SELECT NEW."tenant_id", NEW."id", file."id"
  FROM "attachments" AS file
  WHERE file."tenant_id" = NEW."tenant_id"
    AND file."id" IN (
      SELECT "form_answer_file_ids"(NEW."data")
      UNION
      SELECT "form_answer_file_ids"(NEW."draft_data")
    )
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "form_responses_record_files"
  AFTER INSERT OR UPDATE OF "data", "draft_data" ON "form_responses"
  FOR EACH ROW EXECUTE FUNCTION "record_form_response_files"();--> statement-breakpoint
-- Responses saved earlier. These tables carry tenant RLS, so each tenant is
-- filled in its own context.
DO $$
DECLARE
  tenant uuid;
  previous_tenant text := current_setting('app.tenant_id', true);
BEGIN
  FOR tenant IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', tenant::text, true);
    INSERT INTO "form_response_files" ("tenant_id", "response_id", "attachment_id")
    SELECT DISTINCT response."tenant_id", response."id", file."id"
    FROM "form_responses" AS response
    CROSS JOIN LATERAL (
      SELECT "form_answer_file_ids"(response."data") AS id
      UNION
      SELECT "form_answer_file_ids"(response."draft_data")
    ) AS answer
    INNER JOIN "attachments" AS file
      ON file."tenant_id" = response."tenant_id" AND file."id" = answer.id
    WHERE response."tenant_id" = tenant
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(previous_tenant, ''), true);
END $$;
