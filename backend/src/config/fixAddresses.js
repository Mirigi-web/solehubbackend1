const pool = require("./db");

async function run() {
    try {
        const before = await pool.query(
            `SELECT column_name, is_nullable, column_default
             FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'addresses'
             ORDER BY ordinal_position`
        );
        console.log("BEFORE:");
        console.table(before.rows);

        const hasFullName = before.rows.some(c => c.column_name === "full_name");

        await pool.query("ALTER TABLE addresses ADD COLUMN IF NOT EXISTS recipient_name VARCHAR(150)");
        await pool.query("ALTER TABLE addresses ADD COLUMN IF NOT EXISTS address_line VARCHAR(255)");
        await pool.query("ALTER TABLE addresses ADD COLUMN IF NOT EXISTS delivery_instructions TEXT");
        await pool.query("ALTER TABLE addresses ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT FALSE");
        await pool.query("ALTER TABLE addresses ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()");

        if (hasFullName) {
            await pool.query("UPDATE addresses SET recipient_name = full_name WHERE recipient_name IS NULL");
        }

        const required = ["id", "user_id", "phone", "town", "address_line", "recipient_name"];

        for (const col of before.rows) {
            if (col.is_nullable === "NO" && !col.column_default && !required.includes(col.column_name)) {
                await pool.query(`ALTER TABLE addresses ALTER COLUMN "${col.column_name}" DROP NOT NULL`);
                console.log(`Made optional: ${col.column_name}`);
            }
        }

        console.log("Done. Addresses table is ready.");
    } catch (error) {
        console.error("FAILED:", error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

run();