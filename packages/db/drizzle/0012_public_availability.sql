-- Hand-written (ADR-042). Diners read which dishes and options are sold out right now ("86"),
-- without signing in. Those flags live in tenant tables that `withPublic()` cannot read, so this
-- narrow SECURITY DEFINER function returns the IDs of a live restaurant's live dishes and options
-- that are switched off, and nothing else: no names, no prices, no other organisation's rows.
-- It answers only inside `withPublic()`, like the public view, and only the API calls it.
CREATE OR REPLACE FUNCTION public_unavailable_menu_ids(target_restaurant_id uuid)
  RETURNS TABLE (kind text, id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT 'item'::text, i.id
    FROM menu_items i
    JOIN restaurants r ON r.id = i.restaurant_id
   WHERE i.restaurant_id = target_restaurant_id
     AND NOT i.is_available
     AND i.deleted_at IS NULL
     AND r.status = 'live' AND r.deleted_at IS NULL
     AND current_setting('app.public', true) = 'on'
  UNION ALL
  SELECT 'option'::text, o.id
    FROM modifier_options o
    JOIN modifier_groups g ON g.id = o.group_id
    JOIN restaurants r ON r.id = o.restaurant_id
   WHERE o.restaurant_id = target_restaurant_id
     AND NOT o.is_available
     AND o.deleted_at IS NULL AND g.deleted_at IS NULL
     AND r.status = 'live' AND r.deleted_at IS NULL
     AND current_setting('app.public', true) = 'on'
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_unavailable_menu_ids(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_unavailable_menu_ids(uuid) TO app_runtime;
