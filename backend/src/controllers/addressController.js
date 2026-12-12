const pool = require("../config/db");
const AppError = require("../utils/AppError");
const { normalizePhone } = require("../services/daraja");
const { findZoneFee } = require("../services/delivery");

const clean = (value) => String(value ?? "").trim();

const listAddresses = async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, recipient_name, phone, address_line, town, county,
                    delivery_instructions, is_default
             FROM addresses
             WHERE user_id = $1
             ORDER BY is_default DESC, id DESC`,
            [req.user.id]
        );

        res.json({ addresses: result.rows });
    } catch (error) {
        console.error("List addresses error:", error.message);
        res.status(500).json({ message: "Could not load your addresses." });
    }
};

const createAddress = async (req, res) => {
    const client = await pool.connect();

    try {
        const recipientName = clean(req.body.recipient_name);
        const phone = clean(req.body.phone);
        const addressLine = clean(req.body.address_line);
        const county = clean(req.body.county);
        const town = clean(req.body.town);
        const instructions = clean(req.body.delivery_instructions) || null;

        if (recipientName.length < 2 || recipientName.length > 150) {
            throw new AppError("Please enter the recipient's name.", 400);
        }

        normalizePhone(phone); // throws a friendly 400 if it is not a Kenyan number

        if (addressLine.length < 3 || addressLine.length > 255) {
            throw new AppError("Please enter the street, building or landmark.", 400);
        }

        if (!county || !town || county.length > 100 || town.length > 100) {
            throw new AppError("Please choose your county and town.", 400);
        }

        if (instructions && instructions.length > 500) {
            throw new AppError("Delivery instructions are too long.", 400);
        }

        if ((await findZoneFee(client, county, town)) === null) {
            throw new AppError(`We do not deliver to ${town}, ${county} yet.`, 400);
        }

        await client.query("BEGIN");

        const existing = await client.query(
            "SELECT COUNT(*)::int AS total FROM addresses WHERE user_id = $1",
            [req.user.id]
        );

        const makeDefault =
            req.body.is_default === true || existing.rows[0].total === 0;

        if (makeDefault) {
            await client.query(
                "UPDATE addresses SET is_default = FALSE WHERE user_id = $1",
                [req.user.id]
            );
        }

        const result = await client.query(
            `INSERT INTO addresses
                (user_id, recipient_name, phone, address_line, town, county,
                 delivery_instructions, is_default)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, recipient_name, phone, address_line, town, county,
                       delivery_instructions, is_default`,
            [req.user.id, recipientName, phone, addressLine, town, county, instructions, makeDefault]
        );

        await client.query("COMMIT");

        res.status(201).json({
            message: "Address saved.",
            address: result.rows[0]
        });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});

        if (error instanceof AppError) {
            return res.status(error.status).json({ message: error.message });
        }

        console.error("Create address error:", error.message);
        res.status(500).json({ message: "Could not save the address." });
    } finally {
        client.release();
    }
};

const deleteAddress = async (req, res) => {
    try {
        const result = await pool.query(
            "DELETE FROM addresses WHERE id = $1 AND user_id = $2 RETURNING id",
            [req.params.id, req.user.id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ message: "Address not found." });
        }

        res.json({ message: "Address removed." });
    } catch (error) {
        console.error("Delete address error:", error.message);
        res.status(500).json({ message: "Could not remove the address." });
    }
};

module.exports = { listAddresses, createAddress, deleteAddress };
