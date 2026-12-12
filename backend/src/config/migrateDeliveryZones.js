const fs = require("fs");
const path = require("path");
const pool = require("./db");

async function runMigration() {
    try {
        const file = path.resolve(__dirname, "../../database/delivery_zones.sql");
        const sql = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");

        await pool.query(sql);

        console.log("Delivery zones table created successfully!");
    } catch (error) {
        console.error("Delivery zones migration failed:", error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

runMigration();
