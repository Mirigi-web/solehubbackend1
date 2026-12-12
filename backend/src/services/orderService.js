// Shared order/payment state changes. Every function here expects the caller
// to be inside a transaction (BEGIN ... COMMIT) and to have already locked the
// payment and order rows with SELECT ... FOR UPDATE.

// Gives reserved stock back exactly once and cancels the order.
// Returns true if stock was released, false if there was nothing to release.
async function releaseOrderStock(client, orderId) {
    const orderResult = await client.query(
        `SELECT id, stock_reserved, stock_released
         FROM orders
         WHERE id = $1
         FOR UPDATE`,
        [orderId]
    );

    if (orderResult.rowCount === 0) return false;

    const order = orderResult.rows[0];

    if (!order.stock_reserved || order.stock_released) return false;

    const items = await client.query(
        `SELECT variant_id, quantity
         FROM order_items
         WHERE order_id = $1 AND variant_id IS NOT NULL
         ORDER BY variant_id`,
        [orderId]
    );

    for (const item of items.rows) {
        await client.query(
            `UPDATE product_variants
             SET stock_quantity = stock_quantity + $1
             WHERE id = $2`,
            [item.quantity, item.variant_id]
        );
    }

    await client.query(
        `UPDATE orders
         SET stock_released = TRUE,
             status = 'cancelled',
             updated_at = NOW()
         WHERE id = $1`,
        [orderId]
    );

    return true;
}

// The customer's payment is confirmed. receipt may be null when confirmation
// came from an STK Query; the M-Pesa callback fills it in later.
async function markPaymentSuccessful(
    client,
    { paymentId, orderId, receipt = null, resultCode = "0", description = "" }
) {
    const orderResult = await client.query(
        "SELECT status FROM orders WHERE id = $1",
        [orderId]
    );

    const orderStatus = orderResult.rows[0]?.status;

    // Money arrived for an order that is no longer waiting for payment
    // (for example an admin cancelled it). Record it loudly for a refund.
    if (orderStatus !== "pending") {
        const note =
            `PAID BUT ORDER WAS ${String(orderStatus).toUpperCase()} - ` +
            `REFUND/REVIEW NEEDED. ${description}`.trim();

        await client.query(
            `UPDATE payments
             SET status = 'successful',
                 transaction_reference = COALESCE($1, transaction_reference),
                 result_code = $2,
                 result_description = $3,
                 paid_at = NOW()
             WHERE id = $4`,
            [receipt, String(resultCode), note, paymentId]
        );

        console.error(
            `PAYMENT NEEDS REVIEW: order ${orderId} is ${orderStatus} but payment ${paymentId} succeeded.`
        );

        return { refundNeeded: true };
    }

    await client.query(
        `UPDATE payments
         SET status = 'successful',
             transaction_reference = COALESCE($1, transaction_reference),
             result_code = $2,
             result_description = $3,
             paid_at = NOW()
         WHERE id = $4`,
        [receipt, String(resultCode), description, paymentId]
    );

    await client.query(
        `UPDATE orders
         SET status = 'confirmed', updated_at = NOW()
         WHERE id = $1 AND status = 'pending'`,
        [orderId]
    );

    // Remove only the purchased items from the customer's cart.
    await client.query(
        `DELETE FROM cart_items ci
         USING carts c, orders o
         WHERE o.id = $1
           AND c.user_id = o.user_id
           AND ci.cart_id = c.id
           AND ci.variant_id IN (
               SELECT variant_id FROM order_items
               WHERE order_id = $1 AND variant_id IS NOT NULL
           )`,
        [orderId]
    );

    return { refundNeeded: false };
}

// The payment failed, was cancelled, or timed out: close it and give the stock back.
async function markPaymentFailed(
    client,
    { paymentId, orderId, resultCode = "FAILED", description = "" }
) {
    await client.query(
        `UPDATE payments
         SET status = 'failed',
             result_code = $1,
             result_description = $2
         WHERE id = $3 AND status = 'pending'`,
        [String(resultCode), description, paymentId]
    );

    const order = await client.query(
        "SELECT status FROM orders WHERE id = $1",
        [orderId]
    );

    if (order.rows[0]?.status === "pending") {
        await releaseOrderStock(client, orderId);
    }
}

module.exports = {
    releaseOrderStock,
    markPaymentSuccessful,
    markPaymentFailed
};
