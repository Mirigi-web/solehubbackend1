const express = require("express");
const router = express.Router();

const {
    getCart,
    replaceCart,
    addToCart,
    updateCartItem,
    removeCartItem
} = require("../controllers/cartController");

const { authMiddleware } = require("../middleware/authMiddleware");

router.use(authMiddleware);

router.get("/", getCart);
router.put("/", replaceCart);
router.post("/add", addToCart);
router.put("/item/:itemId", updateCartItem);
router.delete("/item/:itemId", removeCartItem);

module.exports = router;
