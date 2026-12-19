// Phase 1: customer-wise pricing, units and the stock movement log.
//
// up:
//  - products: baseUnit "pc" and no packs; purchase cost copied from the old
//    rupee costPrice into lastCostPaise / avgCostPaise (integer paise)
//  - customers: price type "retail"
//  - one OPENING stock movement per product for the stock it already has
//    (minus anything already recorded by movements), so that from now on the
//    movements of a product always add up to its stock
// Nothing existing is changed or removed: price, costPrice, stock and every
// bill stay as they are.
//
// down: removes exactly what up added (the OPENING rows it wrote and the new
// fields). costPrice still holds the cost. Prices saved per customer and
// movements recorded after the migration are left alone: they are new data.

const NOTE = "Stock before movement tracking (migration 001)";
const round3 = (n) => Math.round(n * 1000) / 1000;

module.exports = {
  description: "Product units and costs in paise, customer price type, opening stock movements",

  async up(db, { log = () => {} } = {}) {
    const products = db.collection("products");
    const customers = db.collection("customers");
    const movements = db.collection("stockmovements");

    const unit = await products.updateMany({ baseUnit: { $exists: false } }, { $set: { baseUnit: "pc" } });
    const packs = await products.updateMany({ units: { $exists: false } }, { $set: { units: [] } });
    const paise = { $toLong: { $round: [{ $multiply: ["$costPrice", 100] }, 0] } };
    const cost = await products.updateMany(
      { lastCostPaise: { $exists: false }, costPrice: { $type: "number", $gte: 0 } },
      [{ $set: { lastCostPaise: paise, avgCostPaise: paise } }]
    );
    const priceType = await customers.updateMany({ priceType: { $exists: false } }, { $set: { priceType: "retail" } });
    log(`  products: ${unit.modifiedCount} unit, ${packs.modifiedCount} packs, ${cost.modifiedCount} cost; customers: ${priceType.modifiedCount} price type`);

    // Opening movements
    const recorded = new Map(
      (await movements.aggregate([{ $group: { _id: "$productId", sum: { $sum: "$baseQty" } } }]).toArray()).map((r) => [String(r._id), r.sum])
    );
    let opened = 0;
    let batch = [];
    const flush = async () => {
      if (batch.length) await movements.insertMany(batch, { ordered: false });
      opened += batch.length;
      batch = [];
    };
    const cursor = products.find({ stock: { $type: "number", $ne: 0 } }, { projection: { userId: 1, stock: 1, createdAt: 1, avgCostPaise: 1 } });
    for await (const p of cursor) {
      const opening = round3(p.stock - (recorded.get(String(p._id)) || 0));
      if (opening === 0) continue;
      batch.push({
        tenantId: p.userId,
        productId: p._id,
        type: "OPENING",
        baseQty: opening,
        balanceAfter: opening,
        unitCostPaise: Number.isInteger(Number(p.avgCostPaise)) && p.avgCostPaise !== null ? Number(p.avgCostPaise) : null,
        sourceType: "Migration",
        sourceId: null,
        note: NOTE,
        // Before anything recorded since: it is the stock the shop started with
        createdAt: p.createdAt || new Date(),
      });
      if (batch.length >= 1000) await flush();
    }
    await flush();
    log(`  opening movements: ${opened}`);
    return { products: unit.modifiedCount, costs: cost.modifiedCount, customers: priceType.modifiedCount, openingMovements: opened };
  },

  async down(db, { log = () => {} } = {}) {
    const removed = await db.collection("stockmovements").deleteMany({ sourceType: "Migration", note: NOTE });
    const products = await db.collection("products").updateMany({}, { $unset: { baseUnit: "", units: "", lastCostPaise: "", avgCostPaise: "", wholesalePricePaise: "" } });
    const customers = await db.collection("customers").updateMany({}, { $unset: { priceType: "" } });
    log(`  removed ${removed.deletedCount} opening movements; reset ${products.modifiedCount} products, ${customers.modifiedCount} customers`);
    return { openingMovements: removed.deletedCount, products: products.modifiedCount, customers: customers.modifiedCount };
  },
};
