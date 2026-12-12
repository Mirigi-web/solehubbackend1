// Delivery pricing shared by the quote endpoint, address validation and checkout.

// Looks up the fee for a county/town. A town-specific zone wins over a
// county-wide one. Returns a number, or null when we do not deliver there.
async function findZoneFee(db, county, town) {
    const result = await db.query(
        `SELECT delivery_fee
         FROM delivery_zones
         WHERE LOWER(county) = LOWER($1)
           AND is_active = TRUE
           AND (town IS NULL OR LOWER(town) = LOWER($2))
         ORDER BY CASE WHEN town IS NULL THEN 1 ELSE 0 END
         LIMIT 1`,
        [county, town]
    );

    return result.rowCount === 0 ? null : Number(result.rows[0].delivery_fee);
}

// Orders at or above this subtotal ship free. Defaults to KSh 20,000, matching
// the storefront banner. Set FREE_DELIVERY_THRESHOLD=0 in .env to switch it off.
function freeDeliveryThreshold() {
    const raw = process.env.FREE_DELIVERY_THRESHOLD;
    const value = raw === undefined || raw === "" ? 20000 : Number(raw);
    return Number.isFinite(value) && value > 0 ? value : 0;
}

function deliveryFeeFor(zoneFee, subtotal) {
    const threshold = freeDeliveryThreshold();
    return threshold > 0 && subtotal >= threshold ? 0 : zoneFee;
}

module.exports = { findZoneFee, freeDeliveryThreshold, deliveryFeeFor };
