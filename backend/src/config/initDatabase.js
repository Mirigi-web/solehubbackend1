const fs = require("fs");
const path = require("path");
const pool = require("./db");

async function initializeDatabase() {
    try {
        const schemaPath = path.resolve(
            __dirname,
            "../../database/schema.sql"
        );

        const schema = fs.readFileSync(schemaPath, "utf8");

        console.log("Connecting to SoleHub database...");

        await pool.query(schema);

        console.log("SoleHub database initialized successfully!");
        console.log("Tables, indexes, brands and categories are ready.");
    } catch (error) {
        console.error("Database initialization failed:");
        console.error(error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

initializeDatabase();
