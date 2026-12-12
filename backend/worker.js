require("dotenv").config();

const mongoose = require("mongoose");
const connectDB = require("./src/db/connection");
const productEmbeddingQueue = require("./src/services/productEmbeddingQueue.service");

// Background worker for product vector indexing (when enabled). WhatsApp
// messages and the WhatsApp Business Assistant run in the API process.
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`Worker received ${signal}; stopping after active jobs finish`);
  await productEmbeddingQueue.stop();
  await mongoose.disconnect();
}

async function start() {
  await connectDB();
  if (process.env.PRODUCT_VECTOR_SEARCH_ENABLED === "true") {
    await productEmbeddingQueue.start();
  }
  process.once("SIGTERM", () => shutdown("SIGTERM").then(() => process.exit(0)));
  process.once("SIGINT", () => shutdown("SIGINT").then(() => process.exit(0)));
  console.info("Converzi background worker is running");
}

start().catch((error) => {
  console.error("Converzi worker startup failed:", error);
  process.exitCode = 1;
});
