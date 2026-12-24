-- The lessons that use a library item decide who may open the item's file.
CREATE INDEX IF NOT EXISTS "training_lessons_content_item_idx"
  ON "training_lessons" USING btree ("tenant_id", "content_item_id");
