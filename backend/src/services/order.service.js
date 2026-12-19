const Order = require("../models/Order.model");
const Customer = require("../models/Customer.model");
const User = require("../models/User.model");
const orderHelper = require("../utils/order.helper");

class OrderService {
  // Get all orders with filters
  async getOrders(userId, filters = {}) {
    const {
      status,
      paymentStatus,
      customerId,
      search,
      withoutInvoice,
      page = 1,
      limit = 20,
    } = filters;

    const query = { userId };
    // Bills with no GST invoice behind them (WhatsApp counter bills, orders):
    // the Sale bills list shows these next to its invoices
    if (withoutInvoice === "true" || withoutInvoice === true) query.invoiceId = null;

    if (status) query.status = status;
    if (paymentStatus) query.paymentStatus = paymentStatus;
    if (customerId) query.customerId = customerId;

    // Handle search - search by order number or customer name/phone
    if (search) {
      const customers = await Customer.find({
        userId,
        $or: [
          { name: { $regex: search, $options: "i" } },
          { phone: { $regex: search, $options: "i" } },
        ],
      }).select("_id");

      const customerIds = customers.map((c) => c._id);

      query.$or = [
        { orderNumber: { $regex: search, $options: "i" } },
        { customerId: { $in: customerIds } },
      ];
    }

    const orders = await Order.find(query)
      .populate("customerId", "name phone platform")
      .sort({ createdAt: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const count = await Order.countDocuments(query);

    return {
      orders,
      totalPages: Math.ceil(count / limit),
      currentPage: parseInt(page),
      total: count,
    };
  }

  // Get single order
  async getOrder(userId, orderId) {
    const order = await Order.findOne({
      _id: orderId,
      userId,
    }).populate("customerId", "name phone email platform");

    if (!order) {
      throw new Error("Order not found");
    }

    return order;
  }

  // Create new order. Line totals, subtotal and total are computed here
  // rather than trusted from the client.
  async createOrder(userId, orderData) {
    const { customerId, items, shipping = 0, discount = 0, paymentMethod, shippingAddress, notes } = orderData;
    const taxType = ["gst", "cgst_sgst", "custom", "none"].includes(orderData.taxType) ? orderData.taxType : "gst";

    const customer = await Customer.findOne({ _id: customerId, userId });
    if (!customer) {
      throw new Error("Customer not found");
    }
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error("Add at least one item");
    }
    // An EMI order needs its EMI contract and GST invoice: it is made through
    // EMI & billing's checkout, never as a plain order
    if (paymentMethod === "emi") {
      throw new Error("Orders on EMI are made with EMI & billing turned on; pick EMI in New order");
    }

    const lines = items.map((item) => {
      const quantity = Number(item.quantity);
      const price = Number(item.price);
      if (!item.name || !(quantity > 0) || !(price >= 0)) {
        throw new Error("Each item needs a name, a price and a quantity above 0");
      }
      const total = Math.round(price * quantity * 100) / 100;
      // unit and the profit snapshot (paise) come from server-side callers
      // (the WhatsApp counter bill); a plain order has neither
      const snapshot = {
        ...(typeof item.unit === "string" && item.unit && { unit: item.unit }),
        ...(Number.isInteger(item.netPaise) && { netPaise: item.netPaise }),
        ...(Number.isInteger(item.costPaise) && { costPaise: item.costPaise }),
      };
      return { productId: item.productId || undefined, name: item.name, quantity, price, total, ...snapshot };
    });

    const round = (n) => Math.round(n * 100) / 100;
    const subtotal = round(lines.reduce((sum, line) => sum + line.total, 0));
    const discountAmount = Math.min(subtotal, Math.max(0, Number(discount) || 0));
    // Tax is a percentage of the subtotal after discount. A plain tax
    // amount (older clients) is still accepted when no rate is given.
    const taxRate = taxType === "none" ? 0 : Math.max(0, Number(orderData.taxRate) || 0);
    const taxAmount =
      taxType === "none"
        ? 0
        : orderData.taxRate !== undefined
          ? round(((subtotal - discountAmount) * taxRate) / 100)
          : Math.max(0, round(Number(orderData.tax) || 0));
    const shippingAmount = Math.max(0, Number(shipping) || 0);
    const total = round(subtotal - discountAmount + taxAmount + shippingAmount);

    const order = await Order.create({
      // A caller that already recorded stock movements against this order
      ...(orderData._id && { _id: orderData._id }),
      userId,
      customerId,
      orderNumber: orderHelper.generateOrderNumber(),
      platform: ["whatsapp", "instagram", "facebook"].includes(orderData.platform) ? orderData.platform : customer.platform,
      items: lines,
      subtotal,
      tax: taxAmount,
      taxType,
      taxRate,
      discount: discountAmount,
      shipping: shippingAmount,
      total,
      paymentMethod,
      shippingAddress,
      notes,
    });

    // Update customer stats
    await Customer.findByIdAndUpdate(customerId, {
      $inc: { totalOrders: 1, totalSpent: total },
    });

    // Update user stats
    await User.findByIdAndUpdate(userId, {
      $inc: { "stats.totalOrders": 1, "stats.totalRevenue": total },
    });

    return order.populate("customerId", "name phone email platform");
  }

  // Update order status
  async updateOrderStatus(userId, orderId, statusData) {
    const order = await Order.findOne({
      _id: orderId,
      userId,
    });

    if (!order) {
      throw new Error("Order not found");
    }

    const { status, paymentStatus } = statusData;

    // A billed order (counter sale or EMI) is cancelled or refunded from its
    // invoice, so stock, the EMI and the accounts are put back too
    if (order.invoiceId && ((status === "cancelled" && order.status !== "cancelled") || (paymentStatus && paymentStatus !== order.paymentStatus))) {
      throw new Error("This order has a GST invoice: cancel it from EMI & billing → Invoices");
    }

    const cancelling = status === "cancelled" && order.status !== "cancelled";
    if (status) order.status = status;
    if (paymentStatus) order.paymentStatus = paymentStatus;

    await order.save();
    // A cancelled counter bill puts back the stock it took
    if (cancelling) await this.restoreStock(userId, order._id);
    return order.populate("customerId", "name phone email platform");
  }

  // Delete order
  async deleteOrder(userId, orderId) {
    const billed = await Order.exists({ _id: orderId, userId, invoiceId: { $ne: null } });
    if (billed) {
      throw new Error("This order has a GST invoice and can't be deleted; cancel it from EMI & billing → Invoices");
    }
    const order = await Order.findOneAndDelete({
      _id: orderId,
      userId,
    });

    if (!order) {
      throw new Error("Order not found");
    }

    if (order.status !== "cancelled") await this.restoreStock(userId, order._id);
    return true;
  }

  // Put back the stock a counter bill took (its SALE movements), once
  async restoreStock(userId, orderId) {
    const stock = require("../inventory/stock.service");
    const { StockMovement } = require("../inventory/stockMovement.model");
    const source = { tenantId: userId, sourceType: "Order", sourceId: orderId };
    if (await StockMovement.exists({ ...source, type: "SALE_CANCEL" })) return;
    const sold = await StockMovement.find({ ...source, type: "SALE" }).lean();
    for (const m of sold) {
      await stock.move(userId, {
        productId: m.productId,
        baseQty: -m.baseQty,
        type: "SALE_CANCEL",
        sourceType: "Order",
        sourceId: orderId,
        qty: m.qty,
        unit: m.unit,
        unitCostPaise: m.unitCostPaise,
        note: "Bill cancelled",
        createdBy: userId,
      }).catch((error) => console.error(`Stock not put back for order ${orderId}:`, error.message)); // e.g. the item was deleted
    }
  }

  // Get order statistics
  async getOrderStats(userId, filters = {}) {
    const { startDate, endDate } = filters;

    const query = { userId };

    if (startDate && endDate) {
      query.createdAt = {
        $gte: new Date(startDate),
        $lte: new Date(endDate),
      };
    }

    const stats = await Order.aggregate([
      { $match: query },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalRevenue: { $sum: "$total" },
          pending: {
            $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
          },
          confirmed: {
            $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, 1, 0] },
          },
          processing: {
            $sum: { $cond: [{ $eq: ["$status", "processing"] }, 1, 0] },
          },
          shipped: {
            $sum: { $cond: [{ $eq: ["$status", "shipped"] }, 1, 0] },
          },
          delivered: {
            $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] },
          },
          cancelled: {
            $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] },
          },
          paidOrders: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] },
          },
          pendingPayments: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "pending"] }, 1, 0] },
          },
        },
      },
    ]);

    return (
      stats[0] || {
        totalOrders: 0,
        totalRevenue: 0,
        pending: 0,
        confirmed: 0,
        processing: 0,
        shipped: 0,
        delivered: 0,
        cancelled: 0,
        paidOrders: 0,
        pendingPayments: 0,
      }
    );
  }
}

module.exports = new OrderService();
