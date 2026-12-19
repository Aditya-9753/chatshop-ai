// Database migrations: versioned scripts in backend/migrations, each with
// up() and down(). Applied ones are recorded in the "migrations" collection.
//
//   npm run migrate              apply every pending migration, in order
//   npm run migrate:status       list applied / pending
//   npm run migrate:down         revert the last applied migration
//
// A non-local database needs --yes, so production is never migrated by accident.
const path = require("path");
const fs = require("fs");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const DIR = path.join(__dirname, "../migrations");

const load = () =>
  fs
    .readdirSync(DIR)
    .filter((f) => /^\d{3}-.+\.js$/.test(f))
    .sort()
    .map((file) => ({ id: file.replace(/\.js$/, ""), ...require(path.join(DIR, file)) }));

async function applied(db) {
  const rows = await db.collection("migrations").find().sort({ _id: 1 }).toArray();
  return new Map(rows.map((r) => [r._id, r]));
}

async function up(db, { log = console.log } = {}) {
  const done = await applied(db);
  const pending = load().filter((m) => !done.has(m.id));
  if (!pending.length) log("Nothing to migrate.");
  for (const m of pending) {
    log(`↑ ${m.id}: ${m.description || ""}`);
    const result = await m.up(db, { log });
    await db.collection("migrations").insertOne({ _id: m.id, appliedAt: new Date(), result: result || null });
    log(`  done ${result ? JSON.stringify(result) : ""}`);
  }
  return pending.map((m) => m.id);
}

async function down(db, { log = console.log } = {}) {
  const done = await applied(db);
  const last = [...done.keys()].sort().pop();
  if (!last) {
    log("Nothing to revert.");
    return null;
  }
  const m = load().find((x) => x.id === last);
  if (!m) throw new Error(`Migration file for ${last} is missing; can't revert it`);
  log(`↓ ${m.id}`);
  const result = await m.down(db, { log });
  await db.collection("migrations").deleteOne({ _id: m.id });
  log(`  reverted ${result ? JSON.stringify(result) : ""}`);
  return m.id;
}

async function status(db, { log = console.log } = {}) {
  const done = await applied(db);
  for (const m of load()) log(`${done.has(m.id) ? "✔ applied" : "· pending"}  ${m.id}${done.get(m.id) ? `  (${done.get(m.id).appliedAt.toISOString()})` : ""}`);
}

async function main() {
  const [command = "up"] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");
  const local = /mongodb(\+srv)?:\/\/(localhost|127\.0\.0\.1)/.test(uri);
  if (!local && !process.argv.includes("--yes")) {
    throw new Error("This is not a local database. Take a backup, then run again with --yes.");
  }
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  try {
    if (command === "up") await up(db);
    else if (command === "down") await down(db);
    else if (command === "status") await status(db);
    else throw new Error(`Unknown command ${command} (up | down | status)`);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("Migration failed:", error.message);
    process.exit(1);
  });
}

module.exports = { up, down, status, load };
