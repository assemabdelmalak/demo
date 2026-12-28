CREATE TABLE "ai_spend" (
	"month" text PRIMARY KEY NOT NULL,
	"reserved_micros" bigint DEFAULT 0 NOT NULL,
	"spent_micros" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_spend_month_check" CHECK ("ai_spend"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "ai_spend_amounts_check" CHECK ("ai_spend"."reserved_micros" >= 0 and "ai_spend"."spent_micros" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ai_spend_holds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"month" text NOT NULL,
	"feature" text NOT NULL,
	"model" text NOT NULL,
	"max_cost_micros" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ai_spend_holds_max_cost_check" CHECK ("ai_spend_holds"."max_cost_micros" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ai_spend_holds" ADD CONSTRAINT "ai_spend_holds_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_spend_holds" ADD CONSTRAINT "ai_spend_holds_month_ai_spend_month_fk" FOREIGN KEY ("month") REFERENCES "public"."ai_spend"("month") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_spend_holds_organization_id_idx" ON "ai_spend_holds" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ai_spend_holds_expires_at_idx" ON "ai_spend_holds" USING btree ("expires_at");--> statement-breakpoint

-- Hand-written (P6-T01.b, ADR-075). Only the worker calls a model, so only the worker keeps these
-- books. `ai_spend` is the platform's own and has no organisation; a hold belongs to the one its
-- call is for.
GRANT SELECT, INSERT, UPDATE ON ai_spend TO app_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON ai_spend_holds TO app_worker;
--> statement-breakpoint
-- Like the worker's other tables: the API may look at its own organisation's rows, never write.
GRANT SELECT ON ai_spend_holds TO app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_spend, ai_spend_holds TO app_admin;
--> statement-breakpoint
SELECT enable_tenant_rls('ai_spend_holds');
--> statement-breakpoint
-- A worker that died during a call leaves its hold behind, and any other worker has to find it,
-- whatever organisation it is of. Row Level Security keeps the worker inside one organisation per
-- transaction, so this narrow SECURITY DEFINER function names the holds that ran out: two IDs,
-- nothing else. Each one is then settled in its own organisation's transaction.
CREATE OR REPLACE FUNCTION worker_expired_ai_spend_holds(max_holds integer)
  RETURNS TABLE (organization_id uuid, hold_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  BEGIN ATOMIC
    SELECT h.organization_id, h.id
      FROM ai_spend_holds h
     WHERE h.expires_at < now()
     ORDER BY h.expires_at, h.id
     LIMIT least(greatest(max_holds, 1), 500);
  END;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION worker_expired_ai_spend_holds(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION worker_expired_ai_spend_holds(integer) TO app_worker;
