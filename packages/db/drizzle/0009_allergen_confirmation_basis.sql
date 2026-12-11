ALTER TYPE "public"."item_tag" ADD VALUE 'free';--> statement-breakpoint
ALTER TABLE "menu_item_allergens" ADD COLUMN "status_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "menu_items" ADD COLUMN "allergens_basis_hash" text;--> statement-breakpoint
-- ADR-039: a status other than unknown, or a confirmed one, was set by someone; record when as
-- well as we can (the confirmation time, else the row's last change) before the checks apply.
UPDATE "menu_item_allergens" SET "status_set_at" = coalesce("confirmed_at", "updated_at")
 WHERE "status" <> 'unknown' OR "confirmed_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_item_allergens" ADD CONSTRAINT "menu_item_allergens_status_set_check" CHECK ("menu_item_allergens"."status" = 'unknown' or "menu_item_allergens"."status_set_at" is not null);--> statement-breakpoint
ALTER TABLE "menu_item_allergens" ADD CONSTRAINT "menu_item_allergens_confirmed_set_check" CHECK ("menu_item_allergens"."confirmed_at" is null or "menu_item_allergens"."status_set_at" is not null);--> statement-breakpoint
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_allergens_basis_hash_check" CHECK ("menu_items"."allergens_basis_hash" is null or "menu_items"."allergens_confirmed_at" is not null);
