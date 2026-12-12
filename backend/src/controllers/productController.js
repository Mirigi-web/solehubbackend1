const pool = require("../config/db");

// GET ALL PRODUCTS
const getProducts = async (req, res) => {
    try {
        const { brand, category, search, min_price, max_price } = req.query;

        let query = `
            SELECT
                p.*,
                b.name AS brand_name,
                c.name AS category_name,
                COALESCE(
                    json_agg(
                        DISTINCT jsonb_build_object(
                            'id', pi.id,
                            'image_url', pi.image_url,
                            'alt_text', pi.alt_text
                        )
                    ) FILTER (WHERE pi.id IS NOT NULL),
                    '[]'
                ) AS images,
                COALESCE(
                    json_agg(
                        DISTINCT jsonb_build_object(
                            'id', pv.id,
                            'sku', pv.sku,
                            'size_system', pv.size_system,
                            'shoe_size', pv.shoe_size,
                            'colour', pv.colour,
                            'stock_quantity', pv.stock_quantity
                        )
                    ) FILTER (WHERE pv.id IS NOT NULL),
                    '[]'
                ) AS variants
            FROM products p
            LEFT JOIN brands b ON p.brand_id = b.id
            LEFT JOIN categories c ON p.category_id = c.id
            LEFT JOIN product_images pi ON p.id = pi.product_id
            LEFT JOIN product_variants pv ON p.id = pv.product_id
            WHERE p.is_active = TRUE
        `;

        const values = [];

        if (brand) {
            values.push(brand);
            query += ` AND LOWER(b.name) = LOWER($${values.length})`;
        }

        if (category) {
            values.push(category);
            query += ` AND LOWER(c.name) = LOWER($${values.length})`;
        }

        if (search) {
            values.push(`%${search}%`);
            query += ` AND (p.name ILIKE $${values.length} OR b.name ILIKE $${values.length})`;
        }

        if (min_price !== undefined) {
            values.push(Number(min_price));
            query += ` AND p.price >= $${values.length}`;
        }

        if (max_price !== undefined) {
            values.push(Number(max_price));
            query += ` AND p.price <= $${values.length}`;
        }

        query += `
            GROUP BY p.id, b.name, c.name
            ORDER BY p.created_at DESC
        `;

        const result = await pool.query(query, values);

        res.json({
            count: result.rowCount,
            products: result.rows
        });

    } catch (error) {
        console.error("Get products error:", error.message);
        res.status(500).json({ message: "Failed to retrieve products." });
    }
};

// GET SINGLE PRODUCT
const getProductById = async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                p.*,
                b.name AS brand_name,
                c.name AS category_name
            FROM products p
            LEFT JOIN brands b ON p.brand_id = b.id
            LEFT JOIN categories c ON p.category_id = c.id
            WHERE p.id = $1 AND p.is_active = TRUE
        `, [req.params.id]);

        if (result.rows.length === 0) {
            return res.status(404).json({ message: "Product not found." });
        }

        const product = result.rows[0];

        const images = await pool.query(
            "SELECT * FROM product_images WHERE product_id = $1 ORDER BY display_order",
            [product.id]
        );

        const variants = await pool.query(
            "SELECT * FROM product_variants WHERE product_id = $1 ORDER BY shoe_size",
            [product.id]
        );

        res.json({
            product,
            images: images.rows,
            variants: variants.rows
        });

    } catch (error) {
        console.error("Get product error:", error.message);
        res.status(500).json({ message: "Failed to retrieve product." });
    }
};

// CREATE PRODUCT
const createProduct = async (req, res) => {
    const client = await pool.connect();

    try {
        const {
            brand_id,
            category_id,
            name,
            description,
            price,
            compare_at_price,
            featured,
            images,
            variants
        } = req.body;

        if (!name || !price || Number(price) <= 0 || !Number.isFinite(Number(price))) {
            return res.status(400).json({
                message: "A valid product name and price are required."
            });
        }

        const slug = `${name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${Date.now()}`;

        await client.query("BEGIN");

        const productResult = await client.query(`
            INSERT INTO products
            (brand_id, category_id, name, slug, description, price, compare_at_price, featured)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            RETURNING *
        `, [
            brand_id || null,
            category_id || null,
            name.trim(),
            slug,
            description || null,
            Number(price),
            compare_at_price ? Number(compare_at_price) : null,
            featured === true || featured === "true"
        ]);

        const product = productResult.rows[0];

        if (Array.isArray(images)) {
            for (const image of images) {
                if (!image.image_url) {
                    throw new Error("Every product image must have an image_url.");
                }

                await client.query(`
                    INSERT INTO product_images
                    (product_id, image_url, alt_text, display_order)
                    VALUES ($1, $2, $3, $4)
                `, [
                    product.id,
                    image.image_url,
                    image.alt_text || name,
                    image.display_order || 0
                ]);
            }
        }

        if (Array.isArray(variants)) {
            for (const variant of variants) {
                if (!variant.sku || !variant.shoe_size || !variant.colour) {
                    throw new Error("Every variant needs a SKU, shoe size and colour.");
                }

                await client.query(`
                    INSERT INTO product_variants
                    (product_id, sku, size_system, shoe_size, colour, stock_quantity)
                    VALUES ($1, $2, $3, $4, $5, $6)
                `, [
                    product.id,
                    variant.sku,
                    variant.size_system || "UK",
                    String(variant.shoe_size),
                    variant.colour.trim(),
                    Number(variant.stock_quantity || 0)
                ]);
            }
        }

        await client.query("COMMIT");

        res.status(201).json({
            message: "Product created successfully.",
            product
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Create product error:", error.message);

        res.status(error.code === "23505" ? 409 : 400).json({
            message: error.code === "23505"
                ? "A product SKU or slug already exists."
                : "Failed to create product.",
            error: error.message
        });

    } finally {
        client.release();
    }
};

// UPDATE PRODUCT
const updateProduct = async (req, res) => {
    try {
        const {
            brand_id,
            category_id,
            name,
            description,
            price,
            compare_at_price,
            featured,
            is_active
        } = req.body;

        const result = await pool.query(`
            UPDATE products
            SET
                brand_id = COALESCE($1, brand_id),
                category_id = COALESCE($2, category_id),
                name = COALESCE($3, name),
                description = COALESCE($4, description),
                price = COALESCE($5, price),
                compare_at_price = COALESCE($6, compare_at_price),
                featured = COALESCE($7, featured),
                is_active = COALESCE($8, is_active),
                updated_at = NOW()
            WHERE id = $9
            RETURNING *
        `, [
            brand_id ?? null,
            category_id ?? null,
            name ?? null,
            description ?? null,
            price ?? null,
            compare_at_price ?? null,
            featured ?? null,
            is_active ?? null,
            req.params.id
        ]);

        if (result.rows.length === 0) {
            return res.status(404).json({ message: "Product not found." });
        }

        res.json({
            message: "Product updated successfully.",
            product: result.rows[0]
        });

    } catch (error) {
        console.error("Update product error:", error.message);
        res.status(500).json({ message: "Failed to update product." });
    }
};

// DEACTIVATE PRODUCT
const deleteProduct = async (req, res) => {
    try {
        const result = await pool.query(`
            UPDATE products
            SET is_active = FALSE, updated_at = NOW()
            WHERE id = $1
            RETURNING id, name
        `, [req.params.id]);

        if (result.rows.length === 0) {
            return res.status(404).json({ message: "Product not found." });
        }

        res.json({
            message: "Product deactivated successfully.",
            product: result.rows[0]
        });

    } catch (error) {
        console.error("Delete product error:", error.message);
        res.status(500).json({ message: "Failed to deactivate product." });
    }
};

module.exports = {
    getProducts,
    getProductById,
    createProduct,
    updateProduct,
    deleteProduct
};

