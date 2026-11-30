-- Chat media is strictly separate from payment receipt records; bytes stay
-- in the existing persistent product_images table (PostgreSQL), not Railway disk.
BEGIN;
CREATE TABLE IF NOT EXISTS mobile_chat_images (
 image_id UUID PRIMARY KEY REFERENCES product_images(id) ON DELETE CASCADE,
 tenant_id UUID NOT NULL REFERENCES tenants(id),
 app_id TEXT NOT NULL REFERENCES mobile_apps(app_id),
 store_id UUID NOT NULL,
 interaction_id UUID NOT NULL,
 idempotency_key UUID NOT NULL,
 content_sha256 TEXT NOT NULL CHECK (length(content_sha256)=64),
 text TEXT,
 message_id UUID,
 state TEXT NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','DELIVERED')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 delivered_at TIMESTAMPTZ,
 FOREIGN KEY (store_id,tenant_id) REFERENCES stores(id,tenant_id),
 UNIQUE(tenant_id,app_id,store_id,interaction_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS mobile_chat_images_history
 ON mobile_chat_images(tenant_id,interaction_id,created_at DESC);
COMMIT;
