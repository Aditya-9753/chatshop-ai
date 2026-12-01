/**
 * Shared test database helper used by every Jest test file.
 * Each test file calls setupDB() / teardownDB() in beforeAll/afterAll.
 */
const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");

function getBaseUri() {
  const configPath = path.join(__dirname, ".mongo-config.json");
  if (fs.existsSync(configPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      if (data.mongoUri) return data.mongoUri;
    } catch {}
  }
  return process.env.MONGO_URI_FOR_TESTS || process.env.MONGODB_URI || "mongodb://127.0.0.1:27018/";
}

/**
 * Connect to the in-memory MongoDB started by globalSetup.
 * Pass a unique dbName so parallel-ish test files don't share state.
 */
async function setupDB(dbName = "jest_default") {
  const baseUri = getBaseUri();
  const uri = baseUri.replace(/\/$/, "") + "/" + dbName;

  process.env.MONGODB_URI = uri;
  process.env.MONGO_URI_FOR_TESTS = uri;
  process.env.JWT_SECRET = "jest-test-secret-key-for-testing-only";
  process.env.NODE_ENV = "test";
  process.env.EMAIL_USER = "";
  process.env.FRONTEND_URL = "http://localhost:5174";
  process.env.VERIFICATION_SECRET = "jest-verification-secret";
  process.env.RUN_BACKGROUND_WORKERS = "false";

  // Disconnect any lingering connection
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }

  await mongoose.connect(uri);

  // Drop the database so each test starts clean
  await mongoose.connection.dropDatabase();

  // Sync all model indexes
  await Promise.all(
    Object.values(mongoose.models).map((m) => m.syncIndexes().catch(() => null))
  );
}

/**
 * Drop the test database and disconnect Mongoose.
 */
async function teardownDB() {
  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  } catch {}
}

/**
 * Clear all collections without dropping the database.
 * Useful in beforeEach to reset state between tests.
 */
async function clearDB() {
  try {
    const collections = mongoose.connection.collections;
    for (const key of Object.keys(collections)) {
      await collections[key].deleteMany({});
    }
  } catch {}
}

module.exports = { setupDB, teardownDB, clearDB };
