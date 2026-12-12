const pool = require("../config/db");

const images = [
  {
    slug: "solehub-air-max-90",
    name: "Nike Air Max 90",
    url: "https://topplinekenya.com/web/image/product.template/3556/image_1920?unique=066e1c2"
  },
  {
    slug: "solehub-dunk-panda",
    name: "Nike Dunk Low Panda",
    url: "https://www.mtemi.co.ke/images/products/nike-dunk-low.jpg"
  },
  {
    slug: "solehub-samba-og",
    name: "Adidas Samba OG",
    url: "https://topplinekenya.com/web/image/product.template/218/image_1920?unique=bba863e"
  },
  {
    slug: "solehub-nb-550",
    name: "New Balance 550",
    url: "https://www.topplinekenya.com/web/image/product.template/4527/image_1920?unique=d9ee000"
  },
  {
    slug: "solehub-nb-574",
    name: "New Balance 574",
    url: "https://www.mtemi.co.ke/images/products/nb-574-grey.jpg"
  },
  {
    slug: "solehub-suede-classic",
    name: "Puma Suede Classic",
    url: "https://res.cloudinary.com/dzvuqirue/image/upload/f_auto%2Cq_auto%2Cw_3840%2Cc_limit/v1782983024/mtemi/products/gio7gypxbugfdwnsd6i4.jpg"
  },
  {
    slug: "solehub-gel-1130",
    name: "ASICS GEL-1130",
    url: "https://www.topplinekenya.com/web/image/product.template/5788/image_1920?unique=3a5d0b6"
  },
  {
    slug: "solehub-jordan-4-retro",
    name: "Air Jordan 4 Retro",
    url: "https://res.cloudinary.com/dzvuqirue/image/upload/f_auto%2Cq_auto%2Cw_3840%2Cc_limit/v1782984497/mtemi/products/cry2ekalno4ljkw4a8ur.jpg"
  },
  {
    slug: "solehub-chuck-taylor",
    name: "Converse Chuck Taylor",
    url: "https://www.topplinekenya.com/web/image/product.template/1626/image_1920?unique=3fc9dd5"
  },
  {
    slug: "solehub-sk8-hi",
    name: "Vans Sk8-Hi",
    url: "https://assets.vans.com/images/t_img/c_fill%2Cg_center%2Cf_auto%2Ch_573%2Ce_unsharp_mask%3A100%2Cw_458/dpr_2.0/v1767633666/VN000Y18RDB-HERO/Sk8Hi-Shoe-VANS-HERO.png"
  }
];

async function updateImages() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Verify all products exist before changing anything.
    for (const item of images) {
      const result = await client.query(
        "SELECT id FROM products WHERE slug = $1",
        [item.slug]
      );

      if (!result.rows.length) {
        throw new Error(`Product not found: ${item.slug}`);
      }
    }

    for (const item of images) {
      const product = await client.query(
        "SELECT id FROM products WHERE slug = $1",
        [item.slug]
      );

      const productId = product.rows[0].id;

      const updated = await client.query(
        `UPDATE product_images
         SET image_url = $1, alt_text = $2
         WHERE id = (
           SELECT id FROM product_images
           WHERE product_id = $3
           ORDER BY display_order, id
           LIMIT 1
         )
         RETURNING id`,
        [item.url, item.name, productId]
      );

      if (!updated.rowCount) {
        await client.query(
          `INSERT INTO product_images
            (product_id, image_url, alt_text, display_order)
           VALUES ($1, $2, $3, 1)`,
          [productId, item.url, item.name]
        );
      }

      console.log(`Updated: ${item.name}`);
    }

    await client.query("COMMIT");
    console.log("\nSUCCESS: All 10 product images updated.");
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("\nUPDATE FAILED. All changes rolled back.");
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

updateImages();

