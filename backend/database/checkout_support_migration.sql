-- Brings a live database in line with what the checkout code expects.
-- Safe to run more than once.

ALTER TABLE addresses ADD COLUMN IF NOT EXISTS recipient_name VARCHAR(150);
ALTER TABLE addresses ADD COLUMN IF NOT EXISTS address_line VARCHAR(255);
ALTER TABLE addresses ADD COLUMN IF NOT EXISTS delivery_instructions TEXT;
ALTER TABLE addresses ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE addresses ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Older databases have extra required columns on addresses (for example
-- full_name) that new addresses never fill in. Keep their old data, then make
-- them optional so saving an address cannot fail because of them.
DO $$
DECLARE
    col RECORD;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'addresses'
          AND column_name = 'full_name'
    ) THEN
        EXECUTE 'UPDATE addresses SET recipient_name = full_name WHERE recipient_name IS NULL';
    END IF;

    FOR col IN
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'addresses'
          AND is_nullable = 'NO'
          AND column_default IS NULL
          AND column_name NOT IN ('id', 'user_id', 'phone', 'town', 'address_line', 'recipient_name')
    LOOP
        EXECUTE format('ALTER TABLE addresses ALTER COLUMN %I DROP NOT NULL', col.column_name);
    END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS customer_interactions (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    interaction_type VARCHAR(50) NOT NULL,
    details JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE customer_interactions ADD COLUMN IF NOT EXISTS details JSONB;

ALTER TABLE carts ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active';
ALTER TABLE product_images ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider VARCHAR(30);

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'payments'
          AND column_name = 'payment_method'
    ) THEN
        ALTER TABLE payments ALTER COLUMN payment_method DROP NOT NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_addresses_user ON addresses(user_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_cart_items_cart ON cart_items(cart_id);
CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id);
rs