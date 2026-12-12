const path = require("path");
require("dotenv").config({
  path: path.resolve(__dirname, "../../.env")
});
const pool = require("../config/db");

async function run() {
  try {
    const result = await pool.query(`
      SELECT id, first_name, last_name, email, role, is_active
      FROM users
      WHERE role = 'admin'
    `);
    console.table(result.rows);
  } catch (error) {
    console.error(error.message);
  } finally {
    await pool.end();
  }
}

run();
