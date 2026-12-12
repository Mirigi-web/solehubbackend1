const express = require("express");
const router = express.Router();

const { getMetadata } = require("../controllers/adminController");
const {
  authMiddleware,
  authorizeRoles
} = require("../middleware/authMiddleware");

router.use(authMiddleware, authorizeRoles("admin"));
router.get("/metadata", getMetadata);

module.exports = router;
