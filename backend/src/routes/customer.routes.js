const express = require("express");
const router = express.Router();
const { protect, checkSubscription } = require("../middleware/auth.middleware");
const {
  getCustomers,
  getCustomer,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  blockCustomer,
  addTag,
  removeTag,
  addInternalNote,
  getInternalNotes,
  deleteInternalNote,
} = require("../controllers/customer.controller");

// @route   GET /api/customers
// @desc    Get all customers
// @access  Private
router.get("/", protect, checkSubscription, getCustomers);

// @route   GET /api/customers/:id
// @desc    Get single customer
// @access  Private
router.get("/:id", protect, checkSubscription, getCustomer);

// @route   POST /api/customers
// @desc    Create new customer
// @access  Private
router.post("/", protect, checkSubscription, createCustomer);

// @route   PUT /api/customers/:id
// @desc    Update customer
// @access  Private
router.put("/:id", protect, checkSubscription, updateCustomer);

// @route   DELETE /api/customers/:id
// @desc    Delete customer
// @access  Private
router.delete("/:id", protect, checkSubscription, deleteCustomer);

// @route   PUT /api/customers/:id/block
// @desc    Block/unblock customer
// @access  Private
router.put("/:id/block", protect, checkSubscription, blockCustomer);

// @route   POST /api/customers/:id/tags
// @desc    Add tag to customer
// @access  Private
router.post("/:id/tags", protect, checkSubscription, addTag);

// @route   DELETE /api/customers/:id/tags
// @desc    Remove tag from customer
// @access  Private
router.delete("/:id/tags", protect, checkSubscription, removeTag);

// @route   POST /api/customers/:id/notes
// @desc    Add internal note
// @access  Private
router.post("/:id/notes", protect, checkSubscription, addInternalNote);

// @route   GET /api/customers/:id/notes
// @desc    Get internal notes
// @access  Private
router.get("/:id/notes", protect, checkSubscription, getInternalNotes);

// @route   DELETE /api/customers/notes/:noteId
// @desc    Delete internal note
// @access  Private
router.delete("/notes/:noteId", protect, checkSubscription, deleteInternalNote);

// ---- Customer-wise prices (owner only: staff reach EMI & billing alone) ----
const mongoose = require("mongoose");
const pricing = require("../pricing/pricing.service");
const ResponseHandler = require("../utils/response.handler");

const priceRoute = (fn) => async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return ResponseHandler.badRequest(res, "Invalid customer id");
    return ResponseHandler.success(res, await fn(req));
  } catch (error) {
    if (error.status === 404) return ResponseHandler.notFound(res, error.message);
    return ResponseHandler.badRequest(res, error.message);
  }
};

// @route   GET /api/customers/:id/prices
// @desc    Prices saved for this customer
router.get("/:id/prices", protect, checkSubscription, priceRoute((req) => pricing.listForCustomer(req.user._id, req.params.id)));

// @route   PUT /api/customers/:id/prices
// @desc    Save a price for this customer: { productId, unit?, price (paise) }
router.put(
  "/:id/prices",
  protect,
  checkSubscription,
  priceRoute((req) => {
    const { productId, unit, price } = req.body || {};
    if (!mongoose.isValidObjectId(productId)) throw new Error("Pick a product");
    return pricing.remember(req.user._id, { customerId: req.params.id, productId, unit, pricePaise: Number(price), setBy: req.user._id, source: "manual" });
  })
);

// @route   DELETE /api/customers/:id/prices/:priceId
router.delete(
  "/:id/prices/:priceId",
  protect,
  checkSubscription,
  priceRoute(async (req) => {
    if (!mongoose.isValidObjectId(req.params.priceId)) throw new Error("Invalid price id");
    await pricing.forget(req.user._id, req.params.id, req.params.priceId);
    return { deleted: true };
  })
);

module.exports = router;
