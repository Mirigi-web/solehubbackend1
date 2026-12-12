const crypto = require("crypto");
const pool = require("../config/db");
const AppError = require("../utils/AppError");
const { normalizePhone, stkPush } = require("../services/daraja");
const {
    markPaymentSuccessful,
    markPaymentFailed
} = require("../services/orderService");

const initiateSTKPush = async (req, res) => {
    try {
        const orderId = Number(req.body.order_id);

        if (!Number.isInteger(orderId) || orderId < 1) {
            throw new AppError("A valid order ID is required.", 400);
        }

        const orderResult = await pool.query(
            `SELECT
                o.id,
                o.order_number,
                o.total_amount,
                o.status,
                o.stock_reserved,
                o.stock_released,
                a.phone
             FROM orders o
             LEFT JOIN addresses a ON a.id = o.address_id
             WHERE o.id = $1 AND o.user_id = $2`,
            [orderId, req.user.id]
        );

        if (orderResult.rowCount === 0) {
            throw new AppError("Order not found.", 404);
        }

        const order = orderResult.rows[0];

        if (
            order.status !== "pending" ||
            !order.stock_reserved ||
            order.stock_released
        ) {
            throw new AppError("This order is not eligible for payment.", 400);
        }

        const paymentResult = await pool.query(
            `SELECT id, status, checkout_request_id
             FROM payments
             WHERE order_id = $1
             ORDER BY id DESC
             LIMIT 1`,
            [orderId]
        );

        if (paymentResult.rowCount === 0) {
            throw new AppError("Payment record not found.", 404);
        }

        const payment = paymentResult.rows[0];

        if (payment.status !== "pending") {
            throw new AppError("This payment is no longer pending.", 400);
        }

        if (payment.checkout_request_id) {
            throw new AppError(
                "A payment request has already been initiated for this order.",
                409
            );
        }

        const phone = normalizePhone(req.body.phone || order.phone);
        const amount = Math.round(Number(order.total_amount));

        if (!Number.isSafeInteger(amount) || amount < 1) {
            throw new AppError("Invalid M-Pesa payment amount.", 400);
        }

        // Claim the payment first so a double-click cannot send two prompts.
        const marker = `INIT-${payment.id}`;

        const claim = await pool.query(
            `UPDATE payments
             SET checkout_request_id = $1
             WHERE id = $2
               AND status = 'pending'
               AND checkout_request_id IS NULL
             RETURNING id`,
            [marker, payment.id]
        );

        if (claim.rowCount === 0) {
            throw new AppError(
                "A payment request has already been initiated for this order.",
                409
            );
        }

        let data;

        try {
            data = await stkPush({
                phone,
                amount,
                reference: order.order_number,
                description: `SoleHub order ${order.order_number}`
            });
        } catch (error) {
            // Nothing was sent, so let the customer try again.
            await pool.query(
                `UPDATE payments
                 SET checkout_request_id = NULL
                 WHERE id = $1 AND checkout_request_id = $2`,
                [payment.id, marker]
            );
            throw error;
        }

        await pool.query(
            `UPDATE payments
             SET checkout_request_id = $1,
                 merchant_request_id = $2
             WHERE id = $3 AND checkout_request_id = $4`,
            [data.CheckoutRequestID, data.MerchantRequestID, payment.id, marker]
        );

        return res.json({
            message: "M-Pesa payment prompt sent. Check your phone.",
            order_number: order.order_number,
            checkout_request_id: data.CheckoutRequestID,
            customer_message: data.CustomerMessage
        });

    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.status).json({ message: error.message });
        }

        console.error("STK Push error:", error.message);

        return res.status(500).json({
            message: "Could not initiate M-Pesa payment. Please try again."
        });
    }
};

function callbackSecretMatches(provided) {
    const expected = process.env.MPESA_CALLBACK_SECRET;

    if (!expected || !provided) return false;

    const a = Buffer.from(String(provided));
    const b = Buffer.from(expected);

    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const mpesaCallback = async (req, res) => {
    // Only Safaricom knows the secret in the callback URL.
    if (!process.env.MPESA_CALLBACK_SECRET) {
        console.error("MPESA_CALLBACK_SECRET is not set; rejecting callback.");
        return res.status(503).json({ ResultCode: 1, ResultDesc: "Not configured." });
    }

    if (!callbackSecretMatches(req.params.secret)) {
        return res.status(404).json({ ResultCode: 1, ResultDesc: "Not found." });
    }

    const client = await pool.connect();

    try {
        const callback = req.body?.Body?.stkCallback;

        if (!callback?.CheckoutRequestID) {
            return res.status(400).json({
                ResultCode: 1,
                ResultDesc: "Invalid callback payload."
            });
        }

        const checkoutId = callback.CheckoutRequestID;
        const resultCode = Number(callback.ResultCode);
        const resultDescription = callback.ResultDesc || "Payment result received.";

        const metadata = callback.CallbackMetadata?.Item || [];
        const getMetadata = (name) =>
            metadata.find(item => item.Name === name)?.Value;

        const receipt = getMetadata("MpesaReceiptNumber") || null;
        const paidAmount = Number(getMetadata("Amount"));

        await client.query("BEGIN");

        const result = await client.query(
            `SELECT
                pay.id AS payment_id,
                pay.status AS payment_status,
                pay.amount AS payment_amount,
                pay.transaction_reference,
                o.id AS order_id
             FROM payments pay
             JOIN orders o ON o.id = pay.order_id
             WHERE pay.checkout_request_id = $1
             FOR UPDATE OF pay, o`,
            [checkoutId]
        );

        if (result.rowCount === 0) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                ResultCode: 1,
                ResultDesc: "Payment request not found."
            });
        }

        const payment = result.rows[0];

        // Safaricom can send the same callback more than once, and a success
        // can arrive after we already settled the payment another way.
        if (payment.payment_status !== "pending") {
            if (resultCode === 0 && receipt) {
                if (payment.payment_status === "successful" && !payment.transaction_reference) {
                    await client.query(
                        "UPDATE payments SET transaction_reference = $1 WHERE id = $2",
                        [receipt, payment.payment_id]
                    );
                } else if (payment.payment_status === "failed") {
                    await client.query(
                        `UPDATE payments
                         SET transaction_reference = COALESCE(transaction_reference, $1),
                             result_description = $2
                         WHERE id = $3`,
                        [
                            receipt,
                            `PAID AFTER BEING MARKED FAILED (receipt ${receipt}) - REFUND/REVIEW NEEDED.`,
                            payment.payment_id
                        ]
                    );

                    console.error(
                        `PAYMENT NEEDS REVIEW: late success ${receipt} for payment ${payment.payment_id}.`
                    );
                }
            }

            await client.query("COMMIT");

            return res.json({
                ResultCode: 0,
                ResultDesc: "Callback already processed."
            });
        }

        const expectedAmount = Math.round(Number(payment.payment_amount));
        const amountMatches =
            Number.isFinite(paidAmount) && paidAmount === expectedAmount;

        if (resultCode === 0 && amountMatches && receipt) {
            await markPaymentSuccessful(client, {
                paymentId: payment.payment_id,
                orderId: payment.order_id,
                receipt,
                resultCode,
                description: resultDescription
            });

        } else if (resultCode === 0) {
            // The customer WAS charged but the details do not add up. Do not
            // cancel or restock: leave the order for an admin to review.
            await client.query(
                `UPDATE payments
                 SET status = 'failed',
                     transaction_reference = COALESCE(transaction_reference, $1),
                     result_code = $2,
                     result_description = $3
                 WHERE id = $4`,
                [
                    receipt,
                    String(resultCode),
                    `PAID BUT VALIDATION FAILED (amount ${paidAmount}, expected ${expectedAmount}, receipt ${receipt}) - MANUAL REVIEW NEEDED.`,
                    payment.payment_id
                ]
            );

            console.error(
                `PAYMENT NEEDS REVIEW: validation failed for payment ${payment.payment_id}.`
            );

        } else {
            await markPaymentFailed(client, {
                paymentId: payment.payment_id,
                orderId: payment.order_id,
                resultCode,
                description: resultDescription
            });
        }

        await client.query("COMMIT");

        return res.json({
            ResultCode: 0,
            ResultDesc: "Callback processed successfully."
        });

    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});

        console.error("M-Pesa callback error:", error.message);

        return res.status(500).json({
            ResultCode: 1,
            ResultDesc: "Callback processing failed."
        });

    } finally {
        client.release();
    }
};

module.exports = {
    initiateSTKPush,
    mpesaCallback
};
