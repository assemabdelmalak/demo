-- P5-T02.a (ADR-070, ADR-071): how a table splits its bill, and the "I'll pay for…" notes people
-- leave for staff. The grants and Row Level Security at the end are written by hand (ADR-022).
CREATE TABLE "payment_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"payer_participant_id" uuid NOT NULL,
	"for_participant_ids" uuid[] NOT NULL,
	"method_hint" "payment_method",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "payment_notes_for_participant_ids_check" CHECK (cardinality("payment_notes"."for_participant_ids") between 1 and 20)
);
--> statement-breakpoint
ALTER TABLE "table_sessions" ADD COLUMN "split_include_everyone" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD COLUMN "custom_split" jsonb;--> statement-breakpoint
ALTER TABLE "payment_notes" ADD CONSTRAINT "payment_notes_restaurant_fk" FOREIGN KEY ("organization_id","restaurant_id") REFERENCES "public"."restaurants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_notes" ADD CONSTRAINT "payment_notes_session_fk" FOREIGN KEY ("organization_id","session_id") REFERENCES "public"."table_sessions"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_notes" ADD CONSTRAINT "payment_notes_payer_fk" FOREIGN KEY ("organization_id","payer_participant_id") REFERENCES "public"."session_participants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_notes_session_id_idx" ON "payment_notes" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_notes_live_payer_uq" ON "payment_notes" USING btree ("payer_participant_id") WHERE "payment_notes"."withdrawn_at" is null;--> statement-breakpoint
-- The API writes and withdraws notes and never deletes one; the worker only reads them.
GRANT SELECT, INSERT, UPDATE ON payment_notes TO app_runtime;
--> statement-breakpoint
GRANT SELECT ON payment_notes TO app_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON payment_notes TO app_admin;
--> statement-breakpoint
SELECT enable_tenant_rls('public.payment_notes');
