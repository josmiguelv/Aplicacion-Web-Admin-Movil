-- Empresa: plazo opcional de aceptación de pedidos inmediatos.
-- No modifica TU VERSO, pedidos existentes ni reservas programadas.
BEGIN;
CREATE TABLE IF NOT EXISTS tenant_order_acceptance_settings (
 tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 enabled BOOLEAN NOT NULL DEFAULT false,
 minutes INTEGER NOT NULL DEFAULT 5 CHECK (minutes BETWEEN 1 AND 30),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mobile_interaction_acceptance (
 interaction_id UUID PRIMARY KEY,
 tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 app_id TEXT NOT NULL,
 store_id UUID NOT NULL,
 access_hash CHAR(64) NOT NULL CHECK (access_hash ~ '^[a-f0-9]{64}
),
 acceptance_minutes INTEGER CHECK (acceptance_minutes BETWEEN 1 AND 30),
 started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY (app_id,tenant_id) REFERENCES mobile_apps(app_id,tenant_id) ON DELETE CASCADE,
 FOREIGN KEY (store_id,tenant_id) REFERENCES stores(id,tenant_id)
);
COMMIT;
