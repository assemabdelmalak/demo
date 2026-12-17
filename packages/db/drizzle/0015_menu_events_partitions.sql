-- Hand-written (P3-T07.a, ADR-056). The worker's `events.flush` job inserts analytics into
-- `menu_events`, which is partitioned by month; it must also keep the coming months' partitions
-- ready, or the first insert of a new month fails. Creating a table is the migrator's privilege,
-- so this narrow SECURITY DEFINER wrapper does exactly one thing: the current month and the next
-- two, the same call the migrations made. It takes no argument (the worker cannot ask for more
-- tables), and only the worker may run it.
CREATE OR REPLACE FUNCTION worker_ensure_menu_events_partitions() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT ensure_menu_events_partitions(2)
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION worker_ensure_menu_events_partitions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION worker_ensure_menu_events_partitions() TO app_worker;
