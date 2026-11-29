-- Plazo de pago opcional por empresa. La desactivacion omite la etapa de espera,
-- pero nunca certifica cobros bancarios ni comprobantes no verificados.
BEGIN;
ALTER TABLE mobile_checkout_policies
 ADD COLUMN IF NOT EXISTS payment_time_enabled BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE mobile_checkout_followups DROP CONSTRAINT IF EXISTS mobile_checkout_followups_state_check;
ALTER TABLE mobile_checkout_followups
 ADD CONSTRAINT mobile_checkout_followups_state_check
 CHECK (state IN ('WAITING','PAYMENT_PENDING','PAYMENT_AUTO_APPROVED','CANCELLED','EXPIRED','FINISHED'));
ALTER TABLE mobile_scheduled_orders DROP CONSTRAINT IF EXISTS mobile_scheduled_orders_payment_status_check;
ALTER TABLE mobile_scheduled_orders
 ADD CONSTRAINT mobile_scheduled_orders_payment_status_check
 CHECK (payment_status IN ('NOT_SELECTED','AWAITING_VERIFICATION','VERIFIED','DUE_AT_RECEIPT','AUTO_APPROVED'));
ALTER TABLE mobile_scheduled_orders DROP CONSTRAINT IF EXISTS reservation_paid_state;
ALTER TABLE mobile_scheduled_orders
 ADD CONSTRAINT reservation_paid_state
 CHECK(status<>'CONFIRMED' OR payment_status IN ('VERIFIED','DUE_AT_RECEIPT','AUTO_APPROVED'));
COMMIT;
