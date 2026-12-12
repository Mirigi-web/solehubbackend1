const express = require('express');
const router = express.Router();

const { getCustomers, getCustomerDetails } = require('../controllers/userController');
const { authMiddleware, authorizeRoles } = require('../middleware/authMiddleware');

// Apply auth to all admin routes
router.use(authMiddleware, authorizeRoles('admin'));

router.get('/admin/customers', getCustomers);
router.get('/admin/customers/:id', getCustomerDetails);

module.exports = router;