CREATE TABLE IF NOT EXISTS delivery_zones (
    id BIGSERIAL PRIMARY KEY,
    county VARCHAR(100) NOT NULL,
    town VARCHAR(100),
    delivery_fee NUMERIC(12, 2) NOT NULL CHECK (delivery_fee >= 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_zones_location
ON delivery_zones (LOWER(county), COALESCE(LOWER(town), ''));

CREATE INDEX IF NOT EXISTS idx_delivery_zones_active
ON delivery_zones (is_active);
