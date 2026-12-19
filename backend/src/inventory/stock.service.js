const Product = require("../models/Product.model");
const { StockMovement } = require("./stockMovement.model");
const { roundQty } = require("./units");
const { AppError } = require("../emi/utils/helpers");

// The only code that changes Product.stock. Each change is one atomic update
// of the balance plus one StockMovement row naming its source, in the
// caller's transaction when there is one. Dashboard, billing and WhatsApp all
// come through here.

// An AppError, so billing screens and the WhatsApp assistant show its message
class StockError extends AppError {
  constructor(message, status = 409) {
    super(status, message);
  }
}

const roundExpr = (expr) => ({ $round: [expr, 3] });

/**
 * Move a product's stock by baseQty (signed, base units).
 *
 * opts.guard:
 *   "available" (default for stock going out): refuse if it would go below 0
 *   "clamp": never below 0 (an IMEI product whose count had drifted)
 *   "none": allow any result (stock coming in)
 * opts.expectFrom: only if the stock is still exactly this (a change the
 *   owner confirmed against a number they saw)
 *
 * Returns { movement, before, after }.
 */
async function move(tenantId, opts, session = null) {
  const { productId, type, sourceType, sourceId = null, qty, unit, unitCostPaise = null, note, createdBy, expectFrom } = opts;
  const delta = roundQty(opts.baseQty);
  if (!Number.isFinite(delta) || delta === 0) throw new StockError("Stock change 0 nahi ho sakta", 422);
  const guard = opts.guard || (delta < 0 ? "available" : "none");

  const filter = { _id: productId, userId: tenantId };
  if (expectFrom !== undefined) filter.stock = expectFrom === 0 ? { $in: [0, null] } : expectFrom;
  else if (guard === "available" && delta < 0) filter.stock = { $gte: -delta };

  const next = roundExpr({ $add: [{ $ifNull: ["$stock", 0] }, delta] });
  const update = [{ $set: { stock: guard === "clamp" ? { $max: [0, next] } : next } }];
  const before = await Product.findOneAndUpdate(filter, update, { new: false, session, projection: { stock: 1, name: 1 } });
  if (!before) {
    const product = await Product.findOne({ _id: productId, userId: tenantId }).select("name stock").session(session);
    if (!product) throw new StockError("Product nahi mila", 404);
    if (expectFrom !== undefined) throw new StockError(`${product.name} ka stock beech me badal gaya (ab ${product.stock || 0}); dobara try karo`);
    throw new StockError(`${product.name}: stock me sirf ${product.stock || 0} hai`);
  }

  const from = before.stock || 0;
  const raw = roundQty(from + delta);
  const after = guard === "clamp" ? Math.max(0, raw) : raw;
  const actual = roundQty(after - from);
  if (actual === 0) return { movement: null, before: from, after };

  const [movement] = await StockMovement.create(
    [
      {
        tenantId,
        productId,
        type,
        baseQty: actual,
        qty,
        unit,
        balanceAfter: after,
        unitCostPaise: Number.isInteger(unitCostPaise) ? unitCostPaise : null,
        sourceType,
        sourceId,
        note,
        createdBy,
      },
    ],
    { session }
  );
  return { movement, before: from, after };
}

// Set stock to an exact count (a hand correction). expectFrom: see move()
async function setLevel(tenantId, { productId, to, expectFrom, ...rest }, session = null) {
  const target = roundQty(to);
  if (!(target >= 0)) throw new StockError("Stock 0 se kam nahi ho sakta", 422);
  let from = expectFrom;
  if (from === undefined) {
    const product = await Product.findOne({ _id: productId, userId: tenantId }).select("stock").session(session);
    if (!product) throw new StockError("Product nahi mila", 404);
    from = product.stock || 0;
  }
  if (roundQty(target - from) === 0) return { movement: null, before: from, after: target };
  return move(tenantId, { type: "ADJUSTMENT", ...rest, productId, baseQty: target - from, expectFrom: from, guard: "none" }, session);
}

// Put back a move made without a transaction, when a later step failed
async function undo(tenantId, result) {
  if (!result?.movement) return;
  const m = result.movement;
  await Product.updateOne({ _id: m.productId, userId: tenantId }, [{ $set: { stock: roundExpr({ $subtract: [{ $ifNull: ["$stock", 0] }, m.baseQty] }) } }]);
  await StockMovement.deleteOne({ tenantId, _id: m._id });
}

// A product's movements, newest first
const history = (tenantId, productId, limit = 100) =>
  StockMovement.find({ tenantId, productId }).sort({ createdAt: -1 }).limit(Math.min(limit, 500)).lean();

module.exports = { move, setLevel, undo, history, StockError };
