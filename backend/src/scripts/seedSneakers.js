const pool = require("../config/db");

const imageUrls = [
  "https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=900&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1552346154-21d32810aba3?w=900&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1608231387042-66d1773070a5?w=900&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1495555961986-6d4c1ecb7be3?w=900&auto=format&fit=crop",
  "https://assets.adidas.com/images/a34f007a106043afb2f3afab00e997ee_9366/Samba_OG_Shoes_White_IG1024_01_standard.jpg"
];

const brands = [
  "Nike", "Adidas", "Jordan", "New Balance", "Puma",
  "Reebok", "Converse", "Vans", "ASICS", "Umbro"
];

const categories = [
  "Running Shoes",
  "Lifestyle Sneakers",
  "Basketball Shoes",
  "Training Shoes",
  "Skate Shoes"
];

const products = [
  ["Nike", "Lifestyle Sneakers", "Nike Dunk Low Panda", 13500, "Black/White", "dunk-panda"],
  ["Nike", "Running Shoes", "Nike Air Max 90", 16500, "White/Grey", "air-max-90"],
  ["Nike", "Lifestyle Sneakers", "Nike Air Max 97", 18500, "Silver", "air-max-97"],
  ["Nike", "Running Shoes", "Nike Revolution 7", 9500, "Black", "revolution-7"],
  ["Nike", "Basketball Shoes", "Nike Giannis Immortality", 14500, "Black/Red", "giannis-immortality"],
  ["Adidas", "Lifestyle Sneakers", "Adidas Samba OG", 14000, "White/Black", "samba-og"],
  ["Adidas", "Lifestyle Sneakers", "Adidas Gazelle", 13500, "Blue/White", "gazelle"],
  ["Adidas", "Lifestyle Sneakers", "Adidas Campus 00s", 14500, "Grey/White", "campus-00s"],
  ["Adidas", "Running Shoes", "Adidas Ultraboost", 19000, "Black", "ultraboost"],
  ["Adidas", "Training Shoes", "Adidas Runfalcon", 9000, "Black/White", "runfalcon"],
  ["Jordan", "Basketball Shoes", "Air Jordan 1 Mid", 18000, "Black/White", "jordan-1-mid"],
  ["Jordan", "Basketball Shoes", "Air Jordan 4 Retro", 24000, "Black/Red", "jordan-4-retro"],
  ["Jordan", "Lifestyle Sneakers", "Jordan Stay Loyal", 15500, "White/Red", "stay-loyal"],
  ["Jordan", "Basketball Shoes", "Jordan Max Aura", 16000, "Black", "max-aura"],
  ["New Balance", "Lifestyle Sneakers", "New Balance 574", 12500, "Grey", "nb-574"],
  ["New Balance", "Lifestyle Sneakers", "New Balance 550", 15000, "White/Green", "nb-550"],
  ["New Balance", "Running Shoes", "New Balance 530", 14500, "White/Silver", "nb-530"],
  ["New Balance", "Lifestyle Sneakers", "New Balance 9060", 21000, "Cream/Grey", "nb-9060"],
  ["New Balance", "Running Shoes", "New Balance 2002R", 18500, "Grey", "nb-2002r"],
  ["Puma", "Lifestyle Sneakers", "Puma Suede Classic", 10500, "Navy", "suede-classic"],
  ["Puma", "Running Shoes", "Puma Flyer Runner", 9500, "Black/White", "flyer-runner"],
  ["Puma", "Lifestyle Sneakers", "Puma RS-X", 15500, "White/Blue", "rs-x"],
  ["ASICS", "Running Shoes", "ASICS GEL-1130", 15500, "White/Silver", "gel-1130"],
  ["ASICS", "Running Shoes", "ASICS GEL-Kayano 14", 19500, "Silver/Black", "gel-kayano-14"],
  ["Converse", "Lifestyle Sneakers", "Converse Chuck Taylor All Star", 8500, "Black", "chuck-taylor"],
  ["Converse", "Lifestyle Sneakers", "Converse Chuck 70", 11500, "Cream", "chuck-70"],
  ["Vans", "Skate Shoes", "Vans Old Skool", 10500, "Black/White", "old-skool"],
  ["Vans", "Skate Shoes", "Vans Sk8-Hi", 12000, "Black/White", "sk8-hi"],
  ["Reebok", "Training Shoes", "Reebok Classic Leather", 11000, "White", "classic-leather"],
  ["Umbro", "Lifestyle Sneakers", "Umbro Terrace Sneaker", 9500, "White/Black", "terrace-sneaker"]
];

async function seed() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    for (const brand of brands) {
      await client.query(
        `INSERT INTO brands (name)
         VALUES ($1)
         ON CONFLICT (name) DO NOTHING`,
        [brand]
      );
    }

    for (const category of categories) {
      await client.query(
        `INSERT INTO categories (name)
         VALUES ($1)
         ON CONFLICT (name) DO NOTHING`,
        [category]
      );
    }

    let added = 0;
    let skipped = 0;

    for (let i = 0; i < products.length; i++) {
      const [brandName, categoryName, name, price, colour, code] = products[i];

      const brandResult = await client.query(
        "SELECT id FROM brands WHERE name = $1",
        [brandName]
      );

      const categoryResult = await client.query(
        "SELECT id FROM categories WHERE name = $1",
        [categoryName]
      );

      if (!brandResult.rows.length || !categoryResult.rows.length) {
        throw new Error(`Missing brand/category for ${name}`);
      }

      const slug = `solehub-${code}`;

      const productResult = await client.query(
        `INSERT INTO products
          (brand_id, category_id, name, slug, description,
           price, compare_at_price, featured, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
         ON CONFLICT (slug) DO NOTHING
         RETURNING id`,
        [
          brandResult.rows[0].id,
          categoryResult.rows[0].id,
          name,
          slug,
          `${name}. A stylish sneaker available at SoleHub.`,
          price,
          Math.round(price * 1.12),
          i < 4
        ]
      );

      if (!productResult.rows.length) {
        skipped++;
        continue;
      }

      const productId = productResult.rows[0].id;
      const imageUrl = imageUrls[i % imageUrls.length];

      await client.query(
        `INSERT INTO product_images
          (product_id, image_url, alt_text, display_order)
         VALUES ($1, $2, $3, 1)`,
        [productId, imageUrl, name]
      );

      for (const size of [7, 8, 9, 10]) {
        await client.query(
          `INSERT INTO product_variants
            (product_id, sku, size_system, shoe_size, colour, stock_quantity)
           VALUES ($1, $2, 'UK', $3, $4, $5)
           ON CONFLICT (sku) DO NOTHING`,
          [productId, `SH-${code.toUpperCase()}-UK${size}`, size, colour, 5]
        );
      }

      added++;
    }

    await client.query("COMMIT");

    console.log("\nSoleHub catalogue seed completed.");
    console.log(`New products added: ${added}`);
    console.log(`Existing seed products skipped: ${skipped}`);
    console.log("Your existing products were not deleted or modified.");
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Seed failed. Database changes rolled back.");
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

seed();
