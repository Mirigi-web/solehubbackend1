const fs = require("fs");
const path = require("path");
const pool = require("./db");

async function migrate() {
    const client = await pool.connect();

    try {
        const file = path.resolve(
            __dirname,
            "../../database/checkout_support_migration.sql"
        );

        const sql = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");

        await client.query("BEGIN");
        await client.query(sql);
        await client.query("COMMIT");

        console.log("Checkout support migration completed successfully!");
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Checkout support migration failed:", error.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

migrate();
