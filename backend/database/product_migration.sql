DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
        AND table_name = 'products'
        AND column_name = 'is_featured'
    ) AND NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
        AND table_name = 'products'
        AND column_name = 'featured'
    ) THEN
        ALTER TABLE products RENAME COLUMN is_featured TO featured;
    END IF;
END $$;

ALTER TABLE products
ADD COLUMN IF NOT EXISTS compare_at_price NUMERIC(12, 2);

ALTER TABLE products
ALTER COLUMN featured SET DEFAULT FALSE;

ALTER TABLE products
ALTER COLUMN is_active SET DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_products_featured
ON products(featured);

