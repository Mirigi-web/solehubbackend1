const pool = require("../config/db");
const daraja = require("./daraja");
const { markPaymentSuccessful, markPaymentFailed } = require("./orderService");

// Unpaid orders hold stock. After this many minutes an order whose customer
// never completed an M-Pesa prompt is cancelled and its stock released.
const PAYMENT_WINDOW_MINUTES =
    Number(process.env.ORDER_PAYMENT_WINDOW_MINUTES) || 30;

let running = false;

// Locks one pending payment (and its order) and runs fn inside a transaction.
async function withLockedPayment(paymentId, fn) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(
            `SELECT pay.id AS payment_id,
                    pay.order_id,
                    pay.status AS payment_status
             FROM payments pay
             JOIN orders o ON o.id = pay.order_id
             WHERE pay.id = $1
             FOR UPDATE OF pay, o`,
            [paymentId]
        );

        // Already settled by the callback in the meantime.
        if (result.rowCount === 0 || result.rows[0].payment_status !== "pending") {
            await client.query("ROLLBACK");
            return false;
        }

        await fn(client, result.rows[0]);
        await client.query("COMMIT");
        return true;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

async function reconcileOnce() {
    // 1. Customers who never started (or never finished starting) an M-Pesa payment.
    const abandoned = await pool.query(
        `SELECT pay.id
         FROM payments pay
         JOIN orders o ON o.id = pay.order_id
         WHERE pay.status = 'pending'
           AND o.status = 'pending'
           AND (pay.checkout_request_id IS NULL
                OR pay.checkout_request_id LIKE 'INIT-%')
           AND pay.created_at < NOW() - make_interval(mins => $1::int)
         ORDER BY pay.id
         LIMIT 50`,
        [PAYMENT_WINDOW_MINUTES]
    );

    for (const row of abandoned.rows) {
        await withLockedPayment(row.id, (client, payment) =>
            markPaymentFailed(client, {
                paymentId: payment.payment_id,
                orderId: payment.order_id,
                resultCode: "EXPIRED",
                description: "Payment was not completed in time."
            })
        );
        console.log(`Reconciler: expired unpaid payment ${row.id}`);
    }

    // 2. Prompts that were sent but whose callback never arrived.
    const inFlight = await pool.query(
        `SELECT pay.id, pay.checkout_request_id
         FROM payments pay
         JOIN orders o ON o.id = pay.order_id
         WHERE pay.status = 'pending'
           AND o.status = 'pending'
           AND pay.checkout_request_id IS NOT NULL
           AND pay.checkout_request_id NOT LIKE 'INIT-%'
           AND pay.created_at < NOW() - INTERVAL '90 seconds'
         ORDER BY pay.id
         LIMIT 20`
    );

    for (const row of inFlight.rows) {
        let outcome;

        try {
            outcome = await daraja.stkQuery(row.checkout_request_id);
        } catch (error) {
            console.error(`Reconciler: STK query failed for payment ${row.id}:`, error.message);
            continue;
        }

        if (!outcome.done) continue; // still being processed; try again next run

        await withLockedPayment(row.id, async (client, payment) => {
            if (outcome.resultCode === 0) {
                await markPaymentSuccessful(client, {
                    paymentId: payment.payment_id,
                    orderId: payment.order_id,
                    receipt: null,
                    resultCode: "0",
                    description:
                        "Confirmed via STK Query; receipt is added when the callback arrives."
                });
            } else {
                await markPaymentFailed(client, {
                    paymentId: payment.payment_id,
                    orderId: payment.order_id,
                    resultCode: outcome.resultCode,
                    description: outcome.description || "Payment was not completed."
                });
            }
        });

        console.log(
            `Reconciler: payment ${row.id} resolved (result ${outcome.resultCode})`
        );
    }
}

function startReconciler(intervalMs = 60000) {
    const timer = setInterval(async () => {
        if (running) return; // never overlap two runs
        running = true;

        try {
            await reconcileOnce();
        } catch (error) {
            console.error("Payment reconciler error:", error.message);
        } finally {
            running = false;
        }
    }, intervalMs);

    return timer;
}

module.exports = { startReconciler, reconcileOnce };
