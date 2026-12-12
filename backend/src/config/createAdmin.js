const bcrypt = require("bcryptjs");
const pool = require("./db");

async function createAdmin() {
    const password = process.env.SOLEHUB_ADMIN_PASSWORD;

    if (!password || password.length < 12) {
        console.error("Please provide a password of at least 12 characters.");
        process.exitCode = 1;
        return;
    }

    try {
        const passwordHash = await bcrypt.hash(password, 12);

        const result = await pool.query(
            `INSERT INTO users
                (first_name, last_name, email, password_hash, role, is_active)
             VALUES ($1, $2, $3, $4, 'admin', TRUE)
             ON CONFLICT (email)
             DO UPDATE SET
                first_name = EXCLUDED.first_name,
                last_name = EXCLUDED.last_name,
                password_hash = EXCLUDED.password_hash,
                role = 'admin',
                is_active = TRUE,
                updated_at = NOW()
             RETURNING id, first_name, last_name, email, role`,
            ["Joel", "Mirigi", "joelmirigi@gmail.com", passwordHash]
        );

        console.log("Administrator account created successfully!");
        console.table(result.rows);

    } catch (error) {
        console.error("Admin setup failed:", error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

createAdmin();
