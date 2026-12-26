-- P5-T05.a (ADR-074): the daily report reads the tables one restaurant closed in one day.
DROP INDEX "bill_snapshots_restaurant_id_idx";--> statement-breakpoint
CREATE INDEX "bill_snapshots_restaurant_closed_at_idx" ON "bill_snapshots" USING btree ("restaurant_id","closed_at");
