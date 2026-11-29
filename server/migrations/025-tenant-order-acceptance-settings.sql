-- Empresa: plazo opcional de aceptación de pedidos inmediatos.
-- No modifica TU VERSO, pedidos existentes ni reservas programadas.
BEGIN;
CREATE TABLE IF NOT EXISTS tenant_order_acceptance_settings (
 tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 enabled BOOLEAN NOT NULL DEFAULT false,
 minutes INTEGER NOT NULL DEFAULT 5 CHECK (minutes BETWEEN 1 AND 30),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMIT;
