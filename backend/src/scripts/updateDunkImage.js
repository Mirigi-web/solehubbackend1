const pool = require("../config/db");

async function updateDunkImage() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const product = await client.query(
      "SELECT id, name FROM products WHERE slug = $1",
      ["solehub-dunk-panda"]
    );

    if (product.rowCount !== 1) {
      throw new Error("Nike Dunk Low Panda was not found uniquely.");
    }

    const productId = product.rows[0].id;
    const imageUrl = "https://feature.com/cdn/shop/products/Nike-Dunk-Low-Retro---White-Black-DD1391-100---03-06-23---Feature--VR.jpg?v=1678312186";

    const existingImage = await client.query(
      `SELECT id FROM product_images
       WHERE product_id = $1
       ORDER BY display_order, id
       LIMIT 1`,
      [productId]
    );

    if (existingImage.rowCount > 0) {
      await client.query(
        `UPDATE product_images
         SET image_url = $1, alt_text = $2
         WHERE id = $3`,
        [imageUrl, "Nike Dunk Low Panda White and Black", existingImage.rows[0].id]
      );
    } else {
      await client.query(
        `INSERT INTO product_images (product_id, image_url, alt_text, display_order)
         VALUES ($1, $2, $3, 1)`,
        [productId, imageUrl, "Nike Dunk Low Panda White and Black"]
      );
    }

    await client.query("COMMIT");
    console.log("SUCCESS: Updated only the Nike Dunk Low Panda image.");
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("UPDATE FAILED:", error.message);
  } finally {
    client.release();
    await pool.end();
  }
}

updateDunkImage();
