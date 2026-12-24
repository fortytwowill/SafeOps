-- A photo on an inspection answer is stored in the answer's array of file ids.
-- These partial indexes cover only the answers that have photos, so the owner
-- of one photo is found without reading every answer of the tenant.
CREATE INDEX IF NOT EXISTS "inspection_record_criteria_with_photos_idx"
  ON "inspection_record_criteria" USING btree ("tenant_id")
  WHERE "inspection_record_criteria"."photo_attachment_ids" <> '[]'::jsonb;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "equipment_inspection_record_criteria_with_photos_idx"
  ON "equipment_inspection_record_criteria" USING btree ("tenant_id")
  WHERE "equipment_inspection_record_criteria"."photo_attachment_ids" <> '[]'::jsonb;
