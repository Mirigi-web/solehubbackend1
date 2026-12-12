const pool = require("../config/db");
const AppError = require("../utils/AppError");

// GET OR CREATE CUSTOMER CART
async function getOrCreateCart(client, userId) {
    const result = await client.query(
        `INSERT INTO carts (user_id, status)
         VALUES ($1, 'active')
         ON CONFLICT (user_id)
         DO UPDATE SET status = 'active', updated_at = NOW()
         RETURNING id`,
        [userId]
    );

    return result.rows[0].id;
}

// VIEW CART
const getCart = async (req, res) => {
    try {
        const cartResult = await pool.query(
            "SELECT id FROM carts WHERE user_id = $1 AND status = 'active'",
            [req.user.id]
        );

        if (cartResult.rows.length === 0) {
            return res.json({
                items: [],
                total_items: 0,
                subtotal: 0
            });
        }

        const cartId = cartResult.rows[0].id;

        const result = await pool.query(`
            SELECT
                ci.id AS cart_item_id,
                ci.quantity,
                pv.id AS variant_id,
                pv.sku,
                pv.shoe_size,
                pv.size_system,
                pv.colour,
                pv.stock_quantity,
                p.id AS product_id,
                p.name,
                p.price,
                pi.image_url,
                (p.price * ci.quantity) AS line_total
            FROM cart_items ci
            JOIN product_variants pv ON ci.variant_id = pv.id
            JOIN products p ON pv.product_id = p.id
            LEFT JOIN LATERAL (
                SELECT image_url
                FROM product_images
                WHERE product_id = p.id
                ORDER BY is_primary DESC NULLS LAST, display_order ASC
                LIMIT 1
            ) pi ON TRUE
            WHERE ci.cart_id = $1
            ORDER BY ci.id DESC
        `, [cartId]);

        const subtotal = result.rows.reduce(
            (sum, item) => sum + Number(item.line_total),
            0
        );

        const totalItems = result.rows.reduce(
            (sum, item) => sum + item.quantity,
            0
        );

        res.json({
            items: result.rows,
            total_items: totalItems,
            subtotal: Number(subtotal.toFixed(2))
        });

    } catch (error) {
        console.error("Get cart error:", error.message);
        res.status(500).json({
            message: "Failed to retrieve shopping cart."
        });
    }
};

// ADD ITEM TO CART
const addToCart = async (req, res) => {
    const client = await pool.connect();

    try {
        const { variant_id, quantity = 1 } = req.body;
        const requestedQuantity = Number(quantity);

        if (!variant_id || !Number.isInteger(requestedQuantity) || requestedQuantity < 1) {
            return res.status(400).json({
                message: "A valid variant ID and quantity are required."
            });
        }

        await client.query("BEGIN");

        const variantResult = await client.query(`
            SELECT
                pv.id,
                pv.stock_quantity,
                p.is_active,
                p.price
            FROM product_variants pv
            JOIN products p ON pv.product_id = p.id
            WHERE pv.id = $1
            FOR UPDATE OF pv
        `, [variant_id]);

        if (variantResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                message: "Sneaker size or variant not found."
            });
        }

        const variant = variantResult.rows[0];

        if (!variant.is_active) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                message: "This sneaker is currently unavailable."
            });
        }

        const cartId = await getOrCreateCart(client, req.user.id);

        const existing = await client.query(
            `SELECT id, quantity
             FROM cart_items
             WHERE cart_id = $1 AND variant_id = $2`,
            [cartId, variant_id]
        );

        const currentQuantity = existing.rows.length
            ? existing.rows[0].quantity
            : 0;

        const newQuantity = currentQuantity + requestedQuantity;

        if (newQuantity > variant.stock_quantity) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                message: "Not enough stock available.",
                available_stock: variant.stock_quantity,
                already_in_cart: currentQuantity
            });
        }

        if (existing.rows.length > 0) {
            await client.query(
                `UPDATE cart_items
                 SET quantity = $1
                 WHERE id = $2`,
                [newQuantity, existing.rows[0].id]
            );
        } else {
            await client.query(
                `INSERT INTO cart_items
                 (cart_id, variant_id, quantity)
                 VALUES ($1, $2, $3)`,
                [cartId, variant_id, requestedQuantity]
            );
        }

        await client.query(
            "UPDATE carts SET updated_at = NOW() WHERE id = $1",
            [cartId]
        );

        await client.query("COMMIT");

        res.status(200).json({
            message: "Sneaker added to cart successfully.",
            quantity: newQuantity
        });

    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Add to cart error:", error.message);

        res.status(500).json({
            message: "Failed to add sneaker to cart."
        });
    } finally {
        client.release();
    }
};

// UPDATE CART ITEM QUANTITY
const updateCartItem = async (req, res) => {
    const client = await pool.connect();

    try {
        const { quantity } = req.body;
        const newQuantity = Number(quantity);

        if (!Number.isInteger(newQuantity) || newQuantity < 1) {
            return res.status(400).json({
                message: "Quantity must be at least 1."
            });
        }

        await client.query("BEGIN");

        const itemResult = await client.query(`
            SELECT
                ci.id,
                ci.cart_id,
                ci.variant_id,
                pv.stock_quantity
            FROM cart_items ci
            JOIN carts c ON ci.cart_id = c.id
            JOIN product_variants pv ON ci.variant_id = pv.id
            WHERE ci.id = $1 AND c.user_id = $2
            FOR UPDATE OF pv
        `, [req.params.itemId, req.user.id]);

        if (itemResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                message: "Cart item not found."
            });
        }

        const item = itemResult.rows[0];

        if (newQuantity > item.stock_quantity) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                message: "Requested quantity exceeds available stock.",
                available_stock: item.stock_quantity
            });
        }

        await client.query(
            "UPDATE cart_items SET quantity = $1 WHERE id = $2",
            [newQuantity, item.id]
        );

        await client.query(
            "UPDATE carts SET updated_at = NOW() WHERE id = $1",
            [item.cart_id]
        );

        await client.query("COMMIT");

        res.json({
            message: "Cart quantity updated successfully.",
            quantity: newQuantity
        });

    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Update cart error:", error.message);

        res.status(500).json({
            message: "Failed to update cart item."
        });
    } finally {
        client.release();
    }
};

// REMOVE CART ITEM
const removeCartItem = async (req, res) => {
    try {
        const result = await pool.query(`
            DELETE FROM cart_items ci
            USING carts c
            WHERE ci.cart_id = c.id
            AND ci.id = $1
            AND c.user_id = $2
            RETURNING ci.id
        `, [req.params.itemId, req.user.id]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Cart item not found."
            });
        }

        res.json({
            message: "Item removed from cart successfully."
        });

    } catch (error) {
        console.error("Remove cart item error:", error.message);

        res.status(500).json({
            message: "Failed to remove cart item."
        });
    }
};

// REPLACE CART CONTENTS (used by checkout to sync the storefront bag)
const replaceCart = async (req, res) => {
    const client = await pool.connect();

    try {
        const incoming = req.body.items;

        if (!Array.isArray(incoming) || incoming.length === 0 || incoming.length > 50) {
            throw new AppError("Your bag is empty.", 400);
        }

        // Merge duplicate variants and validate every line.
        const wanted = new Map();

        for (const line of incoming) {
            const variantId = Number(line.variant_id);
            const quantity = Number(line.quantity);

            if (
                !Number.isInteger(variantId) || variantId < 1 ||
                !Number.isInteger(quantity) || quantity < 1 || quantity > 20
            ) {
                throw new AppError("Your bag contains an invalid item.", 400);
            }

            wanted.set(variantId, (wanted.get(variantId) || 0) + quantity);
        }

        await client.query("BEGIN");

        const variants = await client.query(
            `SELECT pv.id, pv.stock_quantity, pv.shoe_size,
                    p.name, p.is_active
             FROM product_variants pv
             JOIN products p ON pv.product_id = p.id
             WHERE pv.id = ANY($1::bigint[])
             ORDER BY pv.id
             FOR UPDATE OF pv`,
            [[...wanted.keys()]]
        );

        const byId = new Map(variants.rows.map(row => [Number(row.id), row]));

        for (const [variantId, quantity] of wanted) {
            const variant = byId.get(variantId);

            if (!variant || !variant.is_active) {
                throw new AppError("An item in your bag is no longer available.", 409);
            }

            if (quantity > variant.stock_quantity) {
                throw new AppError(
                    variant.stock_quantity > 0
                        ? `Only ${variant.stock_quantity} left of ${variant.name} (UK ${variant.shoe_size}). Please reduce the quantity in your bag.`
                        : `${variant.name} (UK ${variant.shoe_size}) is out of stock. Please remove it from your bag.`,
                    409
                );
            }
        }

        const cartId = await getOrCreateCart(client, req.user.id);

        await client.query("DELETE FROM cart_items WHERE cart_id = $1", [cartId]);

        for (const [variantId, quantity] of wanted) {
            await client.query(
                `INSERT INTO cart_items (cart_id, variant_id, quantity)
                 VALUES ($1, $2, $3)`,
                [cartId, variantId, quantity]
            );
        }

        await client.query("COMMIT");

        res.json({ message: "Bag saved.", item_count: wanted.size });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});

        if (error instanceof AppError) {
            return res.status(error.status).json({ message: error.message });
        }

        console.error("Replace cart error:", error.message);
        res.status(500).json({ message: "Could not save your bag." });
    } finally {
        client.release();
    }
};

module.exports = {
    getCart,
    replaceCart,
    addToCart,
    updateCartItem,
    removeCartItem
};
