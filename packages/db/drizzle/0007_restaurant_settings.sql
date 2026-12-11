ALTER TABLE "restaurants" ALTER COLUMN "ordering_mode" SET DEFAULT 'diner_with_approval';--> statement-breakpoint
ALTER TABLE "restaurants" ADD COLUMN "slug_changed_at" timestamp with time zone;--> statement-breakpoint

-- Hand-written (ADR-037). Slugs are unique across organisations, but Row Level Security hides
-- other organisations' restaurants, so "is this slug free?" cannot be answered with a tenant
-- query. This narrow SECURITY DEFINER function answers it with one boolean and nothing about who
-- holds a taken slug. Deleted restaurants keep their slug (the unique index covers them), so they
-- count as taken. Only the API calls it; the worker never chooses slugs.
CREATE OR REPLACE FUNCTION restaurant_slug_available(candidate citext) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  RETURN NOT EXISTS (SELECT FROM restaurants r WHERE r.slug = candidate);
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION restaurant_slug_available(citext) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION restaurant_slug_available(citext) TO app_runtime;
