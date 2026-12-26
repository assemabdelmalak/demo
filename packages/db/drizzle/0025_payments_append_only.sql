-- Security review of Phase 5 (L2, SECURITY T8): a payment is voided and a discount taken off, and
-- nothing else of either ever changes. The API's role could rewrite any column of both since `0003`;
-- it now sets only the columns that void one.
REVOKE UPDATE ON payments, discounts FROM app_runtime;
--> statement-breakpoint
GRANT UPDATE (voided_at, voided_by_user_id, void_reason) ON payments TO app_runtime;
--> statement-breakpoint
GRANT UPDATE (voided_at) ON discounts TO app_runtime;
