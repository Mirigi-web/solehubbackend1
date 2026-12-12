const pool = require("../config/db");
const crypto = require("crypto");
const AppError = require("../utils/AppError");
const { releaseOrderStock } = require("../services/orderService");
const { findZoneFee, deliveryFeeFor, freeDeliveryThreshold } = require("../services/delivery");

const checkout = async (req, res) => {
    const client = await pool.connect();

    try {
        const addressId = Number(req.body.address_id);

        if (!Number.isInteger(addressId) || addressId < 1) {
            return res.status(400).json({
                message: "A valid delivery address is required."
            });
        }

        await client.query("BEGIN");

        const addressResult = await client.query(
            `SELECT id, county, town
             FROM addresses
             WHERE id = $1 AND user_id = $2`,
            [addressId, req.user.id]
        );

        if (addressResult.rowCount === 0) {
            throw new AppError("Delivery address not found.", 404);
        }

        const address = addressResult.rows[0];

        const zoneFee = await findZoneFee(client, address.county, address.town);

        if (zoneFee === null) {
            throw new AppError("Delivery is unavailable in this location.", 400);
        }

        // This customer's earlier unpaid orders still hold stock. Never let
        // them reserve the same items twice.
        const earlierOrders = await client.query(
            `SELECT o.id, pay.checkout_request_id
             FROM orders o
             LEFT JOIN LATERAL (
                 SELECT checkout_request_id
                 FROM payments
                 WHERE order_id = o.id
                 ORDER BY id DESC
                 LIMIT 1
             ) pay ON TRUE
             WHERE o.user_id = $1
               AND o.status = 'pending'
               AND o.stock_reserved = TRUE
               AND o.stock_released = FALSE
             ORDER BY o.id
             FOR UPDATE OF o`,
            [req.user.id]
        );

        // An M-Pesa prompt is out: the result is still on its way.
        if (earlierOrders.rows.some(prev => prev.checkout_request_id)) {
            throw new AppError(
                "You already have an order waiting for M-Pesa payment confirmation. " +
                "Please wait a few minutes before placing another order.",
                409
            );
        }

        // No prompt was ever sent: replace the old order and free its stock.
        for (const prev of earlierOrders.rows) {
            await client.query(
                `UPDATE payments
                 SET status = 'failed',
                     result_code = 'SUPERSEDED',
                     result_description = 'Replaced by a newer checkout.'
                 WHERE order_id = $1 AND status = 'pending'`,
                [prev.id]
            );

            await releaseOrderStock(client, prev.id);
        }

        const cartResult = await client.query(
            `SELECT id
             FROM carts
             WHERE user_id = $1 AND status = 'active'
             FOR UPDATE`,
            [req.user.id]
        );

        if (cartResult.rowCount === 0) {
            throw new AppError("Your shopping cart is empty.", 400);
        }

        const cartId = cartResult.rows[0].id;

        const itemsResult = await client.query(
            `SELECT
                ci.quantity,
                pv.id AS variant_id,
                pv.sku,
                pv.shoe_size,
                pv.colour,
                pv.stock_quantity,
                p.name AS product_name,
                p.price,
                p.is_active
             FROM cart_items ci
             JOIN product_variants pv ON ci.variant_id = pv.id
             JOIN products p ON pv.product_id = p.id
             WHERE ci.cart_id = $1
             ORDER BY pv.id
             FOR UPDATE OF pv`,
            [cartId]
        );

        if (itemsResult.rowCount === 0) {
            throw new AppError("Your shopping cart is empty.", 400);
        }

        let subtotal = 0;

        for (const item of itemsResult.rows) {
            if (!item.is_active) {
                throw new AppError(`${item.product_name} is unavailable.`, 409);
            }

            if (item.quantity < 1 || item.quantity > item.stock_quantity) {
                throw new AppError(
                    `Insufficient stock for ${item.product_name}, size ${item.shoe_size}.`,
                    409
                );
            }

            subtotal += Number(item.price) * item.quantity;
        }

        subtotal = Number(subtotal.toFixed(2));

        const deliveryFee = deliveryFeeFor(zoneFee, subtotal);

        const totalAmount = Number(
            (subtotal + deliveryFee).toFixed(2)
        );

        const orderNumber =
            `SH-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

        const orderResult = await client.query(
            `INSERT INTO orders (
                order_number,
                user_id,
                address_id,
                subtotal,
                delivery_fee,
                total_amount,
                status,
                stock_reserved,
                stock_released
            )
            VALUES ($1, $2, $3, $4, $5, $6, 'pending', FALSE, FALSE)
            RETURNING id, order_number, subtotal,
                      delivery_fee, total_amount, status`,
            [
                orderNumber,
                req.user.id,
                addressId,
                subtotal,
                deliveryFee,
                totalAmount
            ]
        );

        const order = orderResult.rows[0];

        for (const item of itemsResult.rows) {
            // Atomically reserve stock
            const stockResult = await client.query(
                `UPDATE product_variants
                 SET stock_quantity = stock_quantity - $1
                 WHERE id = $2
                   AND stock_quantity >= $1
                 RETURNING id`,
                [item.quantity, item.variant_id]
            );

            if (stockResult.rowCount === 0) {
                throw new AppError(
                    `Stock is no longer available for ${item.product_name}, size ${item.shoe_size}.`,
                    409
                );
            }

            await client.query(
                `INSERT INTO order_items (
                    order_id,
                    variant_id,
                    product_name,
                    sku,
                    shoe_size,
                    colour,
                    quantity,
                    unit_price,
                    line_total
                )
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
                [
                    order.id,
                    item.variant_id,
                    item.product_name,
                    item.sku,
                    item.shoe_size,
                    item.colour,
                    item.quantity,
                    item.price,
                    Number(item.price) * item.quantity
                ]
            );
        }

        await client.query(
            `UPDATE orders
             SET stock_reserved = TRUE,
                 updated_at = NOW()
             WHERE id = $1`,
            [order.id]
        );

        await client.query(
            `INSERT INTO payments (
                order_id,
                provider,
                amount,
                status
            )
            VALUES ($1, 'mpesa', $2, 'pending')`,
            [order.id, totalAmount]
        );

        await client.query("COMMIT");

        res.status(201).json({
            message: "Order created and stock reserved successfully. Payment is pending.",
            order: {
                ...order,
                stock_reserved: true
            },
            payment: {
                provider: "mpesa",
                amount: totalAmount,
                status: "pending"
            }
        });

    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});

        if (error instanceof AppError) {
            return res.status(error.status).json({ message: error.message });
        }

        console.error("Checkout error:", error.message);

        res.status(500).json({
            message: "Checkout failed. Please try again."
        });

    } finally {
        client.release();
    }
};

const getMyOrders = async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                o.id,
                o.order_number,
                o.subtotal,
                o.delivery_fee,
                o.total_amount,
                o.status,
                o.stock_reserved,
                o.created_at,
                p.status AS payment_status,
                p.provider
             FROM orders o
             LEFT JOIN payments p ON p.order_id = o.id
             WHERE o.user_id = $1
             ORDER BY o.created_at DESC`,
            [req.user.id]
        );

        res.json({
            count: result.rows.length,
            orders: result.rows
        });

    } catch (error) {
        console.error("Order history error:", error.message);

        res.status(500).json({
            message: "Could not retrieve your orders."
        });
    }
};



// CUSTOMER: price the bag for a delivery address before paying
const quote = async (req, res) => {
    try {
        const addressId = Number(req.body.address_id);

        if (!Number.isInteger(addressId) || addressId < 1) {
            throw new AppError("Please choose a delivery address.", 400);
        }

        const address = await pool.query(
            "SELECT county, town FROM addresses WHERE id = $1 AND user_id = $2",
            [addressId, req.user.id]
        );

        if (address.rowCount === 0) {
            throw new AppError("Delivery address not found.", 404);
        }

        const zoneFee = await findZoneFee(pool, address.rows[0].county, address.rows[0].town);

        if (zoneFee === null) {
            throw new AppError("Delivery is unavailable in this location.", 400);
        }

        const totals = await pool.query(
            `SELECT COALESCE(SUM(p.price * ci.quantity), 0) AS subtotal,
                    COUNT(*)::int AS lines
             FROM carts c
             JOIN cart_items ci ON ci.cart_id = c.id
             JOIN product_variants pv ON pv.id = ci.variant_id
             JOIN products p ON p.id = pv.product_id
             WHERE c.user_id = $1 AND c.status = 'active'`,
            [req.user.id]
        );

        if (totals.rows[0].lines === 0) {
            throw new AppError("Your bag is empty.", 400);
        }

        const subtotal = Number(Number(totals.rows[0].subtotal).toFixed(2));
        const deliveryFee = deliveryFeeFor(zoneFee, subtotal);

        res.json({
            subtotal,
            delivery_fee: deliveryFee,
            total_amount: Number((subtotal + deliveryFee).toFixed(2)),
            free_delivery: deliveryFee === 0 && zoneFee > 0,
            free_delivery_threshold: freeDeliveryThreshold()
        });
    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.status).json({ message: error.message });
        }

        console.error("Order quote error:", error.message);
        res.status(500).json({ message: "Could not calculate your total." });
    }
};

// CUSTOMER: status of one of my orders (polled while waiting for M-Pesa)
const getMyOrder = async (req, res) => {
    try {
        const orderId = Number(req.params.id);

        if (!Number.isInteger(orderId) || orderId < 1) {
            return res.status(400).json({ message: "Invalid order." });
        }

        const result = await pool.query(
            `SELECT o.id, o.order_number, o.status, o.subtotal, o.delivery_fee,
                    o.total_amount, o.created_at,
                    pay.status AS payment_status,
                    pay.result_description
             FROM orders o
             LEFT JOIN LATERAL (
                 SELECT status, result_description
                 FROM payments
                 WHERE order_id = o.id
                 ORDER BY id DESC
                 LIMIT 1
             ) pay ON TRUE
             WHERE o.id = $1 AND o.user_id = $2`,
            [orderId, req.user.id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ message: "Order not found." });
        }

        const row = result.rows[0];
        const description = row.result_description || "";

        // A payment our system flagged for manual review is shown as "review",
        // never with internal wording.
        const underReview =
            row.payment_status === "failed" && description.startsWith("PAID");

        res.json({
            order: {
                id: row.id,
                order_number: row.order_number,
                status: row.status,
                subtotal: row.subtotal,
                delivery_fee: row.delivery_fee,
                total_amount: row.total_amount,
                created_at: row.created_at
            },
            payment_status: underReview ? "review" : (row.payment_status || "pending"),
            payment_message:
                row.payment_status === "failed" && !underReview ? description : null
        });
    } catch (error) {
        console.error("My order error:", error.message);
        res.status(500).json({ message: "Could not retrieve your order." });
    }
};

// ADMIN: retrieve all orders with customer and payment summaries
const getAllOrders = async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                o.id,
                o.order_number,
                o.status,
                o.subtotal,
                o.delivery_fee,
                o.total_amount,
                o.created_at,
                COALESCE(
                    NULLIF(to_jsonb(u)->>'full_name', ''),
                    NULLIF(concat_ws(' ', to_jsonb(u)->>'first_name', to_jsonb(u)->>'last_name'), ''),
                    'Customer'
                ) AS customer_name,
                to_jsonb(u)->>'email' AS customer_email,
                to_jsonb(u)->>'phone' AS customer_phone,
                to_jsonb(a)->>'town' AS town,
                to_jsonb(a)->>'county' AS county,
                COALESCE(pay.payment_status, 'pending') AS payment_status,
                pay.payment_method
            FROM orders o
            JOIN users u ON u.id = o.user_id
            LEFT JOIN addresses a ON a.id = o.address_id
            LEFT JOIN LATERAL (
                SELECT
                    to_jsonb(p)->>'status' AS payment_status,
                    COALESCE(to_jsonb(p)->>'provider', to_jsonb(p)->>'payment_method') AS payment_method
                FROM payments p
                WHERE p.order_id = o.id
                ORDER BY p.created_at DESC, p.id DESC
                LIMIT 1
            ) pay ON TRUE
            ORDER BY o.created_at DESC
        `);

        res.json({ count: result.rows.length, orders: result.rows });
    } catch (error) {
        console.error("Admin orders error:", error.message);
        res.status(500).json({ message: "Could not retrieve orders." });
    }
};

// ADMIN: retrieve one order, its items and payment records
const getOrderDetails = async (req, res) => {
    try {
        const orderResult = await pool.query(`
            SELECT
                o.*,
                COALESCE(
                    NULLIF(to_jsonb(u)->>'full_name', ''),
                    NULLIF(concat_ws(' ', to_jsonb(u)->>'first_name', to_jsonb(u)->>'last_name'), ''),
                    'Customer'
                ) AS customer_name,
                to_jsonb(u)->>'email' AS customer_email,
                to_jsonb(u)->>'phone' AS customer_phone,
                to_jsonb(a)->>'recipient_name' AS recipient_name,
                to_jsonb(a)->>'phone' AS delivery_phone,
                to_jsonb(a)->>'address_line' AS address_line,
                to_jsonb(a)->>'town' AS town,
                to_jsonb(a)->>'county' AS county
            FROM orders o
            JOIN users u ON u.id = o.user_id
            LEFT JOIN addresses a ON a.id = o.address_id
            WHERE o.id = $1
        `, [req.params.id]);

        if (!orderResult.rowCount) {
            return res.status(404).json({ message: "Order not found." });
        }

        const [itemsResult, paymentsResult] = await Promise.all([
            pool.query("SELECT * FROM order_items WHERE order_id = $1 ORDER BY id", [req.params.id]),
            pool.query("SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC, id DESC", [req.params.id])
        ]);

        res.json({
            order: orderResult.rows[0],
            items: itemsResult.rows,
            payments: paymentsResult.rows
        });
    } catch (error) {
        console.error("Order details error:", error.message);
        res.status(500).json({ message: "Could not retrieve order details." });
    }
};

// Allowed fulfilment moves. "confirmed" is only ever set by a successful
// payment, never by hand.
const ORDER_TRANSITIONS = {
    pending: ["cancelled"],
    confirmed: ["processing", "cancelled"],
    processing: ["shipped", "cancelled"],
    shipped: ["delivered"],
    delivered: [],
    cancelled: []
};

// ADMIN: update the order's fulfilment status
const updateOrderStatus = async (req, res) => {
    const status = String(req.body.status || "").toLowerCase();
    const orderId = Number(req.params.id);

    if (!Object.keys(ORDER_TRANSITIONS).includes(status)) {
        return res.status(400).json({ message: "Invalid order status." });
    }

    if (!Number.isInteger(orderId) || orderId < 1) {
        return res.status(400).json({ message: "Invalid order ID." });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const current = await client.query(
            "SELECT id, status FROM orders WHERE id = $1 FOR UPDATE",
            [orderId]
        );

        if (!current.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({ message: "Order not found." });
        }

        const from = current.rows[0].status;

        if (!ORDER_TRANSITIONS[from].includes(status)) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                message: `An order that is ${from} cannot be changed to ${status}.`
            });
        }

        let refundRequired = false;

        if (status === "cancelled") {
            const payment = await client.query(
                `SELECT status FROM payments
                 WHERE order_id = $1
                 ORDER BY id DESC LIMIT 1`,
                [orderId]
            );

            refundRequired = payment.rows[0]?.status === "successful";

            await client.query(
                `UPDATE payments
                 SET status = 'failed',
                     result_code = 'CANCELLED',
                     result_description = 'Order cancelled by admin.'
                 WHERE order_id = $1 AND status = 'pending'`,
                [orderId]
            );

            const released = await releaseOrderStock(client, orderId);

            if (!released) {
                await client.query(
                    "UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1",
                    [orderId]
                );
            }
        } else {
            await client.query(
                "UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2",
                [status, orderId]
            );
        }

        const updated = await client.query(
            "SELECT id, order_number, status, updated_at FROM orders WHERE id = $1",
            [orderId]
        );

        await client.query("COMMIT");

        res.json({
            message: "Order status updated successfully.",
            order: updated.rows[0],
            refund_required: refundRequired
        });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Order status update error:", error.message);
        res.status(500).json({ message: "Could not update order status." });
    } finally {
        client.release();
    }
};

module.exports = {
    checkout,
    quote,
    getMyOrders,
    getMyOrder,
    getAllOrders,
    getOrderDetails,
    updateOrderStatus
};