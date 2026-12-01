-- Small, optimized, immutable WEB video blobs. Existing image and catalogue columns remain untouched.
-- 2 MiB safety bound avoids large multimedia objects; no Railway ephemeral disk.
BEGIN;
CREATE TABLE IF NOT EXISTS catalog_video_assets (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id UUID NOT NULL REFERENCES tenants(id),
 content BYTEA NOT NULL CHECK (octet_length(content)>0 AND octet_length(content)<=2097152),
 mime TEXT NOT NULL DEFAULT 'video/mp4' CHECK (mime='video/mp4'),
 width INTEGER NOT NULL CHECK (width BETWEEN 2 AND 1920),
 height INTEGER NOT NULL CHECK (height BETWEEN 2 AND 1920),
 duration_seconds NUMERIC(7,2) NOT NULL CHECK (duration_seconds BETWEEN 0.5 AND 15),
 size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 2097152),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 published_at TIMESTAMPTZ,
 UNIQUE(id,tenant_id)
);
CREATE INDEX IF NOT EXISTS catalog_video_assets_tenant ON catalog_video_assets(tenant_id);
CREATE TABLE IF NOT EXISTS catalog_product_videos(
 tenant_id UUID NOT NULL,
 product_id UUID NOT NULL,
 video_id UUID NOT NULL,
 enabled BOOLEAN NOT NULL DEFAULT false,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,product_id),
 FOREIGN KEY (product_id,tenant_id) REFERENCES products(id,tenant_id) ON DELETE CASCADE,
 FOREIGN KEY (video_id,tenant_id) REFERENCES catalog_video_assets(id,tenant_id)
);
CREATE TABLE IF NOT EXISTS catalog_promotion_videos(
 tenant_id UUID NOT NULL,
 promotion_id UUID NOT NULL,
 video_id UUID NOT NULL,
 enabled BOOLEAN NOT NULL DEFAULT false,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,promotion_id),
 FOREIGN KEY (promotion_id,tenant_id) REFERENCES promotions(id,tenant_id) ON DELETE CASCADE,
 FOREIGN KEY (video_id,tenant_id) REFERENCES catalog_video_assets(id,tenant_id)
);
COMMIT;
