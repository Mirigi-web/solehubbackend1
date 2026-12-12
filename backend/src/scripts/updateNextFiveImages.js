const pool = require("../config/db");

const updates = [
  {
    slug: "solehub-revolution-7",
    url: "https://www.nike.ae/dw/image/v2/BDVB_PRD/on/demandware.static/-/Sites-akeneo-master-catalog/default/dw693a5039/nk/ffb/b/5/4/e/2/ffbb54e2_f757_48b3_83de_a0903f05d893.jpg",
    alt: "Nike Revolution 7 running shoe"
  },
  {
    slug: "solehub-giannis-immortality",
    url: "https://cdn.sneakers123.com/release/15284311/nike-giannis-immortality-cz4099-101.jpg",
    alt: "Nike Giannis Immortality basketball shoe"
  },
  {
    slug: "solehub-samba-og",
    url: "https://assets.adidas.com/images/h_2000%2Cf_auto%2Cq_auto%2Cfl_lossy%2Cc_fill%2Cg_auto/3bbecbdf584e40398446a8bf0117cf62_9366/Tenis_Samba_OG_Branco_B75806_01_00_standard.jpg",
    alt: "Adidas Samba OG white and black"
  },
  {
    slug: "solehub-gazelle",
    url: "https://chicagocitysports.com/cdn/shop/files/Men_sadidasOriginalsGazelleShoesBlueIG2093_11.jpg?v=1716911713&width=2400",
    alt: "Adidas Gazelle blue sneaker"
  },
  {
    slug: "solehub-campus-00s",
    url: "https://assets.adidas.com/images/w_600%2Cf_auto%2Cq_auto/620654fee520484aadb33e4c2b3cd6a1_faec/Campus_00s_Shoes_Black_JP9997_db01_00_standard.jpg",
    alt: "Adidas Campus 00s black sneaker"
  }
];

async function main() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    for (const item of updates) {
      const product = await client.query(
        "SELECT id, name FROM products WHERE slug = $1",
        [item.slug]
      );

      if (product.rowCount !== 1) {
        throw new Error(`Product not found uniquely: ${item.slug}`);
      }

      const id = product.rows[0].id;

      const existing = await client.query(
        `SELECT id FROM product_images
         WHERE product_id = $1
         ORDER BY display_order, id LIMIT 1`,
        [id]
      );

      if (existing.rowCount) {
        await client.query(
          `UPDATE product_images
           SET image_url = $1, alt_text = $2
           WHERE id = $3`,
          [item.url, item.alt, existing.rows[0].id]
        );
      } else {
        await client.query(
          `INSERT INTO product_images
           (product_id, image_url, alt_text, display_order)
           VALUES ($1, $2, $3, 1)`,
          [id, item.url, item.alt]
        );
      }

      console.log(`Updated image: ${product.rows[0].name}`);
    }

    await client.query("COMMIT");
    console.log("\nSUCCESS: Five product images updated.");
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("\nFAILED. Changes rolled back:", error.message);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
