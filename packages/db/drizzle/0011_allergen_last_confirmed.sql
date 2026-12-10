ALTER TABLE "menu_items" ADD COLUMN "allergens_last_confirmed_at" timestamp with time zone;--> statement-breakpoint
-- ALLERGEN_SAFETY §3.5: remember the last confirmation after a change clears it, so the console
-- can say "Needs re-confirmation". A standing confirmation is the last one.
UPDATE "menu_items" SET "allergens_last_confirmed_at" = "allergens_confirmed_at"
 WHERE "allergens_confirmed_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_allergens_last_confirmed_check" CHECK ("menu_items"."allergens_confirmed_at" is null or "menu_items"."allergens_last_confirmed_at" is not null);
