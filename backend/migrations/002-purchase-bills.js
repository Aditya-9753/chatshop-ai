// Phase 2: purchase bills and suppliers.
//
// up: creates the indexes the new collections rely on, above all the unique
// "one confirmed bill per supplier bill number" index that stops the same
// supplier bill being entered twice even when two confirms race. Mongoose
// would build most of these on start, but a unique index must exist before
// the first bill is confirmed, so it is made here. No existing data changes.
//
// down: drops those indexes. Purchase bills, suppliers and their stock
// movements are shop data and are kept.

const INDEXES = {
  suppliers: [
    { key: { tenantId: 1, nameKey: 1 }, name: "tenantId_1_nameKey_1" },
    { key: { tenantId: 1, gstin: 1 }, name: "tenantId_1_gstin_1", partialFilterExpression: { gstin: { $type: "string" } } },
  ],
  supplieritemmaps: [{ key: { tenantId: 1, supplierId: 1, nameKey: 1 }, name: "tenantId_1_supplierId_1_nameKey_1", unique: true }],
  purchasebills: [
    { key: { tenantId: 1, createdAt: -1 }, name: "tenantId_1_createdAt_-1" },
    { key: { tenantId: 1, supplierId: 1, billDate: -1 }, name: "tenantId_1_supplierId_1_billDate_-1" },
    { key: { tenantId: 1, "file.sha256": 1 }, name: "tenantId_1_file.sha256_1" },
    { key: { tenantId: 1, purchaseNo: 1 }, name: "tenantId_1_purchaseNo_1", unique: true, partialFilterExpression: { purchaseNo: { $type: "string" } } },
    {
      key: { tenantId: 1, supplierId: 1, billNoKey: 1 },
      name: "one_confirmed_bill_per_supplier_billno",
      unique: true,
      partialFilterExpression: { status: "CONFIRMED", billNoKey: { $type: "string" } },
    },
  ],
};

module.exports = {
  description: "Purchase bills and suppliers: indexes (incl. one confirmed bill per supplier bill number)",

  async up(db, { log = () => {} } = {}) {
    for (const [collection, indexes] of Object.entries(INDEXES)) {
      const existing = await db.listCollections({ name: collection }).toArray();
      if (!existing.length) await db.createCollection(collection);
      await db.collection(collection).createIndexes(indexes);
      log(`${collection}: ${indexes.length} indexes`);
    }
  },

  async down(db, { log = () => {} } = {}) {
    for (const [collection, indexes] of Object.entries(INDEXES)) {
      const existing = await db.listCollections({ name: collection }).toArray();
      if (!existing.length) continue;
      const present = new Set((await db.collection(collection).indexes()).map((i) => i.name));
      for (const index of indexes) if (present.has(index.name)) await db.collection(collection).dropIndex(index.name);
      log(`${collection}: indexes dropped (data kept)`);
    }
  },
};
