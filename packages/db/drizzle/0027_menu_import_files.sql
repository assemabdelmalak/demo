ALTER TYPE "public"."asset_kind" ADD VALUE 'menu_page';--> statement-breakpoint
ALTER TABLE "import_job_pages" DROP CONSTRAINT "import_job_pages_job_asset_page_uq";--> statement-breakpoint
ALTER TABLE "assets" DROP CONSTRAINT "assets_failure_reason_check";--> statement-breakpoint
DROP INDEX "import_job_pages_asset_id_idx";--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "page_count" integer;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD COLUMN "draft_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD COLUMN "delete_files_at" timestamp with time zone DEFAULT now() + interval '30 days' NOT NULL;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD COLUMN "files_deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "import_job_pages_import_job_id_idx" ON "import_job_pages" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "import_jobs_one_open_uq" ON "import_jobs" USING btree ("restaurant_id") WHERE "import_jobs"."status" in ('queued', 'processing', 'needs_review', 'applying');--> statement-breakpoint
CREATE INDEX "import_jobs_delete_files_at_idx" ON "import_jobs" USING btree ("delete_files_at") WHERE "import_jobs"."files_deleted_at" is null;--> statement-breakpoint
ALTER TABLE "import_job_pages" ADD CONSTRAINT "import_job_pages_asset_page_uq" UNIQUE("asset_id","page_index");--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_page_count_check" CHECK ("assets"."page_count" >= 1);--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_failure_reason_check" CHECK ("assets"."failure_reason" in ('missing', 'size_mismatch', 'type_mismatch', 'too_large', 'unreadable', 'processing_failed', 'too_small'));--> statement-breakpoint
ALTER TABLE "import_job_pages" ADD CONSTRAINT "import_job_pages_status_check" CHECK ("import_job_pages"."status" in ('queued', 'processing', 'done', 'failed'));--> statement-breakpoint
ALTER TABLE "import_job_pages" ADD CONSTRAINT "import_job_pages_page_index_check" CHECK ("import_job_pages"."page_index" >= 0);--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_draft_version_check" CHECK ("import_jobs"."draft_version" >= 0);--> statement-breakpoint

-- Hand-written (P6-T02.a, ADR-076). The worker's daily `db.maintenance` job deletes menu files past
-- their date, whatever organisation they are of. Row Level Security keeps the worker inside one
-- organisation per transaction, so these two narrow SECURITY DEFINER functions name the candidates:
-- two IDs, nothing else. Each one is then checked again and deleted in its own organisation's
-- transaction. Kinds are compared as text, because a value added to an enum cannot be used in the
-- transaction that adds it.
CREATE OR REPLACE FUNCTION worker_imports_past_keeping(max_imports integer)
  RETURNS TABLE (organization_id uuid, import_job_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  BEGIN ATOMIC
    SELECT j.organization_id, j.id
      FROM import_jobs j
     WHERE j.files_deleted_at IS NULL
       AND j.delete_files_at < now()
     ORDER BY j.delete_files_at, j.id
     LIMIT least(greatest(max_imports, 1), 500);
  END;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION worker_imports_past_keeping(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION worker_imports_past_keeping(integer) TO app_worker;
--> statement-breakpoint
-- Menu files uploaded and never used by an import. `image` files are not menu files.
CREATE OR REPLACE FUNCTION worker_unused_menu_files(uploaded_before timestamptz, max_files integer)
  RETURNS TABLE (organization_id uuid, asset_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  BEGIN ATOMIC
    SELECT a.organization_id, a.id
      FROM assets a
     WHERE a.kind::text IN ('menu_page', 'pdf', 'spreadsheet')
       AND a.deleted_at IS NULL
       AND a.created_at < uploaded_before
       AND NOT EXISTS (SELECT 1 FROM import_job_pages p WHERE p.asset_id = a.id)
     ORDER BY a.created_at, a.id
     LIMIT least(greatest(max_files, 1), 500);
  END;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION worker_unused_menu_files(timestamptz, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION worker_unused_menu_files(timestamptz, integer) TO app_worker;
