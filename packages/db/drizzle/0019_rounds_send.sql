ALTER TABLE "order_rounds" ADD COLUMN "client_mutation_id" text;--> statement-breakpoint
ALTER TABLE "session_items" ADD COLUMN "price_changed_from_minor" integer;--> statement-breakpoint
ALTER TABLE "session_items" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
CREATE UNIQUE INDEX "order_rounds_submitter_mutation_uq" ON "order_rounds" USING btree ("submitted_by_participant_id","client_mutation_id") WHERE "order_rounds"."client_mutation_id" is not null;--> statement-breakpoint
ALTER TABLE "session_items" ADD CONSTRAINT "session_items_price_changed_from_check" CHECK ("session_items"."price_changed_from_minor" is null or "session_items"."price_changed_from_minor" >= 0);