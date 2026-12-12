// Global Jest setup – starts an in-memory MongoDB instance once
// before ALL test suites so individual test files don't have to.
const { MongoMemoryServer } = require("mongodb-memory-server");
const fs = require("fs");
const path = require("path");

module.exports = async () => {
  const localMongod = "C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe";
  const binaryOpts = fs.existsSync(localMongod)
    ? { binary: { systemBinary: localMongod } }
    : {};

  const mongod = await MongoMemoryServer.create(binaryOpts);
  const uri = mongod.getUri();

  // Stash on globalThis so globalTeardown can reach it
  globalThis.__MONGOD__ = mongod;

  // Persist URI to disk so Jest worker child processes can read it
  const configPath = path.join(__dirname, ".mongo-config.json");
  fs.writeFileSync(configPath, JSON.stringify({ mongoUri: uri }));

  process.env.MONGO_URI_FOR_TESTS = uri;
  process.env.MONGODB_URI = uri;
  process.env.JWT_SECRET = "jest-test-secret-key-for-testing-only";
  process.env.NODE_ENV = "test";
  process.env.EMAIL_USER = "";
  process.env.FRONTEND_URL = "http://localhost:5174";
  process.env.VERIFICATION_SECRET = "jest-verification-secret";
  process.env.RUN_BACKGROUND_WORKERS = "false";
};
