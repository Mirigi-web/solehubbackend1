// Inserts starter delivery zones. THESE FEES ARE PLACEHOLDERS: edit the list
// below to your real prices before running:  node src/scripts/seedDeliveryZones.js
// A zone with no town covers the whole county. Existing zones are never changed.
const pool = require("../config/db");

const zones = [
    // [county, town (null = whole county), delivery fee in KSh]
    ["Nairobi", null, 300],
    ["Kiambu", null, 400],
    ["Kajiado", null, 500],
    ["Machakos", null, 500],
    ["Mombasa", null, 800],
    ["Nakuru", null, 700],
    ["Kisumu", null, 800],
    ["Uasin Gishu", null, 800]
];

async function seed() {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");
        let added = 0;

        for (const [county, town, fee] of zones) {
            const result = await client.query(
                `INSERT INTO delivery_zones (county, town, delivery_fee)
                 SELECT $1::varchar, $2::varchar, $3::numeric
                 WHERE NOT EXISTS (
                     SELECT 1 FROM delivery_zones
                     WHERE LOWER(county) = LOWER($1::varchar)
                       AND COALESCE(LOWER(town), '') = COALESCE(LOWER($2::varchar), '')
                 )`,
                [county, town, fee]
            );
            added += result.rowCount;
        }

        await client.query("COMMIT");
        console.log(`Delivery zones added: ${added} (existing zones were left untouched).`);
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Seeding delivery zones failed:", error.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

seed();
