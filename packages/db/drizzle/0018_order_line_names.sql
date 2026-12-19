ALTER TABLE "session_items" ADD COLUMN "variant_name_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "session_items" ADD COLUMN "removed_ingredients_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "session_items" ADD COLUMN "kitchen_station_id" uuid;--> statement-breakpoint
ALTER TABLE "session_items" ADD COLUMN "kitchen_station_name_snapshot" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "session_items_participant_mutation_uq" ON "session_items" USING btree ("participant_id","client_mutation_id") WHERE "session_items"."client_mutation_id" is not null;