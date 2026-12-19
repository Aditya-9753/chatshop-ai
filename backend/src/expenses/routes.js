const express = require("express");
const { protect, checkSubscription } = require("../middleware/auth.middleware");
const ResponseHandler = require("../utils/response.handler");
const service = require("./expense.service");

// Shop expenses (owner login; staff accounts can't reach /api/expenses)
//
//   GET    /api/expenses?from=YYYY-MM-DD&to=YYYY-MM-DD&category=   list + totals
//   GET    /api/expenses/categories
//   POST   /api/expenses   { amount (paise), category, method, date?, note? } + Idempotency-Key
//   DELETE /api/expenses/:id

const router = express.Router();
router.use(protect, checkSubscription);

const handle = (fn, created) => async (req, res) => {
  try {
    const data = await fn(req);
    return created ? res.status(201).json({ success: true, data }) : ResponseHandler.success(res, data);
  } catch (error) {
    const status = error.status || error.statusCode;
    if (status && status < 500) return res.status(status).json({ success: false, message: error.message });
    console.error("Expense request failed:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
};

router.get(
  "/categories",
  handle(async () => Object.entries(service.CATEGORIES).map(([value, label]) => ({ value, label })))
);
router.get(
  "/",
  handle((req) => service.listExpenses(req.user._id, { from: req.query.from, to: req.query.to, category: req.query.category }))
);
router.post(
  "/",
  handle(async (req) => {
    const { amount, category, method, date, note } = req.body || {};
    const key = req.get("Idempotency-Key");
    if (!key) throw new service.ExpenseError("Idempotency-Key header chahiye", 400);
    return service.addExpense(req.user._id, { amountPaise: Number(amount), category, method, date, note, source: "DASHBOARD" }, key);
  }, true)
);
router.delete(
  "/:id",
  handle((req) => service.deleteExpense(req.user._id, req.params.id))
);

module.exports = router;
