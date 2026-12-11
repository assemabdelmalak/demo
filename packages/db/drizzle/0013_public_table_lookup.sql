-- Hand-written (P3-T01.a, ADR-049). A diner's phone scans a table's printed code before anything
-- else is known. Tables live in tenant tables that `withPublic()` cannot read, so this narrow
-- SECURITY DEFINER function resolves one code and returns only what the diner's first page needs:
--   state 'live'        the restaurant is live with a published menu and the table is active:
--                       its restaurant, the table's ID and label, and its area's name;
--   state 'inactive'    the table was switched off: nothing else;
--   state 'unavailable' the restaurant is not live (draft, suspended, never published): nothing else.
-- An unknown code, a deleted table or a deleted restaurant returns no row at all. It answers only
-- inside `withPublic()`, like the public view, and only the API calls it.
CREATE OR REPLACE FUNCTION public_table_by_qr_token(token text)
  RETURNS TABLE (state text, restaurant_id uuid, table_id uuid, label text, area_name jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT s.state,
         CASE WHEN s.state = 'live' THEN t.restaurant_id END,
         CASE WHEN s.state = 'live' THEN t.id END,
         CASE WHEN s.state = 'live' THEN t.label END,
         CASE WHEN s.state = 'live' THEN a.name END
    FROM dining_tables t
    JOIN restaurants r ON r.id = t.restaurant_id AND r.deleted_at IS NULL
    LEFT JOIN dining_areas a ON a.id = t.area_id AND a.deleted_at IS NULL
   CROSS JOIN LATERAL (
     SELECT CASE
              WHEN r.status <> 'live' OR r.published_menu_version_id IS NULL THEN 'unavailable'
              WHEN NOT t.is_active THEN 'inactive'
              ELSE 'live'
            END AS state
   ) s
   WHERE t.qr_token = token
     AND t.deleted_at IS NULL
     AND current_setting('app.public', true) = 'on'
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_table_by_qr_token(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_table_by_qr_token(text) TO app_runtime;
