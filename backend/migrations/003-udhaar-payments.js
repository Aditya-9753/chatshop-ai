// Phase 3: udhaar payments and "which one?" pickers on WhatsApp.
//
// up: creates the indexes the new collections rely on, above all the unique
// (shop, idempotency key) index on customer payments that stops one payment
// being recorded twice (a double tap, a re-delivered webhook, a retried
// dashboard request). Orders get no new index; their new amountPaidPaise
// field is optional and older orders need no change. No existing data changes.
//
// down: drops those indexes. Recorded payments are shop data and are kept.

const INDEXES = {
  customerpayments: [
    { key: { userId: 1, idempotencyKey: 1 }, name: "userId_1_idempotencyKey_1", unique: true },
    { key: { userId: 1, customerId: 1, createdAt: -1 }, name: "userId_1_customerId_1_createdAt_-1" },
  ],
  // Old pickers remove themselves a day after they lapse
  assistantchoices: [{ key: { expiresAt: 1 }, name: "expiresAt_1", expireAfterSeconds: 24 * 3600 }],
};

module.exports = {
  description: "Udhaar payments (one per idempotency key) and WhatsApp pickers",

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
