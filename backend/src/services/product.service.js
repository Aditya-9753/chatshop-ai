const Product = require("../models/Product.model");
const { assertWithinLimit } = require("../billing/subscriptions");
const sharedCache = require("../utils/sharedCache");
const stockService = require("../inventory/stock.service");
const { manualCostFields } = require("../pricing/pricing.service");
const { BASE_UNITS, allowsDecimal, qtyProblem } = require("../inventory/units");

const fail = (message) => {
  throw new Error(message);
};

// Rupees typed in a form ("45", "45.50", "") → paise, null for blank
function paiseFromForm(value, label) {
  if (value === undefined) return undefined;
  if (value === null || String(value).trim() === "") return null;
  const n = Number(String(value).replace(/,/g, ""));
  if (!Number.isFinite(n) || n < 0) fail(`${label} sahi rakam honi chahiye`);
  return Math.round(n * 100);
}

// Packs a product is sold in: [{ name, factor }], also accepted as JSON
// text from a multipart form
function parseUnits(value, baseUnit) {
  if (value === undefined) return undefined;
  let list = value;
  if (typeof list === "string") {
    try {
      list = list.trim() ? JSON.parse(list) : [];
    } catch {
      fail("Units ki list galat hai");
    }
  }
  if (!Array.isArray(list) || list.length > 10) fail("Units ki list galat hai (10 tak)");
  const seen = new Set([baseUnit]);
  return list.map((u) => {
    const name = String(u?.name || "").trim().toLowerCase();
    const factor = Number(u?.factor);
    if (!name || name.length > 20) fail("Har unit ka naam daalo (jaise carton)");
    if (seen.has(name)) fail(`Unit "${name}" do baar hai`);
    seen.add(name);
    if (!(factor > 0) || factor > 100000) fail(`${name}: kitne ${baseUnit} hote hain, wo daalo`);
    return { name, factor: Math.round(factor * 1000) / 1000 };
  });
}

// Selling, wholesale and purchase prices and units from a product form
function pricingFields(data, current = {}) {
  const out = {};
  const baseUnit = data.baseUnit === undefined || data.baseUnit === "" ? current.baseUnit || "pc" : String(data.baseUnit);
  if (!BASE_UNITS.includes(baseUnit)) fail(`Unit ${baseUnit} nahi chalegi (${BASE_UNITS.join(", ")})`);
  if (data.baseUnit !== undefined && data.baseUnit !== "") out.baseUnit = baseUnit;
  const units = parseUnits(data.units, baseUnit);
  if (units !== undefined) out.units = units;
  const wholesale = paiseFromForm(data.wholesalePrice, "Wholesale price");
  if (wholesale !== undefined) out.wholesalePricePaise = wholesale;
  const cost = paiseFromForm(data.costPrice, "Purchase price");
  // An unchanged purchase price leaves the average cost (kept by purchases) alone
  if (cost !== undefined && cost !== (current.lastCostPaise ?? null)) Object.assign(out, manualCostFields(cost));
  return { fields: out, baseUnit };
}

const checkStockQty = (stock, baseUnit) => {
  if (stock === undefined || stock === null || stock === "" || Number(stock) === 0) return;
  const problem = qtyProblem(Number(stock), { decimal: allowsDecimal({ baseUnit }) });
  if (problem) fail(`Stock: ${problem}`);
};

async function scheduleProductEmbedding(productId) {
  if (process.env.PRODUCT_VECTOR_SEARCH_ENABLED !== "true") return;
  try {
    await require("./productEmbeddingQueue.service").enqueueProduct(productId);
  } catch (error) {
    console.error(
      `Product ${productId} was saved, but vector embedding could not be queued:`,
      error.message,
    );
  }
}

async function invalidateCatalog(userId) {
  try {
    await sharedCache.deletePrefix(`whatsapp-catalog:${userId}:`);
  } catch (error) {
    console.error(
      "WhatsApp catalog cache invalidation failed; cached entries expire shortly:",
      error.message,
    );
  }
}

class ProductService {
  // Get all products with filters
  async getProducts(userId, filters = {}) {
    const { category, search, isActive, page = 1, limit = 20 } = filters;

    const query = { userId };

    if (category) query.category = category;
    if (isActive !== undefined) query.isActive = isActive === "true";

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: "i" } },
        { description: { $regex: search, $options: "i" } },
        { sku: { $regex: search, $options: "i" } },
      ];
    }

    const products = await Product.find(query)
      .sort({ createdAt: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const count = await Product.countDocuments(query);

    return {
      products,
      totalPages: Math.ceil(count / limit),
      currentPage: parseInt(page),
      total: count,
    };
  }

  // Get single product
  async getProduct(userId, productId) {
    const product = await Product.findOne({
      _id: productId,
      userId,
    });

    if (!product) {
      throw new Error("Product not found");
    }

    return product;
  }

  // Create new product (within the shop's plan limit)
  // actorId: who did it, when not the owner (e.g. recorded by the assistant)
  async createProduct(userId, productData, actorId) {
    await assertWithinLimit(userId, "products");
    const {
      name,
      description,
      price,
      comparePrice,
      images,
      category,
      sku,
      stock,
      isActive,
      tags,
      hsn,
      gstRatePct,
      serialized,
    } = productData;
    const { fields, baseUnit } = pricingFields(productData);
    const isSerialized = serialized === true || serialized === "true";
    const opening = isSerialized ? 0 : Number(stock) || 0;
    if (opening < 0) fail("Stock 0 se kam nahi ho sakta");
    checkStockQty(opening, baseUnit);

    const product = await Product.create({
      userId,
      name,
      description,
      price,
      comparePrice,
      images,
      category,
      sku,
      // Opening stock is added below as a stock movement. Serialized
      // products count their IMEIs in stock (added per store in EMI & billing)
      stock: 0,
      isActive,
      tags,
      hsn,
      gstRatePct: gstRatePct === undefined || gstRatePct === "" ? undefined : Number(gstRatePct),
      serialized: isSerialized,
      ...fields,
    });
    if (opening > 0) {
      await stockService.move(userId, {
        productId: product._id,
        baseQty: opening,
        type: "OPENING",
        sourceType: "Product",
        sourceId: product._id,
        unitCostPaise: product.avgCostPaise,
        note: "Opening stock",
        createdBy: actorId || userId,
      });
      product.stock = opening;
    }

    await invalidateCatalog(userId);
    await scheduleProductEmbedding(product._id);
    return product;
  }

  // Update product
  async updateProduct(userId, productId, updateData, actorId) {
    const product = await Product.findOne({
      _id: productId,
      userId,
    });

    if (!product) {
      throw new Error("Product not found");
    }

    const {
      name,
      description,
      price,
      comparePrice,
      images,
      category,
      sku,
      stock,
      isActive,
      tags,
      hsn,
      gstRatePct,
    } = updateData;
    const embeddingContentChanged = [
      "name",
      "description",
      "category",
      "sku",
      "tags",
      "isActive",
    ].some((field) => Object.prototype.hasOwnProperty.call(updateData, field));

    const { fields, baseUnit } = pricingFields(updateData, product);
    if (fields.baseUnit && fields.baseUnit !== (product.baseUnit || "pc") && (product.stock || 0) !== 0) {
      fail("Unit badalne se pehle stock 0 karo (purana stock purani unit me gina gaya hai)");
    }
    const newStock = stock === undefined || stock === "" || Number.isNaN(Number(stock)) || product.serialized ? undefined : Number(stock);
    if (newStock !== undefined) {
      if (newStock < 0) fail("Stock 0 se kam nahi ho sakta");
      checkStockQty(newStock, baseUnit);
    }
    Object.assign(product, fields);

    if (name) product.name = name;
    if (description) product.description = description;
    if (price) product.price = price;
    if (comparePrice !== undefined) product.comparePrice = comparePrice;
    if (images) product.images = images;
    if (category) product.category = category;
    if (sku) product.sku = sku;
    if (isActive !== undefined) product.isActive = isActive;
    if (tags) product.tags = tags;
    if (hsn !== undefined) product.hsn = hsn;
    if (gstRatePct !== undefined && gstRatePct !== "") product.gstRatePct = Number(gstRatePct);

    await product.save();
    // A serialized product's stock is its IMEIs in stock, not typed in.
    // Typed stock is a hand correction: recorded as an adjustment.
    if (newStock !== undefined) {
      const moved = await stockService.setLevel(userId, {
        productId: product._id,
        to: newStock,
        sourceType: "Product",
        sourceId: product._id,
        unitCostPaise: product.avgCostPaise,
        note: "Stock edited on the Products page",
        createdBy: actorId || userId,
      });
      product.stock = moved.after;
    }
    await invalidateCatalog(userId);
    if (embeddingContentChanged) await scheduleProductEmbedding(product._id);
    return product;
  }

  // Delete product
  async deleteProduct(userId, productId) {
    const product = await Product.findOneAndDelete({
      _id: productId,
      userId,
    });

    if (!product) {
      throw new Error("Product not found");
    }

    await invalidateCatalog(userId);
    return true;
  }
}

module.exports = new ProductService();
