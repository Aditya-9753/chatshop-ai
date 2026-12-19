#!/usr/bin/env node
/*
 * How well does bill reading work on real supplier bills?
 *
 *   node scripts/eval-purchase-bills.js <folder> [--yes] [--provider claude|gemini] [--model id]
 *
 * <folder> holds bill files (.jpg .jpeg .png .webp .pdf) and, next to each,
 * the correct answer typed by a person: same name + ".json", e.g.
 *   gupta-45.jpg  gupta-45.json
 * The answer file uses the extractor's shape, with only what the person can
 * read for sure (anything unreadable on the paper: null):
 *   { "category": "handwritten" | "blurry" | "hindi" | "printed" | ...,
 *     "supplier": { "name": "Gupta Traders" }, "billNo": "45", "billDate": "2026-12-01",
 *     "total": 3675.5,
 *     "items": [ { "name": "Sugar", "qty": 50, "unit": "kg", "rate": 42, "amount": 2100 }, ... ] }
 *
 * Every file is one paid AI call, so nothing runs without --yes.
 *
 * Scores, per file and per category:
 *  - field accuracy: supplier, bill no., date, total, item count
 *  - item accuracy: qty / rate / amount on items matched in order
 *  - invented: a value the model gave where the answer says the paper is
 *    unreadable (null). This must stay at 0: Converzi relies on "null when
 *    unsure".
 *  - flagged: wrong values the model did mark as unclear (the owner is told
 *    to check them), vs silent errors (wrong and not flagged; the worst kind)
 * Writes the model's raw output next to the report for checking by hand.
 */
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { extract } = require("../src/purchases/extract");
const files = require("../src/purchases/files");

const args = process.argv.slice(2);
const folder = args.find((a) => !a.startsWith("--"));
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

if (!folder || !fs.existsSync(folder)) {
  console.error("Usage: node scripts/eval-purchase-bills.js <folder with bills + answer .json files> --yes");
  process.exit(1);
}
if (option("provider")) process.env.PURCHASE_EXTRACT_PROVIDER = option("provider");
if (option("model")) process.env.PURCHASE_EXTRACT_MODEL = option("model");

const BILL = /\.(jpe?g|png|webp|pdf)$/i;
const bills = fs.readdirSync(folder).filter((f) => BILL.test(f) && fs.existsSync(path.join(folder, f.replace(BILL, ".json"))));
if (!bills.length) {
  console.error("No bills with a matching .json answer file found.");
  process.exit(1);
}
if (!flag("yes")) {
  console.log(`${bills.length} bills would be read: ${bills.length} paid AI calls (${process.env.PURCHASE_EXTRACT_PROVIDER || "default provider"}, ${process.env.PURCHASE_EXTRACT_MODEL || "default model"}).`);
  console.log("Run again with --yes to go ahead.");
  process.exit(0);
}

const near = (a, b, tol = 0.01) => a != null && b != null && Math.abs(Number(a) - Number(b)) <= tol;
const sameText = (a, b) => String(a || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") === String(b || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function compare(field, got, want, unclear, out, eq = near) {
  if (want === undefined) return; // not in the answer file: not scored
  if (want === null) {
    if (got !== null && got !== undefined) out.invented.push(field);
    return;
  }
  out.total += 1;
  if (eq(got, want)) out.right += 1;
  else if (unclear) out.flagged.push(field);
  else out.silent.push(`${field}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

(async () => {
  const outDir = path.join(folder, `_eval-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  fs.mkdirSync(outDir);
  const rows = [];
  for (const name of bills) {
    const answer = JSON.parse(fs.readFileSync(path.join(folder, name.replace(BILL, ".json")), "utf8"));
    const buffer = fs.readFileSync(path.join(folder, name));
    const row = { name, category: answer.category || "uncategorised", total: 0, right: 0, invented: [], flagged: [], silent: [], error: null };
    try {
      const mimeType = files.check(buffer);
      const result = await extract(buffer, mimeType);
      fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(result.raw, null, 2));
      const d = result.data;
      const top = new Set(d.unclear || []);
      row.ms = result.ms;
      compare("supplier", d.supplier?.name, answer.supplier?.name, top.has("supplier.name") || top.has("supplier"), row, sameText);
      compare("billNo", d.billNo, answer.billNo, top.has("billNo"), row, sameText);
      compare("billDate", d.billDate, answer.billDate, top.has("billDate"), row, (a, b) => a === b);
      compare("total", d.total, answer.total, top.has("total"), row);
      if (answer.items) {
        compare("itemCount", d.items.length, answer.items.length, false, row, (a, b) => a === b);
        answer.items.forEach((want, i) => {
          const got = d.items[i] || {};
          const unclear = new Set(got.unclear || []);
          for (const f of ["qty", "rate", "amount"]) compare(`item${i + 1}.${f}`, got[f] ?? null, want[f], unclear.has(f), row);
        });
      }
    } catch (error) {
      row.error = `${error.code || ""} ${error.message}`.trim();
    }
    rows.push(row);
    const pct = row.total ? Math.round((100 * row.right) / row.total) : 0;
    console.log(`${row.error ? "ERROR" : `${pct}%`.padStart(5)}  ${name}  [${row.category}]${row.invented.length ? `  INVENTED: ${row.invented.join(", ")}` : ""}${row.silent.length ? `  silent errors: ${row.silent.length}` : ""}${row.error ? `  ${row.error}` : ""}`);
  }

  const byCategory = {};
  for (const r of rows) {
    const c = (byCategory[r.category] ||= { bills: 0, total: 0, right: 0, invented: 0, flagged: 0, silent: 0, errors: 0 });
    c.bills += 1;
    c.total += r.total;
    c.right += r.right;
    c.invented += r.invented.length;
    c.flagged += r.flagged.length;
    c.silent += r.silent.length;
    c.errors += r.error ? 1 : 0;
  }
  console.log("\nBy category (accuracy · invented · flagged-wrong · silent-wrong · failed):");
  for (const [name, c] of Object.entries(byCategory)) {
    console.log(`  ${name.padEnd(14)} ${c.bills} bills  ${c.total ? Math.round((100 * c.right) / c.total) : 0}% · ${c.invented} · ${c.flagged} · ${c.silent} · ${c.errors}`);
  }
  fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify({ rows, byCategory }, null, 2));
  console.log(`\nRaw readings and report: ${outDir}`);
})();
