-- Tenant-qualified foreign keys for the last 21 single-column references, so a row
-- cannot point at another tenant's parent. Each new constraint is added and validated
-- before the old one is dropped. VALIDATE fails, and nothing changes, if such a row
-- already exists (FORCE is off while it runs, see below).
CREATE UNIQUE INDEX IF NOT EXISTS "insight_dashboards_tenant_id_id_ux"
  ON "insight_dashboards" USING btree ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "journal_entries_tenant_id_id_ux"
  ON "journal_entries" USING btree ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "safe_distance_records_tenant_id_id_ux"
  ON "safe_distance_records" USING btree ("tenant_id", "id");
--> statement-breakpoint
-- The owner these statements run as is subject to FORCE ROW LEVEL SECURITY and has no
-- tenant here, so VALIDATE would check zero rows and pass. Relaxed for this transaction.
ALTER TABLE "ca_complete_steps" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ca_photos" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "corrective_actions" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_templates" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insight_dashboard_pins" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insight_dashboards" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "journal_entries" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "journal_entry_photos" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "journal_entry_tags" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "journal_tags" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "org_units" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pdf_templates" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "people" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "safe_distance_records" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "safe_distance_segments" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant_users" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ca_complete_steps" ADD CONSTRAINT "ca_complete_steps_tenant_ca_fk" FOREIGN KEY ("tenant_id", "ca_id")
  REFERENCES "corrective_actions" ("tenant_id", "id") ON DELETE CASCADE NOT VALID;
--> statement-breakpoint
ALTER TABLE "ca_complete_steps" VALIDATE CONSTRAINT "ca_complete_steps_tenant_ca_fk";
--> statement-breakpoint
ALTER TABLE "ca_complete_steps" DROP CONSTRAINT "ca_complete_steps_ca_id_corrective_actions_id_fk";
--> statement-breakpoint
ALTER TABLE "ca_complete_steps" ADD CONSTRAINT "ca_complete_steps_tenant_completed_by_fk" FOREIGN KEY ("tenant_id", "completed_by_tenant_user_id")
  REFERENCES "tenant_users" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "ca_complete_steps" VALIDATE CONSTRAINT "ca_complete_steps_tenant_completed_by_fk";
--> statement-breakpoint
ALTER TABLE "ca_complete_steps" DROP CONSTRAINT "ca_complete_steps_completed_by_tenant_user_id_tenant_users_id_f";
--> statement-breakpoint
ALTER TABLE "ca_photos" ADD CONSTRAINT "ca_photos_tenant_ca_fk" FOREIGN KEY ("tenant_id", "ca_id")
  REFERENCES "corrective_actions" ("tenant_id", "id") ON DELETE CASCADE NOT VALID;
--> statement-breakpoint
ALTER TABLE "ca_photos" VALIDATE CONSTRAINT "ca_photos_tenant_ca_fk";
--> statement-breakpoint
ALTER TABLE "ca_photos" DROP CONSTRAINT "ca_photos_ca_id_corrective_actions_id_fk";
--> statement-breakpoint
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_tenant_assigned_by_fk" FOREIGN KEY ("tenant_id", "assigned_by_tenant_user_id")
  REFERENCES "tenant_users" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "corrective_actions" VALIDATE CONSTRAINT "corrective_actions_tenant_assigned_by_fk";
--> statement-breakpoint
ALTER TABLE "corrective_actions" DROP CONSTRAINT "corrective_actions_assigned_by_tenant_user_id_tenant_users_id_f";
--> statement-breakpoint
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_tenant_owner_fk" FOREIGN KEY ("tenant_id", "owner_tenant_user_id")
  REFERENCES "tenant_users" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "corrective_actions" VALIDATE CONSTRAINT "corrective_actions_tenant_owner_fk";
--> statement-breakpoint
ALTER TABLE "corrective_actions" DROP CONSTRAINT "corrective_actions_owner_tenant_user_id_tenant_users_id_fk";
--> statement-breakpoint
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_tenant_site_fk" FOREIGN KEY ("tenant_id", "site_org_unit_id")
  REFERENCES "org_units" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "corrective_actions" VALIDATE CONSTRAINT "corrective_actions_tenant_site_fk";
--> statement-breakpoint
ALTER TABLE "corrective_actions" DROP CONSTRAINT "corrective_actions_site_org_unit_id_org_units_id_fk";
--> statement-breakpoint
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_tenant_verified_by_fk" FOREIGN KEY ("tenant_id", "verified_by_tenant_user_id")
  REFERENCES "tenant_users" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "corrective_actions" VALIDATE CONSTRAINT "corrective_actions_tenant_verified_by_fk";
--> statement-breakpoint
ALTER TABLE "corrective_actions" DROP CONSTRAINT "corrective_actions_verified_by_tenant_user_id_tenant_users_id_f";
--> statement-breakpoint
ALTER TABLE "email_templates" ADD CONSTRAINT "email_templates_tenant_created_by_fk" FOREIGN KEY ("tenant_id", "created_by_tenant_user_id")
  REFERENCES "tenant_users" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "email_templates" VALIDATE CONSTRAINT "email_templates_tenant_created_by_fk";
--> statement-breakpoint
ALTER TABLE "email_templates" DROP CONSTRAINT "email_templates_created_by_tenant_user_id_tenant_users_id_fk";
--> statement-breakpoint
ALTER TABLE "insight_dashboard_pins" ADD CONSTRAINT "insight_dashboard_pins_tenant_dashboard_fk" FOREIGN KEY ("tenant_id", "dashboard_id")
  REFERENCES "insight_dashboards" ("tenant_id", "id") ON DELETE CASCADE NOT VALID;
--> statement-breakpoint
ALTER TABLE "insight_dashboard_pins" VALIDATE CONSTRAINT "insight_dashboard_pins_tenant_dashboard_fk";
--> statement-breakpoint
ALTER TABLE "insight_dashboard_pins" DROP CONSTRAINT "insight_dashboard_pins_dashboard_id_insight_dashboards_id_fk";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_created_by_fk" FOREIGN KEY ("tenant_id", "created_by_tenant_user_id")
  REFERENCES "tenant_users" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_tenant_created_by_fk";
--> statement-breakpoint
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_created_by_tenant_user_id_tenant_users_id_fk";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_person_fk" FOREIGN KEY ("tenant_id", "person_id")
  REFERENCES "people" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_tenant_person_fk";
--> statement-breakpoint
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_person_id_people_id_fk";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_site_fk" FOREIGN KEY ("tenant_id", "site_org_unit_id")
  REFERENCES "org_units" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_tenant_site_fk";
--> statement-breakpoint
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_site_org_unit_id_org_units_id_fk";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_supervisor_fk" FOREIGN KEY ("tenant_id", "supervisor_person_id")
  REFERENCES "people" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_tenant_supervisor_fk";
--> statement-breakpoint
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_supervisor_person_id_people_id_fk";
--> statement-breakpoint
ALTER TABLE "journal_entry_photos" ADD CONSTRAINT "journal_entry_photos_tenant_entry_fk" FOREIGN KEY ("tenant_id", "entry_id")
  REFERENCES "journal_entries" ("tenant_id", "id") ON DELETE CASCADE NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entry_photos" VALIDATE CONSTRAINT "journal_entry_photos_tenant_entry_fk";
--> statement-breakpoint
ALTER TABLE "journal_entry_photos" DROP CONSTRAINT "journal_entry_photos_entry_id_journal_entries_id_fk";
--> statement-breakpoint
ALTER TABLE "journal_entry_tags" ADD CONSTRAINT "journal_entry_tags_tenant_entry_fk" FOREIGN KEY ("tenant_id", "entry_id")
  REFERENCES "journal_entries" ("tenant_id", "id") ON DELETE CASCADE NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entry_tags" VALIDATE CONSTRAINT "journal_entry_tags_tenant_entry_fk";
--> statement-breakpoint
ALTER TABLE "journal_entry_tags" DROP CONSTRAINT "journal_entry_tags_entry_id_journal_entries_id_fk";
--> statement-breakpoint
ALTER TABLE "journal_tags" ADD CONSTRAINT "journal_tags_tenant_created_by_fk" FOREIGN KEY ("tenant_id", "created_by_tenant_user_id")
  REFERENCES "tenant_users" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_tags" VALIDATE CONSTRAINT "journal_tags_tenant_created_by_fk";
--> statement-breakpoint
ALTER TABLE "journal_tags" DROP CONSTRAINT "journal_tags_created_by_tenant_user_id_tenant_users_id_fk";
--> statement-breakpoint
ALTER TABLE "pdf_templates" ADD CONSTRAINT "pdf_templates_tenant_created_by_fk" FOREIGN KEY ("tenant_id", "created_by_tenant_user_id")
  REFERENCES "tenant_users" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "pdf_templates" VALIDATE CONSTRAINT "pdf_templates_tenant_created_by_fk";
--> statement-breakpoint
ALTER TABLE "pdf_templates" DROP CONSTRAINT "pdf_templates_created_by_tenant_user_id_tenant_users_id_fk";
--> statement-breakpoint
ALTER TABLE "safe_distance_records" ADD CONSTRAINT "safe_distance_records_tenant_operator_fk" FOREIGN KEY ("tenant_id", "operator_person_id")
  REFERENCES "people" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "safe_distance_records" VALIDATE CONSTRAINT "safe_distance_records_tenant_operator_fk";
--> statement-breakpoint
ALTER TABLE "safe_distance_records" DROP CONSTRAINT "safe_distance_records_operator_person_id_people_id_fk";
--> statement-breakpoint
ALTER TABLE "safe_distance_records" ADD CONSTRAINT "safe_distance_records_tenant_site_fk" FOREIGN KEY ("tenant_id", "site_org_unit_id")
  REFERENCES "org_units" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "safe_distance_records" VALIDATE CONSTRAINT "safe_distance_records_tenant_site_fk";
--> statement-breakpoint
ALTER TABLE "safe_distance_records" DROP CONSTRAINT "safe_distance_records_site_org_unit_id_org_units_id_fk";
--> statement-breakpoint
ALTER TABLE "safe_distance_records" ADD CONSTRAINT "safe_distance_records_tenant_supervisor_fk" FOREIGN KEY ("tenant_id", "supervisor_tenant_user_id")
  REFERENCES "tenant_users" ("tenant_id", "id") NOT VALID;
--> statement-breakpoint
ALTER TABLE "safe_distance_records" VALIDATE CONSTRAINT "safe_distance_records_tenant_supervisor_fk";
--> statement-breakpoint
ALTER TABLE "safe_distance_records" DROP CONSTRAINT "safe_distance_records_supervisor_tenant_user_id_tenant_users_id";
--> statement-breakpoint
ALTER TABLE "safe_distance_segments" ADD CONSTRAINT "safe_distance_segments_tenant_record_fk" FOREIGN KEY ("tenant_id", "record_id")
  REFERENCES "safe_distance_records" ("tenant_id", "id") ON DELETE CASCADE NOT VALID;
--> statement-breakpoint
ALTER TABLE "safe_distance_segments" VALIDATE CONSTRAINT "safe_distance_segments_tenant_record_fk";
--> statement-breakpoint
ALTER TABLE "safe_distance_segments" DROP CONSTRAINT "safe_distance_segments_record_id_safe_distance_records_id_fk";
--> statement-breakpoint
ALTER TABLE "ca_complete_steps" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ca_photos" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "corrective_actions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_templates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insight_dashboard_pins" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insight_dashboards" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "journal_entries" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "journal_entry_photos" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "journal_entry_tags" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "journal_tags" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "org_units" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pdf_templates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "people" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "safe_distance_records" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "safe_distance_segments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant_users" FORCE ROW LEVEL SECURITY;
