-- Additive PRINT document snapshot and idempotent outbox schema.\n-- PRINT send remains disabled until TU VERSO S2S is certified.
BEGIN;
ALTER TABLE mobile_scheduled_orders
 ADD COLUMN IF NOT EXISTS print_snapshot JSONB;
CREATE TABLE IF NOT EXISTS mobile_print_deliveries(
 tenant_id UUID NOT NULL REFERENCES tenants(id),
 app_id TEXT NOT NULL,
 store_id UUID NOT NULL,
 interaction_id UUID NOT NULL,
 order_id UUID NOT NULL,
 document_type TEXT NOT NULL CHECK(document_type='KITCHEN_ORDER'),
 request_key UUID NOT NULL,
 s2s_key UUID NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('SENDING','RETRYABLE','DELIVERED')),
 lease_until TIMESTAMPTZ,
 message_id UUID,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,interaction_id,order_id,document_type),
 FOREIGN KEY(order_id) REFERENCES mobile_scheduled_orders(id),
 FOREIGN KEY(store_id,tenant_id) REFERENCES stores(id,tenant_id),
 CONSTRAINT mobile_print_delivered_message CHECK(state<>'DELIVERED' OR message_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_mobile_print_retry
 ON mobile_print_deliveries(state,lease_until)
 WHERE state IN ('SENDING','RETRYABLE');
COMMIT;
