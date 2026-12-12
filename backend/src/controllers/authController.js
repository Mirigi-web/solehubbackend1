const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const pool = require("../config/db");

const generateToken = (user) => {
    return jwt.sign(
        {
            id: user.id,
            email: user.email,
            role: user.role
        },
        process.env.JWT_SECRET,
        { expiresIn: "7d" }
    );
};

// CUSTOMER REGISTRATION
const register = async (req, res) => {
    try {
        const { full_name, email, phone, password } = req.body;

        if (!full_name || !email || !password) {
            return res.status(400).json({
                message: "Full name, email and password are required."
            });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const nameParts = full_name.trim().split(/\s+/);

        const firstName = nameParts.shift();
        const lastName = nameParts.join(" ") || firstName;

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            return res.status(400).json({
                message: "Please provide a valid email address."
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                message: "Password must contain at least 8 characters."
            });
        }

        if (firstName.length < 2) {
            return res.status(400).json({
                message: "Please provide a valid full name."
            });
        }

        const existingUser = await pool.query(
            "SELECT id FROM users WHERE email = $1",
            [normalizedEmail]
        );

        if (existingUser.rows.length > 0) {
            return res.status(409).json({
                message: "An account with this email already exists."
            });
        }

        const passwordHash = await bcrypt.hash(password, 12);

        const result = await pool.query(
            `INSERT INTO users
            (first_name, last_name, email, phone, password_hash, role)
            VALUES ($1, $2, $3, $4, $5, 'customer')
            RETURNING id, first_name, last_name, email, phone, role, created_at`,
            [
                firstName,
                lastName,
                normalizedEmail,
                phone ? phone.trim() : null,
                passwordHash
            ]
        );

        const user = result.rows[0];
        const token = generateToken(user);

        return res.status(201).json({
            message: "Account created successfully.",
            token,
            user: {
                ...user,
                full_name: `${user.first_name} ${user.last_name}`
            }
        });

    } catch (error) {
        console.error("Registration error:", error.message);

        if (error.code === "23505") {
            return res.status(409).json({
                message: "This email or phone number is already registered."
            });
        }

        return res.status(500).json({
            message: "Registration failed. Please try again."
        });
    }
};

// USER LOGIN
const login = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: "Email and password are required."
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        const result = await pool.query(
            `SELECT id, first_name, last_name, email,
            phone, password_hash, role, is_active
            FROM users
            WHERE email = $1`,
            [normalizedEmail]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({
                message: "Invalid email or password."
            });
        }

        const user = result.rows[0];

        if (!user.is_active) {
            return res.status(403).json({
                message: "This account has been deactivated."
            });
        }

        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches) {
            return res.status(401).json({
                message: "Invalid email or password."
            });
        }

        const token = generateToken(user);

        delete user.password_hash;
        delete user.is_active;

        return res.status(200).json({
            message: "Login successful.",
            token,
            user: {
                ...user,
                full_name: `${user.first_name} ${user.last_name}`
            }
        });

    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            message: "Login failed. Please try again."
        });
    }
};

module.exports = {
    register,
    login
};
