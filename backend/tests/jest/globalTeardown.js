// Global Jest teardown – stops the in-memory MongoDB instance
// after ALL test suites have finished.
const fs = require("fs");
const path = require("path");

module.exports = async () => {
  if (globalThis.__MONGOD__) {
    await globalThis.__MONGOD__.stop();
  }
  const configPath = path.join(__dirname, ".mongo-config.json");
  if (fs.existsSync(configPath)) {
    try {
      fs.unlinkSync(configPath);
    } catch {}
  }
};
