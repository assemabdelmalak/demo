-- P4-T08.c (ADR-067): a session keeps the restaurant's group ordering from when it opened, as it
-- keeps the ordering mode. Live sessions from before this were groups, hence the default; the join
-- writes the restaurant's value into every new one.
ALTER TABLE "table_sessions" ADD COLUMN "group_ordering_snapshot" boolean DEFAULT true NOT NULL;
