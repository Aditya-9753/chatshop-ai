// Phase 4.1: udhaar khata reminders.
//
// up: creates the unique (shop, customer, day) index that allows one
// reminder per customer per day, even when two sends race. Also adds the
// optional businessInfo.upiId field implicitly (no data change needed).
//
// down: drops the indexes. Sent-reminder records are kept.

const INDEXES = {
  paymentreminders: [
    { key: { userId: 1, customerId: 1, day: 1 }, name: "userId_1_customerId_1_day_1", unique: true },
    { key: { userId: 1, customerId: 1, createdAt: -1 }, name: "userId_1_customerId_1_createdAt_-1" },
  ],
};

module.exports = {
  description: "Udhaar reminders: one per customer per day",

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
