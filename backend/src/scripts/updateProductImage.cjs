const path = require("path");
require("dotenv").config({
  path: path.resolve(__dirname, "../../.env")
});

const pool = require("../config/db");

async function updateImage() {
  try {
    console.log("Database configuration:", {
      hostConfigured: Boolean(process.env.DB_HOST || process.env.PGHOST),
      databaseConfigured: Boolean(process.env.DB_NAME || process.env.PGDATABASE),
      passwordConfigured: Boolean(process.env.DB_PASSWORD || process.env.PG_PASSWORD || process.env.PGPASSWORD)
    });

    const imageUrl = process.env.PRODUCT_IMAGE_URL;

    if (!imageUrl) {
      throw new Error("Product image URL was not supplied.");
    }

    const result = await pool.query(
      `UPDATE product_images
       SET image_url = $1,
           alt_text = $2
       WHERE product_id = $3
       RETURNING id, product_id, image_url, alt_text`,
      [imageUrl, "Nike Air Force 1 Low White/White", 1]
    );

    console.log("Database update result:", result.rows);

    if (result.rowCount === 0) {
      console.log("No image record found for product ID 1.");
    }
  } catch (error) {
    console.error("Image update failed:", error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

updateImage();
