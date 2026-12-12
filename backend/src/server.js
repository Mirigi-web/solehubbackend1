
const express = require("express");
const cors = require("cors");
require("dotenv").config();

const pool = require("./config/db");
const { startReconciler } = require("./services/paymentReconciler");

if (!process.env.JWT_SECRET) {
    console.error("JWT_SECRET is not set. Add it to .env before starting the server.");
    process.exit(1);
}

if (!process.env.MPESA_CALLBACK_SECRET) {
    console.warn(
        "WARNING: MPESA_CALLBACK_SECRET is not set. M-Pesa callbacks will be rejected until you add it to .env."
    );
}

// Import routes
const authRoutes = require("./routes/authRoutes");
const productRoutes = require("./routes/productRoutes");
const cartRoutes = require("./routes/cartRoutes");
const orderRoutes = require("./routes/orderRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const userRoutes = require("./routes/userRoutes");
const addressRoutes = require("./routes/addressRoutes");
const deliveryRoutes = require("./routes/deliveryRoutes");

// Import authentication middleware
const {
    authMiddleware,
    authorizeRoles
} = require("./middleware/authMiddleware");

const app = express();

// ==========================================
// GLOBAL MIDDLEWARE
// ==========================================

app.use(cors());
app.use(express.json());

// ==========================================
// HOME ROUTE
// ==========================================

app.get("/", (req, res) => {
    res.json({
        message: "Welcome to SoleHub API!",
        status: "Running"
    });
});

// ==========================================
// DATABASE HEALTH CHECK
// ==========================================

app.get("/api/health", async (req, res) => {
    try {
        const result = await pool.query(
            "SELECT NOW() AS database_time"
        );

        res.json({
            server: "Running",
            database: "Connected",
            time: result.rows[0].database_time
        });

    } catch (error) {
        console.error("Database error:", error.message);

        res.status(500).json({
            server: "Running",
            database: "Disconnected"
        });
    }
});

// ==========================================
// APPLICATION ROUTES
// ==========================================

app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/users", userRoutes);
app.use("/api/addresses", addressRoutes);
app.use("/api/delivery", deliveryRoutes);

// ==========================================
// ADMIN DASHBOARD METADATA
// ==========================================

app.get(
    "/api/admin/metadata",
    authMiddleware,
    authorizeRoles("admin"),
    async (req, res) => {
        try {
            const [brandsResult, categoriesResult] =
                await Promise.all([
                    pool.query(`
                        SELECT id, name
                        FROM brands
                        ORDER BY name ASC
                    `),

                    pool.query(`
                        SELECT id, name
                        FROM categories
                        ORDER BY name ASC
                    `)
                ]);

            res.json({
                brands: brandsResult.rows,
                categories: categoriesResult.rows
            });

        } catch (error) {
            console.error(
                "Admin metadata error:",
                error.message
            );

            res.status(500).json({
                message: "Failed to load admin metadata."
            });
        }
    }
);

// ==========================================
// AUTHENTICATED USER CHECK
// ==========================================

app.get(
    "/api/auth/me",
    authMiddleware,
    (req, res) => {
        res.json({
            message: "Authenticated successfully.",
            user: req.user
        });
    }
);

// ==========================================
// START SERVER
// ==========================================

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(
        `SoleHub API running on port ${PORT}`
    );

    // Settles lost M-Pesa callbacks and releases stock held by abandoned orders.
    startReconciler();
});
