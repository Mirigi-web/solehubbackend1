ALTER TABLE orders
ADD COLUMN IF NOT EXISTS stock_reserved BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE orders
ADD COLUMN IF NOT EXISTS stock_released BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE payments
ADD COLUMN IF NOT EXISTS checkout_request_id VARCHAR(150);

ALTER TABLE payments
ADD COLUMN IF NOT EXISTS merchant_request_id VARCHAR(150);

ALTER TABLE payments
ADD COLUMN IF NOT EXISTS result_code VARCHAR(20);

ALTER TABLE payments
ADD COLUMN IF NOT EXISTS result_description TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_checkout_request
ON payments (checkout_request_id)
WHERE checkout_request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_stock_reservation
ON orders (stock_reserved, stock_released);
