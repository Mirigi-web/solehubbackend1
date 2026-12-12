const pool = require("../config/db");

async function main() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const product = await client.query(
      "SELECT id FROM products WHERE slug = $1",
      ["solehub-nb-574"]
    );

    if (product.rowCount !== 1) {
      throw new Error("New Balance 574 not found uniquely.");
    }

    const imageUrl =
      "https://nb.scene7.com/is/image/NB/wl574evg_nb_02_i?$pdpflexf2$=&hei=440&wid=440";

    const existing = await client.query(
      `SELECT id FROM product_images
       WHERE product_id = $1
       ORDER BY display_order, id LIMIT 1`,
      [product.rows[0].id]
    );

    if (existing.rowCount) {
      await client.query(
        `UPDATE product_images
         SET image_url = $1, alt_text = $2
         WHERE id = $3`,
        [imageUrl, "New Balance 574 Grey", existing.rows[0].id]
      );
    } else {
      await client.query(
        `INSERT INTO product_images
         (product_id, image_url, alt_text, display_order)
         VALUES ($1, $2, $3, 1)`,
        [product.rows[0].id, imageUrl, "New Balance 574 Grey"]
      );
    }

    await client.query("COMMIT");
    console.log("SUCCESS: New Balance 574 image updated only.");
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("FAILED:", error.message);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
