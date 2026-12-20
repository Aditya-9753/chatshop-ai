const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const XLSX = require("xlsx");
const { buildReportWorkbook } = require("../src/services/reportExcel.service");

const sampleStart = new Date("2026-12-01T00:00:00+05:30");
const sampleEnd = new Date("2026-12-08T00:00:00+05:30");

const sampleReport = {
  range: { start: sampleStart, end: sampleEnd, timeZone: "Asia/Kolkata" },
  kpis: {
    revenue: { current: 48500, previous: 35000 },
    orders: { current: 6, previous: 4 },
    averageOrderValue: { current: 9700, previous: 8750 },
    newCustomers: { current: 3, previous: 2 },
    messagesReceived: { current: 42, previous: 30 },
    messagesSent: { current: 39, previous: 28 },
  },
  series: [
    { date: "2026-12-01", revenue: 12000, orders: 2, newCustomers: 1, messagesIn: 10, messagesOut: 9 },
    { date: "2026-12-02", revenue: 0, orders: 0, newCustomers: 0, messagesIn: 4, messagesOut: 4 },
    { date: "2026-12-03", revenue: 18500, orders: 2, newCustomers: 1, messagesIn: 12, messagesOut: 11 },
    { date: "2026-12-04", revenue: 8000, orders: 1, newCustomers: 0, messagesIn: 6, messagesOut: 6 },
    { date: "2026-12-05", revenue: 10000, orders: 1, newCustomers: 1, messagesIn: 10, messagesOut: 9 },
  ],
  channels: [
    { platform: "whatsapp", revenue: 30000, orders: 4, messages: 65, customers: 25 },
    { platform: "instagram", revenue: 18500, orders: 2, messages: 16, customers: 10 },
    { platform: "facebook", revenue: 0, orders: 0, messages: 0, customers: 2 },
  ],
  topProducts: [{ name: "Atta & Dal Combo", quantity: 10, revenue: 15000 }],
  topCustomers: [{ name: "Ramesh Kumar", revenue: 18500 }],
};

const sampleBusiness = {
  sales: { total: 56500, bills: 5, received: 48500, onUdhaar: 8000, udhaarBills: 1 },
  profit: {
    salesWithoutGst: 50000,
    costedSales: 48000,
    cost: 36000,
    grossProfit: 12000,
    marginPct: 25,
    coveragePct: 96,
  },
  expenses: {
    total: 4500,
    byCategory: [
      { category: "RENT", label: "Rent", total: 3000, count: 1 },
      { category: "ELECTRICITY", label: "Electricity", total: 1500, count: 1 },
    ],
  },
  netProfit: 7500,
  udhaar: { total: 12500, customers: 2 },
  payable: { total: 8000, count: 1 },
  stock: { value: 92400, items: 4, withoutCost: 1, lowStock: 1 },
};

const sampleDetails = {
  tz: "Asia/Kolkata",
  shop: {
    name: "Sharma Kirana & General Store",
    address: "12 Main Bazaar, Jaipur",
    phone: "+91 98765 43210",
    email: "sharma@example.com",
    gstNumber: "08ABCDE1234F1Z5",
  },
  orders: [
    {
      date: new Date("2026-12-03T10:30:00Z"),
      orderNumber: "ORD-1001",
      customerName: "Ramesh & Sons <VIP>",
      customerPhone: "9876500001",
      platform: "whatsapp",
      itemsSummary: "Aashirvaad Atta (10kg) × 2, Tata Salt × 5, Fortune Oil × 3",
      totalQty: 10,
      subtotal: 17500,
      discount: 500,
      tax: 1500,
      total: 18500,
      paid: 18500,
      due: 0,
      paymentStatus: "paid",
      paymentMethod: "upi",
      status: "delivered",
    },
    {
      date: new Date("2026-12-04T12:00:00Z"),
      orderNumber: "ORD-1002",
      customerName: "Suresh Verma",
      customerPhone: "9876500002",
      platform: "store",
      itemsSummary: "Surf Excel 1kg × 10",
      totalQty: 10,
      subtotal: 8000,
      discount: 0,
      tax: 0,
      total: 8000,
      paid: 0,
      due: 8000,
      paymentStatus: "pending",
      paymentMethod: "cod",
      status: "confirmed",
    },
    {
      date: new Date("2026-12-05T09:00:00Z"),
      orderNumber: "ORD-1003",
      customerName: "Walk-in",
      customerPhone: "",
      platform: "store",
      itemsSummary: "Test Cancelled Item × 1",
      totalQty: 1,
      subtotal: 500,
      discount: 0,
      tax: 0,
      total: 500,
      paid: 0,
      due: 0,
      paymentStatus: "refunded",
      paymentMethod: "cash",
      status: "cancelled",
    },
  ],
  saleItems: [
    {
      date: new Date("2026-12-03T10:30:00Z"),
      orderNumber: "ORD-1001",
      customerName: "Ramesh & Sons <VIP>",
      name: "Aashirvaad Atta (10kg)",
      unit: "pack",
      quantity: 2,
      unitPrice: 450,
      lineSales: 900,
      netSales: 857.14,
      cost: 700,
      profit: 157.14,
      marginPct: 0.1833,
      paymentStatus: "paid",
    },
    {
      date: new Date("2026-12-04T12:00:00Z"),
      orderNumber: "ORD-1002",
      customerName: "Suresh Verma",
      name: "Loss Item (Clearance)",
      unit: "pc",
      quantity: 1,
      unitPrice: 100,
      lineSales: 100,
      netSales: 100,
      cost: 150,
      profit: -50,
      marginPct: -0.5,
      paymentStatus: "pending",
    },
  ],
  products: [
    { sku: "SKU-001", name: "Aashirvaad Atta 10kg", category: "Grocery", hsn: "1101", baseUnit: "pack", price: 450, mrp: 499, wholesalePrice: 420, costPrice: 350, gstRatePct: 5, stock: 40, stockCostValue: 14000, stockSaleValue: 18000, unitMargin: 100, isActive: true },
    { sku: "SKU-002", name: "Tata Salt 1kg", category: "Grocery", hsn: "2501", baseUnit: "pc", price: 28, mrp: 30, wholesalePrice: null, costPrice: 22, gstRatePct: 0, stock: 3, stockCostValue: 66, stockSaleValue: 84, unitMargin: 6, isActive: true },
    { sku: "SKU-003", name: "Fortune Oil 1L (फॉर्च्यून तेल)", category: "Oil", hsn: "1512", baseUnit: "l", price: 155, mrp: 170, wholesalePrice: 145, costPrice: null, gstRatePct: 5, stock: 0, stockCostValue: 0, stockSaleValue: 0, unitMargin: null, isActive: true },
    { sku: "SKU-004", name: "Old Discontinued Soap", category: "Bath", hsn: "3401", baseUnit: "pc", price: 40, mrp: 45, wholesalePrice: null, costPrice: 25, gstRatePct: 18, stock: 5, stockCostValue: 125, stockSaleValue: 200, unitMargin: 15, isActive: false },
  ],
  productSales: [
    { name: "Aashirvaad Atta 10kg", category: "Grocery", quantity: 20, sales: 9000, netSales: 8571, cost: 7000, profit: 1571, marginPct: 0.183 },
    { name: "Loss Item (Clearance)", category: "Misc", quantity: 1, sales: 100, netSales: 100, cost: 150, profit: -50, marginPct: -0.5 },
  ],
  customers: [
    { name: "Ramesh & Sons <VIP>", phone: "9876500001", email: "ramesh@example.com", platform: "whatsapp", priceType: "wholesale", gstin: "08AAACR1234A1Z2", totalOrders: 12, totalSpent: 95000, periodSales: 18500, udhaarDue: 4500, joinedAt: new Date("2026-01-15"), isBlocked: false },
    { name: "Suresh Verma", phone: "9876500002", email: "", platform: "instagram", priceType: "retail", gstin: "", totalOrders: 3, totalSpent: 15000, periodSales: 8000, udhaarDue: 8000, joinedAt: new Date("2026-06-10"), isBlocked: false },
  ],
  udhaar: {
    total: 12500,
    count: 2,
    rows: [
      { name: "Suresh Verma", phone: "9876500002", bills: 1, oldest: new Date("2026-10-01"), due: 8000 },
      { name: "Ramesh & Sons <VIP>", phone: "9876500001", bills: 2, oldest: new Date("2026-11-25"), due: 4500 },
    ],
  },
  suppliers: [
    { name: "Jaipur Distributors Pvt. Ltd.", phone: "9988776655", gstin: "08AABCJ1234M1Z9", billCount: 8, totalPurchased: 120000, payable: 8000, lastPurchaseAt: new Date("2026-12-02"), active: true },
  ],
  purchases: [
    { date: "2026-12-02", purchaseNo: "PB-000008", supplierName: "Jaipur Distributors Pvt. Ltd.", itemCount: 5, taxable: 10000, tax: 500, total: 10500, paid: 2500, status: "CONFIRMED" },
  ],
  expenses: [
    { date: "2026-12-01", category: "RENT", categoryLabel: "Rent", method: "BANK", note: "December shop rent", source: "DASHBOARD", amount: 3000 },
    { date: "2026-12-04", category: "ELECTRICITY", categoryLabel: "Electricity", method: "UPI", note: "Bijli bill", source: "WHATSAPP", amount: 1500 },
  ],
};

test("buildReportWorkbook generates a valid, complete, print-ready 11-sheet XLSX", async () => {
  const buffer = await buildReportWorkbook({
    report: sampleReport,
    business: sampleBusiness,
    start: sampleStart,
    end: sampleEnd,
    details: sampleDetails,
  });

  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 5000, `Expected rich workbook > 5KB, got ${buffer.length}`);
  assert.equal(buffer.readUInt32LE(0), 0x04034b50, "Valid ZIP magic header");

  // Save briefly for optional inspection / Python XML validation
  const outPath = path.join(os.tmpdir(), "converzi-test-report.xlsx");
  fs.writeFileSync(outPath, buffer);

  // Verify SheetJS can parse the generated workbook completely
  const parsed = XLSX.read(buffer, { type: "buffer", cellFormula: true });
  const expectedSheets = [
    "Executive Summary",
    "Profit & Loss",
    "Daily Report",
    "Sales Bills",
    "Sales Items",
    "All Products",
    "Product Sales & Profit",
    "Customers",
    "Udhaar",
    "Suppliers & Purchases",
    "Expenses",
  ];
  assert.deepEqual(parsed.SheetNames, expectedSheets);

  // Verify products list contains all 4 products including Hindi text
  const prodSheet = XLSX.utils.sheet_to_json(parsed.Sheets["All Products"], { header: 1 });
  const prodNames = prodSheet.map((row) => row[2]);
  assert.ok(prodNames.includes("Aashirvaad Atta 10kg"));
  assert.ok(prodNames.includes("Fortune Oil 1L (फॉर्च्यून तेल)"));
  assert.ok(prodNames.includes("Old Discontinued Soap"));

  // Verify special XML chars survived cleanly in Sales Bills
  const billsSheet = XLSX.utils.sheet_to_json(parsed.Sheets["Sales Bills"], { header: 1 });
  assert.ok(billsSheet.some((row) => row[3] === "Ramesh & Sons <VIP>"));

  // Verify real Excel formulas exist
  const billsSheetRaw = parsed.Sheets["Sales Bills"];
  const hasSumIf = Object.values(billsSheetRaw).some((c) => c && typeof c === "object" && String(c.f || "").startsWith("SUMIF("));
  assert.ok(hasSumIf, "Sales Bills total row should use SUMIF excluding cancelled bills");

  // Verify print areas & repeating titles exist in workbook metadata
  assert.ok(parsed.Workbook?.Names?.some((n) => n.Name === "_xlnm.Print_Area"));
  assert.ok(parsed.Workbook?.Names?.some((n) => n.Name === "_xlnm.Print_Titles"));

  console.log(`Generated ${outPath} (${buffer.length} bytes), ${parsed.SheetNames.length} sheets verified.`);
});

test("buildReportWorkbook handles empty/minimal data gracefully without errors", async () => {
  const buffer = await buildReportWorkbook({
    report: { kpis: {}, series: [], channels: [] },
    business: { sales: {}, profit: {}, expenses: { total: 0, byCategory: [] }, udhaar: {}, payable: {}, stock: {} },
    start: sampleStart,
    end: sampleEnd,
  });
  const parsed = XLSX.read(buffer, { type: "buffer" });
  assert.equal(parsed.SheetNames.length, 11);
});
