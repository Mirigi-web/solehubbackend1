const express = require("express");
const router = express.Router();

const { getZones } = require("../controllers/deliveryController");

router.get("/zones", getZones);

module.exports = router;
