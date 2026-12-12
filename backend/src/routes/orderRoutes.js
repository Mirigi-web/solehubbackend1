const express = require("express");
const router = express.Router();

const {
    checkout,
    quote,
    getMyOrder,
    getMyOrders,
    getAllOrders,
    getOrderDetails,
    updateOrderStatus
} = require("../controllers/orderController");

const {
    authMiddleware,
    authorizeRoles
} = require("../middleware/authMiddleware");

// All order endpoints require a valid login.
router.use(authMiddleware);

// Customer endpoints
router.post("/quote", quote);
router.post("/checkout", checkout);
router.get("/my-orders", getMyOrders);
router.get("/my-orders/:id", getMyOrder);

// Administrator endpoints
router.get("/admin", authorizeRoles("admin"), getAllOrders);
router.get("/admin/:id", authorizeRoles("admin"), getOrderDetails);
router.put("/admin/:id/status", authorizeRoles("admin"), updateOrderStatus);

module.exports = router;

