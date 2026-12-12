const express = require("express");
const router = express.Router();

const {
    initiateSTKPush,
    mpesaCallback
} = require("../controllers/paymentController");

const { authMiddleware } = require("../middleware/authMiddleware");

// Public Safaricom callback. It cannot use customer login, so the URL itself
// carries a secret: DARAJA_CALLBACK_URL=https://your-domain/api/payments/callback/<MPESA_CALLBACK_SECRET>
router.post("/callback/:secret", mpesaCallback);

// Customers must be authenticated to initiate payment.
router.post("/stkpush", authMiddleware, initiateSTKPush);

module.exports = router;
