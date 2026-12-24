-- ADR-070 (the owner, 2026-12-24): where each phone orders on its own, one person asking for the bill
-- stops only that person's phone.
ALTER TABLE "session_participants" ADD COLUMN "bill_requested_at" timestamp with time zone;
