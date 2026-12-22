-- P4-T04.b (the owner, 2026-12-18; ADR-066): "No ordering is off by default unless we explicitly
-- turn it on". A new restaurant starts as a menu only, with group ordering off; the owner turns
-- both on in the console's ordering settings. Only the defaults change: existing restaurants keep
-- what they have, and the demo seed turns both on explicitly.
ALTER TABLE "restaurants" ALTER COLUMN "ordering_mode" SET DEFAULT 'browse_only';--> statement-breakpoint
ALTER TABLE "restaurants" ALTER COLUMN "group_ordering_enabled" SET DEFAULT false;
