const fs = require("fs");
const path = require("path");
const pool = require("./db");

async function migrate() {
    try {
        const file = path.resolve(
            __dirname,
            "../../database/payment_inventory_migration.sql"
        );

        const sql = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");

        await pool.query(sql);

        console.log("Payment and inventory migration completed successfully!");
    } catch (error) {
        console.error("Migration failed:", error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

migrate();
