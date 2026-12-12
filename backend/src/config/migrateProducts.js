const fs = require("fs");
const path = require("path");
const pool = require("./db");

async function migrateProducts() {
    try {
        const migrationPath = path.resolve(
            __dirname,
            "../../database/product_migration.sql"
        );

        const migration = fs.readFileSync(migrationPath, "utf8")
            .replace(/^\uFEFF/, "");

        await pool.query("BEGIN");
        await pool.query(migration);
        await pool.query("COMMIT");

        console.log("Product database migration completed successfully!");

    } catch (error) {
        await pool.query("ROLLBACK").catch(() => {});
        console.error("Product migration failed:", error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

migrateProducts();
