const pool = require("../config/db");

const getMetadata = async (req, res) => {
  try {
    const [brands, categories] = await Promise.all([
      pool.query("SELECT id, name FROM brands ORDER BY name"),
      pool.query("SELECT id, name FROM categories ORDER BY name")
    ]);

    res.json({
      brands: brands.rows,
      categories: categories.rows
    });
  } catch (error) {
    console.error("Admin metadata error:", error.message);
    res.status(500).json({
      message: "Could not load product options."
    });
  }
};

module.exports = { getMetadata };
