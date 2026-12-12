const pool = require('../config/db');

// Customer records are read-only in the admin CRM. Password hashes are never returned.
const getCustomers = async (req, res) => {
    try {
        const search = String(req.query.search || '').trim();
        const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 250);
        const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);

        const result = await pool.query(
            `SELECT
                u.id,
                COALESCE(
                    NULLIF(to_jsonb(u)->>'full_name', ''),
                    NULLIF(concat_ws(' ', to_jsonb(u)->>'first_name', to_jsonb(u)->>'last_name'), ''),
                    'Customer'
                ) AS full_name,
                to_jsonb(u)->>'email' AS email,
                to_jsonb(u)->>'phone' AS phone,
                COALESCE((to_jsonb(u)->>'is_active')::boolean, TRUE) AS is_active,
                u.created_at,
                COUNT(DISTINCT o.id)::int AS order_count,
                COALESCE(SUM(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0)::numeric(12,2) AS total_spent,
                MAX(o.created_at) AS last_order_at
             FROM users u
             LEFT JOIN orders o ON o.user_id = u.id
             WHERE COALESCE(to_jsonb(u)->>'role', 'customer') = 'customer'
               AND (
                    $1 = '' OR
                    COALESCE(to_jsonb(u)->>'full_name', concat_ws(' ', to_jsonb(u)->>'first_name', to_jsonb(u)->>'last_name'), '') ILIKE '%' || $1 || '%' OR
                    COALESCE(to_jsonb(u)->>'email', '') ILIKE '%' || $1 || '%' OR
                    COALESCE(to_jsonb(u)->>'phone', '') ILIKE '%' || $1 || '%'
               )
             GROUP BY u.id
             ORDER BY u.created_at DESC
             LIMIT $2 OFFSET $3`,
            [search, limit, offset]
        );

        const countResult = await pool.query(
            `SELECT COUNT(*)::int AS total
             FROM users u
             WHERE COALESCE(to_jsonb(u)->>'role', 'customer') = 'customer'
               AND (
                    $1 = '' OR
                    COALESCE(to_jsonb(u)->>'full_name', concat_ws(' ', to_jsonb(u)->>'first_name', to_jsonb(u)->>'last_name'), '') ILIKE '%' || $1 || '%' OR
                    COALESCE(to_jsonb(u)->>'email', '') ILIKE '%' || $1 || '%' OR
                    COALESCE(to_jsonb(u)->>'phone', '') ILIKE '%' || $1 || '%'
               )`,
            [search]
        );

        return res.status(200).json({
            customers: result.rows,
            pagination: {
                total: countResult.rows[0].total,
                limit,
                offset
            }
        });
    } catch (error) {
        console.error('Get customers error:', error.message);
        return res.status(500).json({ message: 'Could not load customers.' });
    }
};

const getCustomerDetails = async (req, res) => {
    try {
        const { id } = req.params;
        if (!/^\d+$/.test(id)) {
            return res.status(400).json({ message: 'Invalid customer ID.' });
        }

        const customerResult = await pool.query(
            `SELECT
                u.id,
                COALESCE(
                    NULLIF(to_jsonb(u)->>'full_name', ''),
                    NULLIF(concat_ws(' ', to_jsonb(u)->>'first_name', to_jsonb(u)->>'last_name'), ''),
                    'Customer'
                ) AS full_name,
                to_jsonb(u)->>'email' AS email,
                to_jsonb(u)->>'phone' AS phone,
                COALESCE((to_jsonb(u)->>'is_active')::boolean, TRUE) AS is_active,
                u.created_at
             FROM users u
             WHERE u.id = $1 AND COALESCE(to_jsonb(u)->>'role', 'customer') = 'customer'`,
            [id]
        );

        if (customerResult.rows.length === 0) {
            return res.status(404).json({ message: 'Customer not found.' });
        }

        // Each secondary section is loaded on its own. If one of them fails
        // (e.g. the live table has different columns than schema.sql) the
        // profile still opens, and the real cause is logged to the terminal.
        const safely = async (label, query, params) => {
            try {
                return (await pool.query(query, params)).rows;
            } catch (error) {
                console.error(
                    `Customer ${id} ${label} query failed:`,
                    error.code,
                    error.message
                );
                return [];
            }
        };

        const [orders, addressRows, interactions] = await Promise.all([
            safely(
                'orders',
                `SELECT id, order_number, status, subtotal, delivery_fee, total_amount, created_at
                 FROM orders
                 WHERE user_id = $1
                 ORDER BY created_at DESC`,
                [id]
            ),
            // to_jsonb() lets this work whichever optional columns exist.
            safely(
                'addresses',
                `SELECT
                    a.id,
                    to_jsonb(a)->>'recipient_name' AS recipient_name,
                    to_jsonb(a)->>'phone' AS phone,
                    to_jsonb(a)->>'address_line' AS address_line,
                    to_jsonb(a)->>'town' AS town,
                    to_jsonb(a)->>'county' AS county,
                    COALESCE((to_jsonb(a)->>'is_default')::boolean, FALSE) AS is_default
                 FROM addresses a
                 WHERE a.user_id = $1
                 ORDER BY a.id DESC`,
                [id]
            ),
            safely(
                'interactions',
                `SELECT
                    to_jsonb(ci)->>'interaction_type' AS interaction_type,
                    to_jsonb(ci)->'details' AS details,
                    ci.created_at
                 FROM customer_interactions ci
                 WHERE ci.user_id = $1
                 ORDER BY ci.created_at DESC
                 LIMIT 20`,
                [id]
            )
        ]);

        const addresses = [...addressRows].sort(
            (a, b) => Number(b.is_default) - Number(a.is_default)
        );

        const totalSpent = orders
            .filter(order => order.status !== 'cancelled')
            .reduce((sum, order) => sum + Number(order.total_amount || 0), 0);

        return res.status(200).json({
            customer: customerResult.rows[0],
            summary: {
                order_count: orders.length,
                total_spent: totalSpent
            },
            orders,
            addresses,
            interactions
        });
    } catch (error) {
        console.error('Get customer details error:', error.code, error.message);
        return res.status(500).json({ message: 'Could not load customer details.' });
    }
};

module.exports = {
    getCustomers,
    getCustomerDetails
};