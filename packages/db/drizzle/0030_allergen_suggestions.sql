-- Allergens suggested by AI (P6-T05, ADR-080): the reason in both languages of the console, and never
-- a suggestion that a dish is without something.
ALTER TABLE "menu_item_allergens" ALTER COLUMN "suggestion_reason" SET DATA TYPE jsonb USING CASE WHEN "suggestion_reason" IS NOT NULL THEN jsonb_build_object('en', "suggestion_reason") END;--> statement-breakpoint
ALTER TABLE "menu_item_allergens" ADD CONSTRAINT "menu_item_allergens_suggestion_check" CHECK (("menu_item_allergens"."suggested_status" is null) = ("menu_item_allergens"."suggestion_source" is null) and ("menu_item_allergens"."suggested_status" is null or "menu_item_allergens"."suggested_status" in ('contains', 'may_contain')));
--> statement-breakpoint
-- Every AI job runs in the worker. Its role can no longer write what an owner says about an allergen:
-- not a status, not that one was chosen, not a note, and no new row. What is left is the suggestion,
-- and taking a confirmation away when a translated description asks for that (ADR-039, ADR-079).
REVOKE INSERT, UPDATE, DELETE ON menu_item_allergens FROM app_worker;
--> statement-breakpoint
GRANT UPDATE (suggested_status, suggestion_source, suggestion_reason, suggestion_confidence,
              confirmed_at, confirmed_by_user_id)
  ON menu_item_allergens TO app_worker;
