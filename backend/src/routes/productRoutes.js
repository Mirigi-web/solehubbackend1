const express = require("express");
const router = express.Router();

const {
    getProducts,
    getProductById,
    createProduct,
    updateProduct,
    deleteProduct
} = require("../controllers/productController");

const {
    authMiddleware,
    authorizeRoles
} = require("../middleware/authMiddleware");

// Public product routes
router.get("/", getProducts);
router.get("/:id", getProductById);

// Admin-only product management
router.post("/", authMiddleware, authorizeRoles("admin"), createProduct);
router.put("/:id", authMiddleware, authorizeRoles("admin"), updateProduct);
router.delete("/:id", authMiddleware, authorizeRoles("admin"), deleteProduct);

module.exports = router;
