const path = require("path");
require("dotenv").config({
  path: path.resolve(__dirname, "../../.env")
});

const pool = require("../config/db");

async function inspect() {
  try {
    const columns = await pool.query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_name = 'users'
      ORDER BY ordinal_position
    `);

    const roles = await pool.query(`
      SELECT role, COUNT(*)::int AS total
      FROM users
      GROUP BY role
      ORDER BY role
    `);

    const products = await pool.query(`
      SELECT COUNT(*)::int AS total
      FROM products
    `);

    console.log("\nUSER TABLE COLUMNS:");
    console.table(columns.rows);

    console.log("\nUSER ROLES:");
    console.table(roles.rows);

    console.log("\nPRODUCT COUNT:");
    console.log(products.rows[0].total);

  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

inspect();
