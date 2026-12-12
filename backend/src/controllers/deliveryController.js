const pool = require("../config/db");
const { freeDeliveryThreshold } = require("../services/delivery");

// PUBLIC: the places we deliver to, for the address form.
const getZones = async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT county, town, delivery_fee
             FROM delivery_zones
             WHERE is_active = TRUE
             ORDER BY county, town NULLS FIRST`
        );

        res.json({
            zones: result.rows,
            free_delivery_threshold: freeDeliveryThreshold()
        });
    } catch (error) {
        console.error("Delivery zones error:", error.message);
        res.status(500).json({ message: "Could not load delivery areas." });
    }
};

module.exports = { getZones };
