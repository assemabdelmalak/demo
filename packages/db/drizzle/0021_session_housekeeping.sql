-- Hand-written (P4-T12, ADR-065). The worker's `sessions.housekeeping` job lets tables go that sat
-- 90 minutes with no change and nothing sent still on the order (GROUP_ORDERING §3.1), across every
-- organisation. Row Level Security keeps the worker inside one organisation per transaction, so
-- this narrow SECURITY DEFINER function only names the candidates: organisation and session IDs,
-- nothing else. The worker then checks and ends each one in that organisation's own transaction.
-- Only the worker may call it.
CREATE OR REPLACE FUNCTION worker_idle_table_sessions(idle_before timestamptz, max_sessions integer)
  RETURNS TABLE (organization_id uuid, session_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  BEGIN ATOMIC
    SELECT s.organization_id, s.id
      FROM table_sessions s
     WHERE s.status = 'open'
       AND s.updated_at < idle_before
       AND NOT EXISTS (
         SELECT 1 FROM session_items i
          WHERE i.session_id = s.id
            AND i.status IN ('pending_approval', 'accepted', 'preparing', 'ready', 'served')
       )
     ORDER BY s.updated_at, s.id
     LIMIT least(greatest(max_sessions, 1), 500);
  END;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION worker_idle_table_sessions(timestamptz, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION worker_idle_table_sessions(timestamptz, integer) TO app_worker;
