const express = require("express");
const router = express.Router();

const {
    listAddresses,
    createAddress,
    deleteAddress
} = require("../controllers/addressController");

const { authMiddleware } = require("../middleware/authMiddleware");

router.use(authMiddleware);

router.get("/", listAddresses);
router.post("/", createAddress);
router.delete("/:id", deleteAddress);

module.exports = router;
