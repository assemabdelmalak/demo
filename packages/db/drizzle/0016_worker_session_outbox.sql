-- Hand-written (P4-T02.a, ADR-059). The worker's `sessions.join_timeout` job turns away a join
-- request nobody answered and must tell the table and the staff, through the outbox like every
-- other change (ADR-028). Until now the worker could not touch `outbox_events` at all; it may now
-- append, inside a tenant transaction where Row Level Security holds it to that organisation. It
-- still cannot read the table: re-emitting goes on through the two definer functions of 0006.
GRANT INSERT ON outbox_events TO app_worker;
