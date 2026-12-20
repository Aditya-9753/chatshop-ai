const { Workbook, colLetter, cellRef, toExcelDate } = require("./xlsxBuilder");

// ─── Executive Navy / Slate Palette (prints crisp in color & B/W) ─────────────
const C = {
  navy: "1E3A8A",
  navyDark: "172554",
  slate: "334155",
  slateMid: "475569",
  slateLight: "F1F5F9",
  zebra: "F8FAFC",
  white: "FFFFFF",
  border: "CBD5E1",
  borderLight: "E2E8F0",
  text: "0F172A",
  muted: "64748B",
  accentBlue: "2563EB",
  blueSoft: "EFF6FF",
  blueText: "1E40AF",
  greenSoft: "DCFCE7",
  greenText: "166534",
  greenBorder: "86EFAC",
  amberSoft: "FEF3C7",
  amberText: "92400E",
  redSoft: "FEE2E2",
  redText: "991B1B",
  purpleSoft: "F3E8FF",
  purpleText: "6B21A8",
  totalBg: "E2E8F0",
  kpiBg: "F8FAFC",
  sectionBg: "E0E7FF",
};

const FMT = {
  inr: '₹ #,##0.00;(₹ #,##0.00);"-"',
  inrCompact: '₹ #,##0;(₹ #,##0);"-"',
  int: '#,##0',
  qty: '#,##0.##',
  pct: '0.0%',
  date: 'dd-mmm-yyyy',
  dateTime: 'dd-mmm-yyyy hh:mm',
};

const BORDER_THIN = {
  top: { style: "thin", color: C.borderLight },
  bottom: { style: "thin", color: C.borderLight },
  left: { style: "thin", color: C.borderLight },
  right: { style: "thin", color: C.borderLight },
};

const BORDER_HEADER = {
  top: { style: "thin", color: C.navyDark },
  bottom: { style: "medium", color: C.navyDark },
  left: { style: "thin", color: C.slate },
  right: { style: "thin", color: C.slate },
};

const BORDER_TOTAL = {
  top: { style: "thin", color: C.slate },
  bottom: { style: "double", color: C.navyDark },
  left: { style: "thin", color: C.border },
  right: { style: "thin", color: C.border },
};

const BORDER_CARD = {
  top: { style: "medium", color: C.navy },
  bottom: { style: "thin", color: C.border },
  left: { style: "thin", color: C.border },
  right: { style: "thin", color: C.border },
};

// ─── Formatting Helpers ──────────────────────────────────────────────────────

const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : 0);

function fmtDisplayDate(d, tz = "Asia/Kolkata") {
  if (!d) return "";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: tz,
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(new Date(d));
  } catch {
    return new Date(d).toISOString().slice(0, 10);
  }
}

function fmtGeneratedAt(tz = "Asia/Kolkata") {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: tz,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 16).replace("T", " ");
  }
}

const cap = (s) => {
  const str = String(s || "").trim();
  return str ? str.charAt(0).toUpperCase() + str.slice(1).toLowerCase() : "";
};

const channelLabel = (p) => {
  const map = { whatsapp: "WhatsApp", instagram: "Instagram", facebook: "Facebook", store: "Store / Counter" };
  return map[String(p || "").toLowerCase()] || cap(p || "Store");
};

const methodLabel = (m) => {
  const map = { cod: "Cash / COD", cash: "Cash", upi: "UPI", bank: "Bank", razorpay: "Online (Razorpay)", emi: "EMI", other: "Other" };
  return map[String(m || "").toLowerCase()] || String(m || "").toUpperCase();
};

const daysBetween = (olderDate, refDate = new Date()) => {
  if (!olderDate) return null;
  const ms = new Date(refDate).getTime() - new Date(olderDate).getTime();
  return Math.max(0, Math.floor(ms / 86400000));
};

// Reusable styled cell factory
const st = {
  header: (align = "left") => ({
    font: { name: "Calibri", size: 9.5, bold: true, color: C.white },
    fill: C.navy,
    border: BORDER_HEADER,
    align,
    vAlign: "center",
    wrap: true,
  }),
  sectionBar: (align = "left") => ({
    font: { name: "Calibri", size: 10.5, bold: true, color: C.navyDark },
    fill: C.sectionBg,
    border: { top: { style: "thin", color: C.navy }, bottom: { style: "thin", color: C.navy }, left: { style: "thin", color: C.border }, right: { style: "thin", color: C.border } },
    align,
    vAlign: "center",
  }),
  data: (zebra, opts = {}) => ({
    font: {
      name: "Calibri",
      size: opts.size || 9.5,
      bold: Boolean(opts.bold),
      italic: Boolean(opts.italic),
      color: opts.color || C.text,
    },
    fill: opts.fill || (zebra ? C.zebra : C.white),
    border: BORDER_THIN,
    align: opts.align || "left",
    vAlign: "center",
    wrap: Boolean(opts.wrap),
    numFmt: opts.numFmt,
  }),
  total: (opts = {}) => ({
    font: {
      name: "Calibri",
      size: opts.size || 9.5,
      bold: true,
      color: opts.color || C.navyDark,
    },
    fill: opts.fill || C.totalBg,
    border: BORDER_TOTAL,
    align: opts.align || "left",
    vAlign: "center",
    numFmt: opts.numFmt,
  }),
  emptyNote: {
    font: { name: "Calibri", size: 9.5, italic: true, color: C.muted },
    fill: C.zebra,
    border: BORDER_THIN,
    align: "center",
    vAlign: "center",
  },
  badge: (tone, align = "center") => {
    const map = {
      green: [C.greenSoft, C.greenText],
      amber: [C.amberSoft, C.amberText],
      red: [C.redSoft, C.redText],
      blue: [C.blueSoft, C.blueText],
      purple: [C.purpleSoft, C.purpleText],
      gray: [C.slateLight, C.slateMid],
    };
    const [fill, color] = map[tone] || map.gray;
    return {
      font: { name: "Calibri", size: 9, bold: true, color },
      fill,
      border: BORDER_THIN,
      align,
      vAlign: "center",
    };
  },
};

// Writes the unified branded header banner at rows 1..3 (or 1..4 if shop details exist)
function drawBanner(sheet, colCount, { shop, title, subtitle, periodText, generatedText }) {
  const lastCol = Math.max(0, colCount - 1);
  const shopLine = shop.name || "Business Report";
  const detailParts = [
    shop.address,
    shop.phone ? `Ph: ${shop.phone}` : "",
    shop.gstNumber ? `GSTIN: ${shop.gstNumber}` : "",
    shop.email,
  ].filter(Boolean);

  // Row 1: Shop Name (Navy)
  sheet.setRowHeight(1, 28);
  sheet.merge(1, 0, 1, lastCol, shopLine.toUpperCase(), {
    font: { name: "Calibri", size: 15, bold: true, color: C.white },
    fill: C.navyDark,
    align: "left",
    vAlign: "center",
    indent: 1,
  });

  // Row 2: Shop contact / GST line
  const hasDetails = detailParts.length > 0;
  sheet.setRowHeight(2, hasDetails ? 17 : 10);
  sheet.merge(2, 0, 2, lastCol, hasDetails ? detailParts.join("   |   ") : "", {
    font: { name: "Calibri", size: 8.5, color: "CBD5E1" },
    fill: C.navy,
    align: "left",
    vAlign: "center",
    indent: 1,
  });

  // Row 3: Report Title + Period
  sheet.setRowHeight(3, 22);
  const splitCol = Math.max(0, Math.floor(lastCol * 0.6));
  if (lastCol >= 2) {
    sheet.merge(3, 0, 3, splitCol, title, {
      font: { name: "Calibri", size: 11.5, bold: true, color: C.navyDark },
      fill: C.slateLight,
      border: { bottom: { style: "medium", color: C.navy } },
      align: "left",
      vAlign: "center",
      indent: 1,
    });
    sheet.merge(3, splitCol + 1, 3, lastCol, `${subtitle ? `${subtitle}  ·  ` : ""}Period: ${periodText}`, {
      font: { name: "Calibri", size: 9, bold: true, color: C.slateMid },
      fill: C.slateLight,
      border: { bottom: { style: "medium", color: C.navy } },
      align: "right",
      vAlign: "center",
    });
  } else {
    sheet.merge(3, 0, 3, lastCol, `${title} — ${periodText}`, {
      font: { name: "Calibri", size: 11, bold: true, color: C.navyDark },
      fill: C.slateLight,
      border: { bottom: { style: "medium", color: C.navy } },
      align: "left",
      vAlign: "center",
      indent: 1,
    });
  }

  // Row 4: Meta spacer
  sheet.setRowHeight(4, 15);
  sheet.merge(4, 0, 4, lastCol, `Generated on ${generatedText}   ·   Currency: INR (₹)   ·   Converzi Business Report`, {
    font: { name: "Calibri", size: 8, italic: true, color: C.muted },
    fill: C.white,
    align: "right",
    vAlign: "center",
  });

  return 5; // next available row
}

// Writes a styled summary metric strip above a data table (e.g. Total SKUs | Low Stock | Value)
function drawSummaryStrip(sheet, startRow, items, totalCols) {
  sheet.setRowHeight(startRow, 18);
  sheet.setRowHeight(startRow + 1, 22);
  const perItem = Math.max(1, Math.floor(totalCols / items.length));
  let col = 0;
  items.forEach((item, idx) => {
    const endCol = idx === items.length - 1 ? totalCols - 1 : Math.min(totalCols - 1, col + perItem - 1);
    sheet.merge(startRow, col, startRow, endCol, item.label, {
      font: { name: "Calibri", size: 8, bold: true, color: C.muted },
      fill: C.kpiBg,
      border: { top: { style: "medium", color: item.accent || C.navy }, left: { style: "thin", color: C.border }, right: { style: "thin", color: C.border } },
      align: "center",
      vAlign: "center",
    });
    sheet.merge(startRow + 1, col, startRow + 1, endCol, item.value, {
      font: { name: "Calibri", size: 11, bold: true, color: item.valueColor || C.navyDark },
      fill: C.kpiBg,
      border: { bottom: { style: "thin", color: C.border }, left: { style: "thin", color: C.border }, right: { style: "thin", color: C.border } },
      align: "center",
      vAlign: "center",
      numFmt: item.numFmt,
    });
    col = endCol + 1;
  });
  sheet.setRowHeight(startRow + 2, 8);
  return startRow + 3;
}

// Standard table header writer
function drawTableHeader(sheet, row, columns) {
  sheet.setRowHeight(row, 28);
  columns.forEach((col, c) => {
    sheet.setCell(row, c, col.label, st.header(col.headerAlign || col.align || "left"));
  });
}

// Helper for print header/footer branding
function sheetPrintOpts({ shopName, sheetTitle, periodText, orientation = "landscape", fitToHeight = 0, tabColor, showGridLines = true, printTitlesRows = null }) {
  const safeShop = (shopName || "Converzi").replace(/&/g, "&&");
  const safeTitle = (sheetTitle || "Report").replace(/&/g, "&&");
  return {
    tabColor,
    orientation,
    fitToWidth: 1,
    fitToHeight,
    showGridLines,
    printTitlesRows,
    headerLeft: `&B${safeShop}`,
    headerCenter: `&B${safeTitle}`,
    headerRight: `${periodText}`,
    footerLeft: "Converzi Business Report",
    footerCenter: "Page &P of &N",
    footerRight: "Printed &D",
    margins: {
      left: 0.25,
      right: 0.25,
      top: 0.55,
      bottom: 0.5,
      header: 0.22,
      footer: 0.22,
    },
  };
}

// ─── Main Workbook Builder ───────────────────────────────────────────────────

async function buildReportWorkbook({ report = {}, business = {}, start, end, details = null }) {
  const tz = details?.tz || report?.range?.timeZone || "Asia/Kolkata";
  const periodStart = start ? new Date(start) : new Date(report?.range?.start || Date.now());
  const periodEndIncl = new Date((end ? new Date(end) : new Date(report?.range?.end || Date.now())).getTime() - 1);
  const periodText = `${fmtDisplayDate(periodStart, tz)} to ${fmtDisplayDate(periodEndIncl, tz)}`;
  const generatedText = fmtGeneratedAt(tz);

  const shop = details?.shop || { name: "Converzi Business Report", address: "", phone: "", email: "", gstNumber: "" };
  const orders = details?.orders || [];
  const saleItems = details?.saleItems || [];
  const products = details?.products || [];
  const productSales = details?.productSales || (report.topProducts || []).map((p) => ({
    name: p.name,
    category: "",
    quantity: p.quantity || 0,
    sales: num(p.revenue),
    netSales: num(p.revenue),
    cost: null,
    profit: null,
    marginPct: null,
  }));
  const customers = details?.customers || [];
  const udhaarRows = details?.udhaar?.rows || (business?.udhaar?.top || []).map((c) => ({
    name: c.name,
    phone: "",
    bills: "",
    oldest: c.oldest || null,
    due: num(c.due),
  }));
  const suppliers = details?.suppliers || (business?.payable?.top || []).map((s) => ({
    name: s.name,
    phone: "",
    gstin: "",
    address: "",
    billCount: "",
    totalPurchased: null,
    payable: num(s.due),
    lastPurchaseAt: null,
    active: true,
  }));
  const purchases = details?.purchases || [];
  const expenses = details?.expenses || [];

  const k = report.kpis || {};
  const b = business || {};
  const p = b.profit || {};
  const s = b.sales || {};

  const wb = new Workbook({
    title: `${shop.name} — Business Report (${periodText})`,
    subject: "Complete Sales, Profit & Loss, Inventory, Customers, Udhaar, Suppliers & Expenses Report",
    creator: "Converzi",
    company: shop.name,
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. EXECUTIVE SUMMARY (Single-page A4 Portrait Dashboard)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const colCount = 6;
    const sh = wb.addSheet(
      "Executive Summary",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Executive Summary",
        periodText,
        orientation: "portrait",
        fitToHeight: 1,
        tabColor: C.navy,
        showGridLines: false,
      })
    );
    sh.setWidths([26, 17, 17, 15, 14, 15]);
    let r = drawBanner(sh, colCount, {
      shop,
      title: "EXECUTIVE BUSINESS SUMMARY",
      subtitle: "",
      periodText,
      generatedText,
    });

    // KPI Cards Row 1 (3 cards across 6 cols)
    const drawKpiRow = (cards, rowNum) => {
      sh.setRowHeight(rowNum, 16);
      sh.setRowHeight(rowNum + 1, 28);
      sh.setRowHeight(rowNum + 2, 16);
      cards.forEach((card, idx) => {
        const c0 = idx * 2;
        const c1 = c0 + 1;
        sh.merge(rowNum, c0, rowNum, c1, card.label.toUpperCase(), {
          font: { name: "Calibri", size: 8, bold: true, color: C.muted },
          fill: card.bg || C.kpiBg,
          border: { top: { style: "medium", color: card.accent || C.navy }, left: { style: "thin", color: C.border }, right: { style: "thin", color: C.border } },
          align: "left",
          vAlign: "bottom",
          indent: 1,
        });
        sh.merge(rowNum + 1, c0, rowNum + 1, c1, card.value, {
          font: { name: "Calibri", size: 15, bold: true, color: card.color || C.navyDark },
          fill: card.bg || C.kpiBg,
          border: { left: { style: "thin", color: C.border }, right: { style: "thin", color: C.border } },
          align: "left",
          vAlign: "center",
          indent: 1,
          numFmt: card.numFmt,
        });
        sh.merge(rowNum + 2, c0, rowNum + 2, c1, card.note || "", {
          font: { name: "Calibri", size: 8, color: C.slateMid },
          fill: card.bg || C.kpiBg,
          border: { bottom: { style: "thin", color: C.border }, left: { style: "thin", color: C.border }, right: { style: "thin", color: C.border } },
          align: "left",
          vAlign: "top",
          indent: 1,
        });
      });
      sh.setRowHeight(rowNum + 3, 9);
      return rowNum + 4;
    };

    const totalSalesVal = s.total !== undefined ? num(s.total) : num(k.revenue?.current);
    const totalBillsVal = s.bills !== undefined ? Number(s.bills) : Number(k.orders?.current || 0);
    const receivedVal = s.received !== undefined ? num(s.received) : num(k.revenue?.current);
    const onUdhaarVal = num(s.onUdhaar || 0);
    const grossProfitVal = p.grossProfit !== null && p.grossProfit !== undefined ? num(p.grossProfit) : null;
    const netProfitVal = b.netProfit !== null && b.netProfit !== undefined ? num(b.netProfit) : null;
    const totalExpenses = num(b.expenses?.total || 0);
    const udhaarTotal = num(details?.udhaar?.total ?? b.udhaar?.total ?? 0);
    const supplierDueTotal = num(b.payable?.total ?? 0);
    const stockCostTotal = num(b.stock?.value ?? 0);
    const activeProducts = products.length ? products.filter((x) => x.isActive).length : (b.stock?.items || 0);

    r = drawKpiRow([
      {
        label: "Total Sales (Cash + Udhaar)",
        value: totalSalesVal,
        numFmt: FMT.inrCompact,
        accent: C.navy,
        bg: C.blueSoft,
        color: C.navyDark,
        note: `${totalBillsVal} active bill${totalBillsVal === 1 ? "" : "s"} · Avg ₹ ${Math.round(totalBillsVal ? totalSalesVal / totalBillsVal : 0).toLocaleString("en-IN")}`,
      },
      {
        label: "Received (Paid Sales)",
        value: receivedVal,
        numFmt: FMT.inrCompact,
        accent: "059669",
        bg: "F0FDF4",
        color: C.greenText,
        note: `Unpaid this period: ₹ ${Math.round(onUdhaarVal).toLocaleString("en-IN")}`,
      },
      {
        label: netProfitVal !== null && totalExpenses > 0 ? "Net Profit / (Loss)" : "Gross Profit / (Loss)",
        value: netProfitVal !== null && totalExpenses > 0 ? netProfitVal : (grossProfitVal !== null ? grossProfitVal : "—"),
        numFmt: (netProfitVal !== null && totalExpenses > 0) || grossProfitVal !== null ? FMT.inrCompact : undefined,
        accent: (netProfitVal ?? grossProfitVal ?? 0) < 0 ? "DC2626" : "0F766E",
        bg: (netProfitVal ?? grossProfitVal ?? 0) < 0 ? "FEF2F2" : "F0FDFA",
        color: (netProfitVal ?? grossProfitVal ?? 0) < 0 ? C.redText : "115E59",
        note: grossProfitVal !== null ? `Gross margin ${p.marginPct ?? 0}% · Expenses ₹ ${Math.round(totalExpenses).toLocaleString("en-IN")}` : "Add cost prices to calculate profit",
      },
    ], r);

    r = drawKpiRow([
      {
        label: "Customers Owe You (Udhaar)",
        value: udhaarTotal,
        numFmt: FMT.inrCompact,
        accent: "D97706",
        bg: "FFFBEB",
        color: C.amberText,
        note: `As of today · ${details?.udhaar?.count ?? b.udhaar?.customers ?? 0} customer(s)`,
      },
      {
        label: "You Owe Suppliers (Payables)",
        value: supplierDueTotal,
        numFmt: FMT.inrCompact,
        accent: "EA580C",
        bg: "FFF7ED",
        color: "9A3412",
        note: `As of today · ${b.payable?.count ?? suppliers.filter((x) => x.payable > 0).length} supplier(s)`,
      },
      {
        label: "Inventory Value (At Cost)",
        value: stockCostTotal,
        numFmt: FMT.inrCompact,
        accent: "7C3AED",
        bg: "F5F3FF",
        color: C.purpleText,
        note: `${activeProducts} active product(s) · ${b.stock?.lowStock ?? 0} low stock`,
      },
    ], r);

    // Section 1: Period Comparison Table
    sh.setRowHeight(r, 22);
    sh.merge(r, 0, r, colCount - 1, "  1. PERFORMANCE COMPARISON (THIS PERIOD vs PREVIOUS EQUAL PERIOD)", st.sectionBar());
    r++;
    sh.setRowHeight(r, 22);
    ["Business Metric", "This Period", "Previous Period", "Change", "Change %", "Trend"].forEach((lbl, c) => {
      sh.setCell(r, c, lbl, st.header(c === 0 ? "left" : c === 5 ? "center" : "right"));
    });
    r++;

    const metricRows = [
      { label: "Paid Sales Revenue (₹)", cur: num(k.revenue?.current), prev: num(k.revenue?.previous), fmt: FMT.inr },
      { label: "Total Bills / Orders", cur: Number(k.orders?.current || 0), prev: Number(k.orders?.previous || 0), fmt: FMT.int },
      { label: "Average Bill Value (₹)", cur: num(k.averageOrderValue?.current), prev: num(k.averageOrderValue?.previous), fmt: FMT.inr },
      { label: "New Customers Added", cur: Number(k.newCustomers?.current || 0), prev: Number(k.newCustomers?.previous || 0), fmt: FMT.int },
    ];
    if ((k.messagesReceived?.current || 0) > 0 || (k.messagesReceived?.previous || 0) > 0 || (k.messagesSent?.current || 0) > 0) {
      metricRows.push(
        { label: "Messages Received", cur: Number(k.messagesReceived?.current || 0), prev: Number(k.messagesReceived?.previous || 0), fmt: FMT.int },
        { label: "Messages Sent", cur: Number(k.messagesSent?.current || 0), prev: Number(k.messagesSent?.previous || 0), fmt: FMT.int }
      );
    }

    metricRows.forEach((m, i) => {
      const z = i % 2 === 1;
      const diff = m.cur - m.prev;
      const pct = m.prev > 0 ? diff / m.prev : null;
      sh.setRowHeight(r, 20);
      sh.setCell(r, 0, m.label, st.data(z, { bold: true }));
      sh.setCell(r, 1, m.cur, st.data(z, { align: "right", numFmt: m.fmt, bold: true }));
      sh.setCell(r, 2, m.prev, st.data(z, { align: "right", numFmt: m.fmt, color: C.slateMid }));
      sh.setCell(r, 3, { formula: `B${r}-C${r}`, value: diff }, st.data(z, { align: "right", numFmt: m.fmt, color: diff > 0 ? C.greenText : diff < 0 ? C.redText : C.muted }));
      sh.setCell(r, 4, pct !== null ? { formula: `IF(C${r}=0,"",((B${r}-C${r})/C${r}))`, value: pct } : "—", st.data(z, { align: "right", numFmt: pct !== null ? FMT.pct : undefined, color: diff > 0 ? C.greenText : diff < 0 ? C.redText : C.muted }));
      const trend = diff > 0 ? "▲ UP" : diff < 0 ? "▼ DOWN" : "— FLAT";
      sh.setCell(r, 5, trend, st.badge(diff > 0 ? "green" : diff < 0 ? "red" : "gray"));
      r++;
    });

    sh.setRowHeight(r, 10);
    r++;

    // Section 2: Profit & Loss Snapshot + Current Position side-by-side
    sh.setRowHeight(r, 22);
    sh.merge(r, 0, r, 2, "  2. PROFIT & LOSS SNAPSHOT (PERIOD)", st.sectionBar());
    sh.merge(r, 3, r, 5, "  3. CURRENT SHOP POSITION (TODAY)", st.sectionBar());
    r++;

    const plRows = [
      ["Sales excl. GST", num(p.salesWithoutGst), FMT.inr, false],
      ["Sales with Known Cost", num(p.costedSales), FMT.inr, false],
      ["Cost of Goods Sold", num(p.cost), FMT.inr, false],
      ["Gross Profit / (Loss)", grossProfitVal, FMT.inr, true],
      ["Gross Margin %", p.marginPct !== null && p.marginPct !== undefined ? p.marginPct / 100 : null, FMT.pct, false],
      ["Operating Expenses", totalExpenses, FMT.inr, false],
      ["Net Profit / (Loss)", netProfitVal, FMT.inr, true],
      ["Profit Coverage %", p.coveragePct !== null && p.coveragePct !== undefined ? p.coveragePct / 100 : null, FMT.pct, false],
    ];

    const posRows = [
      ["Total Active Products", activeProducts, FMT.int, false],
      ["Low Stock Items (≤5)", Number(b.stock?.lowStock ?? 0), FMT.int, false],
      ["Out of Stock Items", products.filter((x) => x.isActive && x.stock <= 0).length, FMT.int, false],
      ["Products Missing Cost", Number(b.stock?.withoutCost ?? 0), FMT.int, false],
      ["Stock Value (At Cost)", stockCostTotal, FMT.inr, true],
      ["Total Customers", customers.length, FMT.int, false],
      ["Total Udhaar Receivable", udhaarTotal, FMT.inr, true],
      ["Total Supplier Payable", supplierDueTotal, FMT.inr, true],
    ];

    sh.setRowHeight(r, 21);
    sh.merge(r, 0, r, 1, "Particular", st.header("left"));
    sh.setCell(r, 2, "Amount / %", st.header("right"));
    sh.merge(r, 3, r, 4, "Item", st.header("left"));
    sh.setCell(r, 5, "Value", st.header("right"));
    r++;

    const maxPairs = Math.max(plRows.length, posRows.length);
    for (let i = 0; i < maxPairs; i++) {
      const z = i % 2 === 1;
      sh.setRowHeight(r, 19);
      const pl = plRows[i];
      if (pl) {
        const [label, val, fmt, isBold] = pl;
        const valColor = isBold && typeof val === "number" ? (val < 0 ? C.redText : C.greenText) : C.text;
        sh.merge(r, 0, r, 1, label, st.data(z, { bold: isBold, fill: isBold ? C.slateLight : undefined }));
        sh.setCell(r, 2, val === null || val === undefined ? "—" : val, st.data(z, { align: "right", bold: isBold, numFmt: typeof val === "number" ? fmt : undefined, color: valColor, fill: isBold ? C.slateLight : undefined }));
      }
      const pos = posRows[i];
      if (pos) {
        const [label, val, fmt, isBold] = pos;
        sh.merge(r, 3, r, 4, label, st.data(z, { bold: isBold, fill: isBold ? C.slateLight : undefined }));
        sh.setCell(r, 5, val, st.data(z, { align: "right", bold: isBold, numFmt: fmt, fill: isBold ? C.slateLight : undefined }));
      }
      r++;
    }

    sh.setRowHeight(r, 10);
    r++;

    // Section 4: Channel Breakdown (always informative)
    const chanRows = (report.channels || []).filter((c) => c.revenue > 0 || c.orders > 0 || c.customers > 0 || c.messages > 0);
    if (chanRows.length) {
      sh.setRowHeight(r, 22);
      sh.merge(r, 0, r, colCount - 1, "  4. SALES & ACTIVITY BY CHANNEL", st.sectionBar());
      r++;
      sh.setRowHeight(r, 21);
      ["Channel", "Paid Sales (₹)", "Share %", "Orders", "Messages", "All Customers"].forEach((lbl, c) => {
        sh.setCell(r, c, lbl, st.header(c === 0 ? "left" : "right"));
      });
      r++;
      const chStart = r;
      const chEnd = chStart + chanRows.length - 1;
      chanRows.forEach((ch, idx) => {
        const z = idx % 2 === 1;
        sh.setRowHeight(r, 19);
        sh.setCell(r, 0, channelLabel(ch.platform || ch.channel || ch.name), st.data(z, { bold: true }));
        sh.setCell(r, 1, num(ch.revenue), st.data(z, { align: "right", numFmt: FMT.inr }));
        sh.setCell(r, 2, { formula: `IF($B$${chEnd + 1}=0,0,B${r}/$B$${chEnd + 1})`, value: 0 }, st.data(z, { align: "right", numFmt: FMT.pct }));
        sh.setCell(r, 3, Number(ch.orders || 0), st.data(z, { align: "right", numFmt: FMT.int }));
        sh.setCell(r, 4, Number(ch.messages || 0), st.data(z, { align: "right", numFmt: FMT.int }));
        sh.setCell(r, 5, Number(ch.customers || 0), st.data(z, { align: "right", numFmt: FMT.int }));
        r++;
      });
      sh.setRowHeight(r, 21);
      sh.setCell(r, 0, "Total", st.total());
      sh.setCell(r, 1, { formula: `SUM(B${chStart}:B${chEnd})`, value: chanRows.reduce((a, x) => a + num(x.revenue), 0) }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 2, 1, st.total({ align: "right", numFmt: FMT.pct }));
      sh.setCell(r, 3, { formula: `SUM(D${chStart}:D${chEnd})`, value: chanRows.reduce((a, x) => a + Number(x.orders || 0), 0) }, st.total({ align: "right", numFmt: FMT.int }));
      sh.setCell(r, 4, { formula: `SUM(E${chStart}:E${chEnd})`, value: chanRows.reduce((a, x) => a + Number(x.messages || 0), 0) }, st.total({ align: "right", numFmt: FMT.int }));
      sh.setCell(r, 5, { formula: `SUM(F${chStart}:F${chEnd})`, value: chanRows.reduce((a, x) => a + Number(x.customers || 0), 0) }, st.total({ align: "right", numFmt: FMT.int }));
      r++;
      sh.setRowHeight(r, 10);
      r++;
    }

    // Section 5: Workbook Contents Guide (handy when printed or shared with CA)
    sh.setRowHeight(r, 22);
    sh.merge(r, 0, r, colCount - 1, "  WORKBOOK INDEX — WHAT IS INCLUDED IN THIS REPORT", st.sectionBar());
    r++;
    const indexItems = [
      ["Profit & Loss", "CA-style P&L statement with revenue, COGS, gross profit, category-wise expenses & net profit"],
      ["Daily Report", "Day-by-day paid sales, bill count, average bill, new customers & visual data bars"],
      ["Sales Bills", `Complete bill-by-bill register (${orders.length} bills in selected period)`],
      ["Sales Items", `Line-item sales & margin detail (${saleItems.length} item lines sold)`],
      ["All Products", `Complete product catalog & stock valuation (${products.length} products)`],
      ["Product Sales & Profit", `Full ranked sales & profitability per product (${productSales.length} items sold)`],
      ["Customers", `Complete customer directory with period spend & udhaar (${customers.length} customers)`],
      ["Udhaar", `All customers with pending receivable balances (${udhaarRows.length} accounts)`],
      ["Suppliers & Purchases", `All suppliers & purchase bills (${suppliers.length} suppliers, ${purchases.length} bills in period)`],
      ["Expenses", `Category summary & full expense register (${expenses.length} entries in period)`],
    ];
    indexItems.forEach(([tab, desc], i) => {
      const z = i % 2 === 1;
      sh.setRowHeight(r, 17);
      sh.setCell(r, 0, `• ${tab}`, st.data(z, { bold: true, color: C.navy }));
      sh.merge(r, 1, r, colCount - 1, desc, st.data(z, { color: C.slateMid }));
      r++;
    });

    // Print sign-off footer block
    sh.setRowHeight(r, 8);
    r++;
    sh.setRowHeight(r, 18);
    sh.merge(r, 0, r, colCount - 1, "Note: Udhaar receivables, supplier payables, and inventory stock values reflect current live balances as of the report generation date. Sales, profit & expenses cover the selected period.", {
      font: { name: "Calibri", size: 8, italic: true, color: C.muted },
      align: "left",
      vAlign: "center",
      wrap: true,
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. PROFIT & LOSS STATEMENT (Single-page A4 Portrait CA Format)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const colCount = 3;
    const sh = wb.addSheet(
      "Profit & Loss",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Profit & Loss Statement",
        periodText,
        orientation: "portrait",
        fitToHeight: 1,
        tabColor: "0F766E",
        showGridLines: false,
      })
    );
    sh.setWidths([48, 22, 22]);
    let r = drawBanner(sh, colCount, {
      shop,
      title: "PROFIT & LOSS STATEMENT",
      subtitle: "Income & Expense Summary",
      periodText,
      generatedText,
    });

    sh.setRowHeight(r, 24);
    sh.setCell(r, 0, "Particulars", st.header("left"));
    sh.setCell(r, 1, "Amount (₹)", st.header("right"));
    sh.setCell(r, 2, "% / Notes", st.header("right"));
    r++;

    const writeSection = (label) => {
      sh.setRowHeight(r, 21);
      sh.merge(r, 0, r, 2, `  ${label}`, st.sectionBar());
      r++;
    };

    const writeLine = (label, value, note = "", opts = {}) => {
      const z = Boolean(opts.zebra);
      sh.setRowHeight(r, opts.height || 20);
      const isTotal = Boolean(opts.total);
      const baseStyle = isTotal ? st.total : (extra) => st.data(z, extra);
      const fill = opts.fill || (isTotal ? C.totalBg : undefined);
      sh.setCell(r, 0, label, baseStyle({ bold: isTotal || opts.bold, fill, color: opts.labelColor || (isTotal ? C.navyDark : C.text) }));
      sh.setCell(r, 1, value === null || value === undefined ? "—" : value, baseStyle({ align: "right", bold: isTotal || opts.bold, fill, color: opts.valColor, numFmt: typeof value === "number" ? (opts.numFmt || FMT.inr) : undefined }));
      sh.setCell(r, 2, note, baseStyle({ align: "right", bold: isTotal, fill, color: opts.noteColor || C.muted, numFmt: typeof note === "number" ? FMT.pct : undefined }));
      r++;
    };

    writeSection("A. REVENUE / SALES");
    writeLine("Total Active Billed Sales (Cash + Udhaar)", num(s.total ?? k.revenue?.current), `${s.bills ?? k.orders?.current ?? 0} bills`, { bold: true });
    writeLine("    Less: Unpaid / Udhaar Portion", num(s.onUdhaar || 0), `${s.udhaarBills || 0} bills`, { zebra: true });
    writeLine("    Paid / Received Sales", num(s.received ?? k.revenue?.current), "");
    writeLine("    Sales Value (excl. GST, Profit Base)", num(p.salesWithoutGst), "", { zebra: true });

    writeSection("B. COST OF GOODS SOLD & GROSS PROFIT");
    writeLine("Costed Sales (items with purchase cost)", num(p.costedSales), p.coveragePct !== undefined ? `${p.coveragePct}% coverage` : "");
    writeLine("Less: Purchase Cost of Goods Sold", num(p.cost), "", { zebra: true });
    const gp = p.grossProfit !== null && p.grossProfit !== undefined ? num(p.grossProfit) : null;
    writeLine(
      gp !== null && gp < 0 ? "GROSS LOSS" : "GROSS PROFIT",
      gp,
      p.marginPct !== null && p.marginPct !== undefined ? p.marginPct / 100 : "N/A",
      {
        total: true,
        fill: gp !== null && gp < 0 ? C.redSoft : C.greenSoft,
        valColor: gp !== null && gp < 0 ? C.redText : C.greenText,
        labelColor: gp !== null && gp < 0 ? C.redText : C.greenText,
      }
    );

    writeSection("C. OPERATING EXPENSES");
    const byCat = b.expenses?.byCategory || [];
    const expStart = r;
    if (byCat.length) {
      byCat.forEach((cat, idx) => {
        writeLine(`    ${cat.label || cat.category}`, num(cat.total), `${cat.count || 0} entr${cat.count === 1 ? "y" : "ies"}`, { zebra: idx % 2 === 1 });
      });
    } else {
      writeLine("    No operating expenses recorded in this period", 0, "0 entries", { valColor: C.muted });
    }
    const expEnd = r - 1;
    const totalExp = num(b.expenses?.total || 0);
    writeLine("Total Operating Expenses", { formula: `SUM(B${expStart}:B${expEnd})`, value: totalExp }, "", { total: true, fill: C.slateLight });

    writeSection("D. NET PROFIT / (LOSS)");
    const np = b.netProfit !== null && b.netProfit !== undefined ? num(b.netProfit) : null;
    const npMargin = np !== null && num(p.costedSales) > 0 ? np / num(p.costedSales) : "N/A";
    writeLine(
      np !== null && np < 0 ? "NET LOSS (Gross Profit − Operating Expenses)" : "NET PROFIT (Gross Profit − Operating Expenses)",
      np,
      npMargin,
      {
        total: true,
        height: 25,
        fill: np !== null && np < 0 ? C.redSoft : C.greenSoft,
        valColor: np !== null && np < 0 ? C.redText : C.greenText,
        labelColor: np !== null && np < 0 ? C.redText : C.greenText,
      }
    );

    sh.setRowHeight(r, 12);
    r++;
    writeSection("NOTES");
    [
      "• Gross Profit = Sales value excluding GST minus the purchase cost of sold items (cost snapshot at sale time or current product cost).",
      "• Items without a purchase cost are excluded from profit calculation; 'coverage' shows what share of sales value had known cost.",
      "• Net Profit = Gross Profit minus shop operating expenses (rent, salary, electricity, transport, repairs, etc.) recorded in this period.",
    ].forEach((note) => {
      sh.setRowHeight(r, 18);
      sh.merge(r, 0, r, 2, note, {
        font: { name: "Calibri", size: 8.5, italic: true, color: C.muted },
        align: "left",
        vAlign: "center",
        wrap: true,
      });
      r++;
    });

    // Signature block at bottom of printed CA statement
    r += 2;
    sh.setRowHeight(r, 20);
    sh.setCell(r, 0, "Prepared by: Converzi Automated Accounting", { font: { size: 8.5, color: C.muted }, align: "left", vAlign: "bottom" });
    sh.merge(r, 1, r, 2, `For ${shop.name}`, { font: { size: 9, bold: true, color: C.navyDark }, align: "right", vAlign: "bottom" });
    r += 2;
    sh.setRowHeight(r, 18);
    sh.merge(r, 1, r, 2, "Authorized Signatory", {
      font: { size: 8.5, color: C.slateMid },
      border: { top: { style: "thin", color: C.slateMid } },
      align: "center",
      vAlign: "top",
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. DAILY REPORT (with Native Excel Data Bars)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const series = report.series || [];
    const hasMessages = series.some((d) => (d.messagesIn || 0) > 0 || (d.messagesOut || 0) > 0);
    const cols = [
      { label: "Date", width: 15, align: "left" },
      { label: "Paid Sales (₹)", width: 19, align: "right" },
      { label: "Share %", width: 12, align: "right" },
      { label: "Bills", width: 11, align: "right" },
      { label: "Avg Bill (₹)", width: 17, align: "right" },
      { label: "New Customers", width: 15, align: "right" },
      ...(hasMessages
        ? [
            { label: "Messages In", width: 14, align: "right" },
            { label: "Messages Out", width: 14, align: "right" },
          ]
        : []),
    ];
    const headerRow = 8;
    const sh = wb.addSheet(
      "Daily Report",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Daily Sales Report",
        periodText,
        orientation: hasMessages ? "landscape" : "portrait",
        fitToHeight: 0,
        tabColor: "2563EB",
        printTitlesRows: [headerRow, headerRow],
      })
    );
    sh.setWidths(cols.map((c) => c.width));
    let r = drawBanner(sh, cols.length, {
      shop,
      title: "DAILY SALES REPORT",
      subtitle: `${series.length} days`,
      periodText,
      generatedText,
    });

    const totalRev = series.reduce((a, d) => a + num(d.revenue), 0);
    const totalBills = series.reduce((a, d) => a + Number(d.orders || 0), 0);
    const activeDays = series.filter((d) => num(d.revenue) > 0 || Number(d.orders || 0) > 0).length;
    r = drawSummaryStrip(sh, r, [
      { label: "TOTAL PAID SALES", value: totalRev, numFmt: FMT.inrCompact, accent: C.navy },
      { label: "TOTAL BILLS", value: totalBills, numFmt: FMT.int, accent: "2563EB" },
      { label: "AVG SALES / DAY", value: series.length ? totalRev / series.length : 0, numFmt: FMT.inrCompact, accent: "059669" },
      { label: "ACTIVE DAYS", value: `${activeDays} / ${series.length}`, accent: "7C3AED" },
    ], cols.length);

    drawTableHeader(sh, r, cols);
    sh.setFreeze(r, 0);
    const hdrRow = r;
    r++;

    const dataStart = r;
    if (series.length === 0) {
      sh.setRowHeight(r, 24);
      sh.merge(r, 0, r, cols.length - 1, "No daily activity recorded in this period.", st.emptyNote);
      r++;
    } else {
      series.forEach((d, idx) => {
        const z = idx % 2 === 1;
        const rev = num(d.revenue);
        const ord = Number(d.orders || 0);
        sh.setRowHeight(r, 19);
        sh.setCell(r, 0, toExcelDate(d.date) ?? d.date, st.data(z, { numFmt: FMT.date }));
        sh.setCell(r, 1, rev, st.data(z, { align: "right", numFmt: FMT.inr, bold: rev > 0 }));
        sh.setCell(r, 2, { formula: `IF($B$${dataStart + series.length}=0,0,B${r}/$B$${dataStart + series.length})`, value: totalRev ? rev / totalRev : 0 }, st.data(z, { align: "right", numFmt: FMT.pct }));
        sh.setCell(r, 3, ord, st.data(z, { align: "right", numFmt: FMT.int }));
        sh.setCell(r, 4, { formula: `IF(D${r}=0,0,B${r}/D${r})`, value: ord ? rev / ord : 0 }, st.data(z, { align: "right", numFmt: FMT.inr }));
        sh.setCell(r, 5, Number(d.newCustomers || 0), st.data(z, { align: "right", numFmt: FMT.int }));
        if (hasMessages) {
          sh.setCell(r, 6, Number(d.messagesIn || 0), st.data(z, { align: "right", numFmt: FMT.int }));
          sh.setCell(r, 7, Number(d.messagesOut || 0), st.data(z, { align: "right", numFmt: FMT.int }));
        }
        r++;
      });
      const dataEnd = r - 1;
      sh.setAutoFilter(hdrRow, 0, dataEnd, cols.length - 1);
      sh.addDataBar(dataStart, 1, dataEnd, 1, "3B82F6");

      sh.setRowHeight(r, 23);
      sh.setCell(r, 0, "TOTAL", st.total());
      sh.setCell(r, 1, { formula: `SUM(B${dataStart}:B${dataEnd})`, value: totalRev }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 2, 1, st.total({ align: "right", numFmt: FMT.pct }));
      sh.setCell(r, 3, { formula: `SUM(D${dataStart}:D${dataEnd})`, value: totalBills }, st.total({ align: "right", numFmt: FMT.int }));
      sh.setCell(r, 4, { formula: `IF(D${r}=0,0,B${r}/D${r})`, value: totalBills ? totalRev / totalBills : 0 }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 5, { formula: `SUM(F${dataStart}:F${dataEnd})`, value: series.reduce((a, d) => a + Number(d.newCustomers || 0), 0) }, st.total({ align: "right", numFmt: FMT.int }));
      if (hasMessages) {
        sh.setCell(r, 6, { formula: `SUM(G${dataStart}:G${dataEnd})`, value: series.reduce((a, d) => a + Number(d.messagesIn || 0), 0) }, st.total({ align: "right", numFmt: FMT.int }));
        sh.setCell(r, 7, { formula: `SUM(H${dataStart}:H${dataEnd})`, value: series.reduce((a, d) => a + Number(d.messagesOut || 0), 0) }, st.total({ align: "right", numFmt: FMT.int }));
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. SALES BILLS (Complete Order / Bill Register)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const cols = [
      { label: "#", width: 5, align: "center" },
      { label: "Date", width: 13, align: "left" },
      { label: "Bill / Order No.", width: 16, align: "left" },
      { label: "Customer", width: 20, align: "left" },
      { label: "Phone", width: 14, align: "left" },
      { label: "Channel", width: 12, align: "center" },
      { label: "Items", width: 28, align: "left" },
      { label: "Qty", width: 7, align: "right" },
      { label: "Subtotal", width: 13, align: "right" },
      { label: "Discount", width: 11, align: "right" },
      { label: "Tax/GST", width: 11, align: "right" },
      { label: "Grand Total", width: 14, align: "right" },
      { label: "Paid", width: 13, align: "right" },
      { label: "Due", width: 13, align: "right" },
      { label: "Payment", width: 12, align: "center" },
      { label: "Method", width: 11, align: "center" },
      { label: "Status", width: 12, align: "center" },
    ];
    const headerRow = 8;
    const sh = wb.addSheet(
      "Sales Bills",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Sales Bills Register",
        periodText,
        orientation: "landscape",
        fitToHeight: 0,
        tabColor: "1D4ED8",
        printTitlesRows: [headerRow, headerRow],
      })
    );
    sh.setWidths(cols.map((c) => c.width));
    let r = drawBanner(sh, cols.length, {
      shop,
      title: "SALES BILLS REGISTER (ALL ORDERS)",
      subtitle: `${orders.length} bills`,
      periodText,
      generatedText,
    });

    const activeOrders = orders.filter((o) => o.status !== "cancelled");
    const cancelledOrders = orders.filter((o) => o.status === "cancelled");
    const activeTotal = activeOrders.reduce((a, o) => a + num(o.total), 0);
    const activePaid = activeOrders.reduce((a, o) => a + num(o.paid), 0);
    const activeDue = activeOrders.reduce((a, o) => a + num(o.due), 0);

    r = drawSummaryStrip(sh, r, [
      { label: "ACTIVE BILLS", value: activeOrders.length, numFmt: FMT.int, accent: C.navy },
      { label: "BILLED SALES (ACTIVE)", value: activeTotal, numFmt: FMT.inrCompact, accent: "1D4ED8" },
      { label: "RECEIVED", value: activePaid, numFmt: FMT.inrCompact, accent: "059669", valueColor: C.greenText },
      { label: "PENDING DUE", value: activeDue, numFmt: FMT.inrCompact, accent: "D97706", valueColor: activeDue > 0 ? C.amberText : C.text },
      { label: "CANCELLED", value: cancelledOrders.length, numFmt: FMT.int, accent: "DC2626", valueColor: cancelledOrders.length ? C.redText : C.muted },
    ], cols.length);

    drawTableHeader(sh, r, cols);
    sh.setFreeze(r, 0);
    const hdrRow = r;
    r++;

    const dataStart = r;
    if (!orders.length) {
      sh.setRowHeight(r, 24);
      sh.merge(r, 0, r, cols.length - 1, "No sales bills recorded in this period.", st.emptyNote);
      r++;
    } else {
      orders.forEach((o, idx) => {
        const z = idx % 2 === 1;
        const isCancelled = o.status === "cancelled";
        const rowColor = isCancelled ? C.muted : C.text;
        const lineCount = Math.ceil((o.itemsSummary || "").length / 36);
        sh.setRowHeight(r, Math.max(19, Math.min(48, lineCount * 13 + 6)));

        sh.setCell(r, 0, idx + 1, st.data(z, { align: "center", color: C.muted }));
        sh.setCell(r, 1, toExcelDate(o.date) ?? o.date, st.data(z, { numFmt: FMT.date, color: rowColor }));
        sh.setCell(r, 2, o.orderNumber, st.data(z, { bold: !isCancelled, color: rowColor }));
        sh.setCell(r, 3, o.customerName, st.data(z, { color: rowColor }));
        sh.setCell(r, 4, o.customerPhone, st.data(z, { color: C.slateMid }));
        sh.setCell(r, 5, channelLabel(o.platform), st.data(z, { align: "center", color: C.slateMid }));
        sh.setCell(r, 6, o.itemsSummary || "—", st.data(z, { wrap: true, size: 8.5, color: rowColor }));
        sh.setCell(r, 7, o.totalQty, st.data(z, { align: "right", numFmt: FMT.qty, color: rowColor }));
        sh.setCell(r, 8, o.subtotal, st.data(z, { align: "right", numFmt: FMT.inr, color: rowColor }));
        sh.setCell(r, 9, o.discount, st.data(z, { align: "right", numFmt: FMT.inr, color: o.discount > 0 ? C.amberText : C.muted }));
        sh.setCell(r, 10, o.tax, st.data(z, { align: "right", numFmt: FMT.inr, color: rowColor }));
        sh.setCell(r, 11, o.total, st.data(z, { align: "right", numFmt: FMT.inr, bold: !isCancelled, color: rowColor }));
        sh.setCell(r, 12, o.paid, st.data(z, { align: "right", numFmt: FMT.inr, color: o.paid > 0 && !isCancelled ? C.greenText : C.muted }));
        sh.setCell(r, 13, o.due, st.data(z, { align: "right", numFmt: FMT.inr, color: o.due > 0 ? C.amberText : C.muted, bold: o.due > 0 }));

        const payTone = isCancelled ? "gray" : o.paymentStatus === "paid" ? "green" : o.paymentStatus === "pending" ? "amber" : "red";
        sh.setCell(r, 14, isCancelled ? "N/A" : cap(o.paymentStatus), st.badge(payTone));
        sh.setCell(r, 15, methodLabel(o.paymentMethod), st.data(z, { align: "center", size: 8.5, color: C.slateMid }));
        const ordTone = isCancelled ? "red" : o.status === "delivered" ? "green" : "blue";
        sh.setCell(r, 16, cap(o.status), st.badge(ordTone));
        r++;
      });
      const dataEnd = r - 1;
      sh.setAutoFilter(hdrRow, 0, dataEnd, cols.length - 1);

      sh.setRowHeight(r, 23);
      sh.merge(r, 0, r, 6, "TOTAL (ACTIVE BILLS ONLY — EXCL. CANCELLED)", st.total({ align: "right" }));
      sh.setCell(r, 7, { formula: `SUMIF(Q${dataStart}:Q${dataEnd},"<>Cancelled",H${dataStart}:H${dataEnd})`, value: activeOrders.reduce((a, o) => a + o.totalQty, 0) }, st.total({ align: "right", numFmt: FMT.qty }));
      sh.setCell(r, 8, { formula: `SUMIF(Q${dataStart}:Q${dataEnd},"<>Cancelled",I${dataStart}:I${dataEnd})`, value: activeOrders.reduce((a, o) => a + o.subtotal, 0) }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 9, { formula: `SUMIF(Q${dataStart}:Q${dataEnd},"<>Cancelled",J${dataStart}:J${dataEnd})`, value: activeOrders.reduce((a, o) => a + o.discount, 0) }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 10, { formula: `SUMIF(Q${dataStart}:Q${dataEnd},"<>Cancelled",K${dataStart}:K${dataEnd})`, value: activeOrders.reduce((a, o) => a + o.tax, 0) }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 11, { formula: `SUMIF(Q${dataStart}:Q${dataEnd},"<>Cancelled",L${dataStart}:L${dataEnd})`, value: activeTotal }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 12, { formula: `SUMIF(Q${dataStart}:Q${dataEnd},"<>Cancelled",M${dataStart}:M${dataEnd})`, value: activePaid }, st.total({ align: "right", numFmt: FMT.inr, color: C.greenText }));
      sh.setCell(r, 13, { formula: `SUMIF(Q${dataStart}:Q${dataEnd},"<>Cancelled",N${dataStart}:N${dataEnd})`, value: activeDue }, st.total({ align: "right", numFmt: FMT.inr, color: activeDue > 0 ? C.amberText : C.navyDark }));
      sh.merge(r, 14, r, 16, `${activeOrders.length} active · ${cancelledOrders.length} cancelled`, st.total({ align: "center", size: 8.5 }));
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. SALES ITEMS (Line-item Profit & Margin Detail)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const cols = [
      { label: "#", width: 5, align: "center" },
      { label: "Date", width: 13, align: "left" },
      { label: "Bill No.", width: 15, align: "left" },
      { label: "Customer", width: 20, align: "left" },
      { label: "Product / Item", width: 28, align: "left" },
      { label: "Unit", width: 8, align: "center" },
      { label: "Qty", width: 8, align: "right" },
      { label: "Rate (₹)", width: 12, align: "right" },
      { label: "Line Sales", width: 14, align: "right" },
      { label: "Net (ex-GST)", width: 14, align: "right" },
      { label: "Cost (₹)", width: 13, align: "right" },
      { label: "Profit / Loss", width: 14, align: "right" },
      { label: "Margin %", width: 10, align: "right" },
      { label: "Payment", width: 11, align: "center" },
    ];
    const headerRow = 5;
    const sh = wb.addSheet(
      "Sales Items",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Item-wise Sales Detail",
        periodText,
        orientation: "landscape",
        fitToHeight: 0,
        tabColor: "3B82F6",
        printTitlesRows: [headerRow, headerRow],
      })
    );
    sh.setWidths(cols.map((c) => c.width));
    let r = drawBanner(sh, cols.length, {
      shop,
      title: "ITEM-WISE SALES DETAIL",
      subtitle: `${saleItems.length} line items (excl. cancelled)`,
      periodText,
      generatedText,
    });

    drawTableHeader(sh, r, cols);
    sh.setFreeze(r, 0);
    const hdrRow = r;
    r++;
    const dataStart = r;

    if (!saleItems.length) {
      sh.setRowHeight(r, 24);
      sh.merge(r, 0, r, cols.length - 1, "No sold items in this period.", st.emptyNote);
    } else {
      saleItems.forEach((it, idx) => {
        const z = idx % 2 === 1;
        sh.setRowHeight(r, 18.5);
        sh.setCell(r, 0, idx + 1, st.data(z, { align: "center", color: C.muted }));
        sh.setCell(r, 1, toExcelDate(it.date) ?? it.date, st.data(z, { numFmt: FMT.date }));
        sh.setCell(r, 2, it.orderNumber, st.data(z, { color: C.slateMid }));
        sh.setCell(r, 3, it.customerName, st.data(z));
        sh.setCell(r, 4, it.name, st.data(z, { bold: true }));
        sh.setCell(r, 5, it.unit, st.data(z, { align: "center", color: C.muted }));
        sh.setCell(r, 6, it.quantity, st.data(z, { align: "right", numFmt: FMT.qty }));
        sh.setCell(r, 7, it.unitPrice, st.data(z, { align: "right", numFmt: FMT.inr }));
        sh.setCell(r, 8, it.lineSales, st.data(z, { align: "right", numFmt: FMT.inr, bold: true }));
        sh.setCell(r, 9, it.netSales, st.data(z, { align: "right", numFmt: FMT.inr }));
        sh.setCell(r, 10, it.cost !== null ? it.cost : "—", st.data(z, { align: "right", numFmt: it.cost !== null ? FMT.inr : undefined, color: it.cost !== null ? C.text : C.muted }));
        sh.setCell(r, 11, it.profit !== null ? it.profit : "—", st.data(z, { align: "right", numFmt: it.profit !== null ? FMT.inr : undefined, color: it.profit === null ? C.muted : it.profit < 0 ? C.redText : C.greenText, bold: it.profit !== null }));
        sh.setCell(r, 12, it.marginPct !== null ? it.marginPct : "—", st.data(z, { align: "right", numFmt: it.marginPct !== null ? FMT.pct : undefined, color: it.marginPct === null ? C.muted : it.marginPct < 0 ? C.redText : C.text }));
        sh.setCell(r, 13, cap(it.paymentStatus), st.badge(it.paymentStatus === "paid" ? "green" : "amber"));
        r++;
      });
      const dataEnd = r - 1;
      sh.setAutoFilter(hdrRow, 0, dataEnd, cols.length - 1);

      const totSales = saleItems.reduce((a, x) => a + x.lineSales, 0);
      const totNet = saleItems.reduce((a, x) => a + x.netSales, 0);
      const costed = saleItems.filter((x) => x.cost !== null);
      const totCost = costed.reduce((a, x) => a + x.cost, 0);
      const totProfit = costed.reduce((a, x) => a + x.profit, 0);

      sh.setRowHeight(r, 23);
      sh.merge(r, 0, r, 5, "TOTAL", st.total({ align: "right" }));
      sh.setCell(r, 6, { formula: `SUM(G${dataStart}:G${dataEnd})`, value: saleItems.reduce((a, x) => a + x.quantity, 0) }, st.total({ align: "right", numFmt: FMT.qty }));
      sh.setCell(r, 7, "", st.total());
      sh.setCell(r, 8, { formula: `SUM(I${dataStart}:I${dataEnd})`, value: totSales }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 9, { formula: `SUM(J${dataStart}:J${dataEnd})`, value: totNet }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 10, { formula: `SUM(K${dataStart}:K${dataEnd})`, value: totCost }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 11, { formula: `SUM(L${dataStart}:L${dataEnd})`, value: totProfit }, st.total({ align: "right", numFmt: FMT.inr, color: totProfit < 0 ? C.redText : C.greenText }));
      sh.setCell(r, 12, "", st.total());
      sh.setCell(r, 13, "", st.total());
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 6. ALL PRODUCTS (Complete Product Catalog & Inventory Valuation)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const cols = [
      { label: "#", width: 5, align: "center" },
      { label: "SKU", width: 12, align: "left" },
      { label: "Product Name", width: 28, align: "left" },
      { label: "Category", width: 16, align: "left" },
      { label: "HSN", width: 10, align: "center" },
      { label: "Unit", width: 7, align: "center" },
      { label: "Sell Price", width: 12, align: "right" },
      { label: "MRP", width: 11, align: "right" },
      { label: "Wholesale", width: 11, align: "right" },
      { label: "Cost Price", width: 12, align: "right" },
      { label: "GST %", width: 8, align: "right" },
      { label: "Stock", width: 9, align: "right" },
      { label: "Value (Cost)", width: 14, align: "right" },
      { label: "Value (Sale)", width: 14, align: "right" },
      { label: "Unit Margin", width: 12, align: "right" },
      { label: "Status", width: 13, align: "center" },
    ];
    const headerRow = 8;
    const sh = wb.addSheet(
      "All Products",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Complete Product & Stock List",
        periodText,
        orientation: "landscape",
        fitToHeight: 0,
        tabColor: "7C3AED",
        printTitlesRows: [headerRow, headerRow],
      })
    );
    sh.setWidths(cols.map((c) => c.width));
    let r = drawBanner(sh, cols.length, {
      shop,
      title: "ALL PRODUCTS & INVENTORY LIST",
      subtitle: `${products.length} total SKUs (as of today)`,
      periodText,
      generatedText,
    });

    const activeList = products.filter((x) => x.isActive);
    const lowStockCnt = activeList.filter((x) => x.stock > 0 && x.stock <= 5).length;
    const outStockCnt = activeList.filter((x) => x.stock <= 0).length;
    const totalCostVal = products.reduce((a, x) => a + x.stockCostValue, 0);
    const totalSaleVal = products.reduce((a, x) => a + x.stockSaleValue, 0);

    r = drawSummaryStrip(sh, r, [
      { label: "TOTAL PRODUCTS", value: products.length, numFmt: FMT.int, accent: "7C3AED" },
      { label: "ACTIVE SKUs", value: activeList.length, numFmt: FMT.int, accent: "059669" },
      { label: "LOW STOCK (≤5)", value: lowStockCnt, numFmt: FMT.int, accent: "D97706", valueColor: lowStockCnt ? C.amberText : C.text },
      { label: "OUT OF STOCK", value: outStockCnt, numFmt: FMT.int, accent: "DC2626", valueColor: outStockCnt ? C.redText : C.text },
      { label: "STOCK VALUE (COST)", value: totalCostVal, numFmt: FMT.inrCompact, accent: C.navy },
      { label: "STOCK VALUE (SALE)", value: totalSaleVal, numFmt: FMT.inrCompact, accent: "2563EB" },
    ], cols.length);

    drawTableHeader(sh, r, cols);
    sh.setFreeze(r, 0);
    const hdrRow = r;
    r++;
    const dataStart = r;

    if (!products.length) {
      sh.setRowHeight(r, 24);
      sh.merge(r, 0, r, cols.length - 1, "No products added yet.", st.emptyNote);
    } else {
      products.forEach((prod, idx) => {
        const z = idx % 2 === 1;
        sh.setRowHeight(r, 19);
        const status = !prod.isActive ? "Inactive" : prod.stock <= 0 ? "Out of Stock" : prod.stock <= 5 ? "Low Stock" : "In Stock";
        const tone = !prod.isActive ? "gray" : prod.stock <= 0 ? "red" : prod.stock <= 5 ? "amber" : "green";

        sh.setCell(r, 0, idx + 1, st.data(z, { align: "center", color: C.muted }));
        sh.setCell(r, 1, prod.sku, st.data(z, { color: C.slateMid }));
        sh.setCell(r, 2, prod.name, st.data(z, { bold: prod.isActive, color: prod.isActive ? C.text : C.muted }));
        sh.setCell(r, 3, prod.category, st.data(z, { color: C.slateMid }));
        sh.setCell(r, 4, prod.hsn, st.data(z, { align: "center", color: C.slateMid }));
        sh.setCell(r, 5, prod.baseUnit, st.data(z, { align: "center", color: C.muted }));
        sh.setCell(r, 6, prod.price, st.data(z, { align: "right", numFmt: FMT.inr, bold: true }));
        sh.setCell(r, 7, prod.mrp !== null ? prod.mrp : "—", st.data(z, { align: "right", numFmt: prod.mrp !== null ? FMT.inr : undefined, color: C.muted }));
        sh.setCell(r, 8, prod.wholesalePrice !== null ? prod.wholesalePrice : "—", st.data(z, { align: "right", numFmt: prod.wholesalePrice !== null ? FMT.inr : undefined, color: C.muted }));
        sh.setCell(r, 9, prod.costPrice !== null ? prod.costPrice : "—", st.data(z, { align: "right", numFmt: prod.costPrice !== null ? FMT.inr : undefined, color: prod.costPrice !== null ? C.text : C.muted }));
        sh.setCell(r, 10, prod.gstRatePct / 100, st.data(z, { align: "right", numFmt: "0%" }));
        sh.setCell(r, 11, prod.stock, st.data(z, { align: "right", numFmt: FMT.qty, bold: true, color: prod.stock <= 0 ? C.redText : prod.stock <= 5 ? C.amberText : C.text }));
        sh.setCell(r, 12, prod.costPrice !== null && prod.stock > 0 ? { formula: `MAX(0,L${r})*J${r}`, value: prod.stockCostValue } : 0, st.data(z, { align: "right", numFmt: FMT.inr }));
        sh.setCell(r, 13, prod.stock > 0 ? { formula: `MAX(0,L${r})*G${r}`, value: prod.stockSaleValue } : 0, st.data(z, { align: "right", numFmt: FMT.inr }));
        sh.setCell(r, 14, prod.unitMargin !== null ? { formula: `G${r}-J${r}`, value: prod.unitMargin } : "—", st.data(z, { align: "right", numFmt: prod.unitMargin !== null ? FMT.inr : undefined, color: prod.unitMargin === null ? C.muted : prod.unitMargin < 0 ? C.redText : C.greenText }));
        sh.setCell(r, 15, status, st.badge(tone));
        r++;
      });
      const dataEnd = r - 1;
      sh.setAutoFilter(hdrRow, 0, dataEnd, cols.length - 1);

      sh.setRowHeight(r, 23);
      sh.merge(r, 0, r, 10, "TOTAL INVENTORY SUMMARY", st.total({ align: "right" }));
      sh.setCell(r, 11, { formula: `SUM(L${dataStart}:L${dataEnd})`, value: products.reduce((a, x) => a + x.stock, 0) }, st.total({ align: "right", numFmt: FMT.qty }));
      sh.setCell(r, 12, { formula: `SUM(M${dataStart}:M${dataEnd})`, value: totalCostVal }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 13, { formula: `SUM(N${dataStart}:N${dataEnd})`, value: totalSaleVal }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.merge(r, 14, r, 15, `${products.length} SKUs`, st.total({ align: "center" }));
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 7. PRODUCT SALES & PROFIT (All Products Sold in Period — Ranked)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const cols = [
      { label: "Rank", width: 7, align: "center" },
      { label: "Product Name", width: 32, align: "left" },
      { label: "Category", width: 18, align: "left" },
      { label: "Qty Sold", width: 11, align: "right" },
      { label: "Sales (₹)", width: 18, align: "right" },
      { label: "Share %", width: 11, align: "right" },
      { label: "Cost (₹)", width: 15, align: "right" },
      { label: "Profit / Loss", width: 16, align: "right" },
      { label: "Margin %", width: 11, align: "right" },
    ];
    const headerRow = 5;
    const sh = wb.addSheet(
      "Product Sales & Profit",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Product Sales & Profitability",
        periodText,
        orientation: "landscape",
        fitToHeight: 0,
        tabColor: "6D28D9",
        printTitlesRows: [headerRow, headerRow],
      })
    );
    sh.setWidths(cols.map((c) => c.width));
    let r = drawBanner(sh, cols.length, {
      shop,
      title: "PRODUCT SALES & PROFIT RANKING",
      subtitle: `${productSales.length} items sold`,
      periodText,
      generatedText,
    });

    drawTableHeader(sh, r, cols);
    sh.setFreeze(r, 0);
    const hdrRow = r;
    r++;
    const dataStart = r;

    if (!productSales.length) {
      sh.setRowHeight(r, 24);
      sh.merge(r, 0, r, cols.length - 1, "No product sales recorded in this period.", st.emptyNote);
    } else {
      const totSales = productSales.reduce((a, x) => a + num(x.sales), 0);
      const totRow = dataStart + productSales.length;
      productSales.forEach((ps, idx) => {
        const z = idx % 2 === 1;
        sh.setRowHeight(r, 19);
        sh.setCell(r, 0, idx + 1, st.data(z, { align: "center", bold: idx < 3, color: idx < 3 ? C.navy : C.muted }));
        sh.setCell(r, 1, ps.name, st.data(z, { bold: idx < 5 }));
        sh.setCell(r, 2, ps.category || "—", st.data(z, { color: C.slateMid }));
        sh.setCell(r, 3, ps.quantity, st.data(z, { align: "right", numFmt: FMT.qty }));
        sh.setCell(r, 4, num(ps.sales), st.data(z, { align: "right", numFmt: FMT.inr, bold: true }));
        sh.setCell(r, 5, { formula: `IF($E$${totRow}=0,0,E${r}/$E$${totRow})`, value: totSales ? num(ps.sales) / totSales : 0 }, st.data(z, { align: "right", numFmt: FMT.pct }));
        sh.setCell(r, 6, ps.cost !== null ? num(ps.cost) : "—", st.data(z, { align: "right", numFmt: ps.cost !== null ? FMT.inr : undefined, color: ps.cost !== null ? C.text : C.muted }));
        sh.setCell(r, 7, ps.profit !== null ? num(ps.profit) : "—", st.data(z, { align: "right", numFmt: ps.profit !== null ? FMT.inr : undefined, bold: ps.profit !== null, color: ps.profit === null ? C.muted : ps.profit < 0 ? C.redText : C.greenText }));
        sh.setCell(r, 8, ps.marginPct !== null ? ps.marginPct : "—", st.data(z, { align: "right", numFmt: ps.marginPct !== null ? FMT.pct : undefined, color: ps.marginPct === null ? C.muted : ps.marginPct < 0 ? C.redText : C.text }));
        r++;
      });
      const dataEnd = r - 1;
      sh.setAutoFilter(hdrRow, 0, dataEnd, cols.length - 1);
      sh.addDataBar(dataStart, 4, dataEnd, 4, "7C3AED");

      const totQty = productSales.reduce((a, x) => a + Number(x.quantity || 0), 0);
      const totCost = productSales.reduce((a, x) => a + (x.cost !== null ? num(x.cost) : 0), 0);
      const totProfit = productSales.reduce((a, x) => a + (x.profit !== null ? num(x.profit) : 0), 0);

      sh.setRowHeight(r, 23);
      sh.merge(r, 0, r, 2, "TOTAL", st.total({ align: "right" }));
      sh.setCell(r, 3, { formula: `SUM(D${dataStart}:D${dataEnd})`, value: totQty }, st.total({ align: "right", numFmt: FMT.qty }));
      sh.setCell(r, 4, { formula: `SUM(E${dataStart}:E${dataEnd})`, value: totSales }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 5, 1, st.total({ align: "right", numFmt: FMT.pct }));
      sh.setCell(r, 6, { formula: `SUM(G${dataStart}:G${dataEnd})`, value: totCost }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 7, { formula: `SUM(H${dataStart}:H${dataEnd})`, value: totProfit }, st.total({ align: "right", numFmt: FMT.inr, color: totProfit < 0 ? C.redText : C.greenText }));
      sh.setCell(r, 8, "", st.total());
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 8. CUSTOMERS (Complete Customer Directory)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const cols = [
      { label: "#", width: 5, align: "center" },
      { label: "Customer Name", width: 24, align: "left" },
      { label: "Phone", width: 15, align: "left" },
      { label: "Email", width: 24, align: "left" },
      { label: "Channel", width: 12, align: "center" },
      { label: "Type", width: 11, align: "center" },
      { label: "GSTIN", width: 17, align: "left" },
      { label: "Orders", width: 9, align: "right" },
      { label: "Lifetime Sales", width: 15, align: "right" },
      { label: "Period Sales", width: 14, align: "right" },
      { label: "Udhaar Due", width: 14, align: "right" },
      { label: "Joined", width: 13, align: "left" },
      { label: "Status", width: 10, align: "center" },
    ];
    const headerRow = 5;
    const sh = wb.addSheet(
      "Customers",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Customer Directory",
        periodText,
        orientation: "landscape",
        fitToHeight: 0,
        tabColor: "059669",
        printTitlesRows: [headerRow, headerRow],
      })
    );
    sh.setWidths(cols.map((c) => c.width));
    let r = drawBanner(sh, cols.length, {
      shop,
      title: "CUSTOMER DIRECTORY",
      subtitle: `${customers.length} customers`,
      periodText,
      generatedText,
    });

    drawTableHeader(sh, r, cols);
    sh.setFreeze(r, 0);
    const hdrRow = r;
    r++;
    const dataStart = r;

    if (!customers.length) {
      sh.setRowHeight(r, 24);
      sh.merge(r, 0, r, cols.length - 1, "No customers found.", st.emptyNote);
    } else {
      customers.forEach((cust, idx) => {
        const z = idx % 2 === 1;
        sh.setRowHeight(r, 19);
        sh.setCell(r, 0, idx + 1, st.data(z, { align: "center", color: C.muted }));
        sh.setCell(r, 1, cust.name, st.data(z, { bold: true }));
        sh.setCell(r, 2, cust.phone || "—", st.data(z, { color: C.slateMid }));
        sh.setCell(r, 3, cust.email || "—", st.data(z, { color: C.slateMid, size: 9 }));
        sh.setCell(r, 4, channelLabel(cust.platform), st.data(z, { align: "center", color: C.slateMid }));
        sh.setCell(r, 5, cap(cust.priceType), st.data(z, { align: "center", color: cust.priceType === "wholesale" ? C.purpleText : C.slateMid }));
        sh.setCell(r, 6, cust.gstin || "", st.data(z, { size: 8.5, color: C.slateMid }));
        sh.setCell(r, 7, cust.totalOrders, st.data(z, { align: "right", numFmt: FMT.int }));
        sh.setCell(r, 8, cust.totalSpent, st.data(z, { align: "right", numFmt: FMT.inr }));
        sh.setCell(r, 9, cust.periodSales, st.data(z, { align: "right", numFmt: FMT.inr, bold: cust.periodSales > 0 }));
        sh.setCell(r, 10, cust.udhaarDue, st.data(z, { align: "right", numFmt: FMT.inr, bold: cust.udhaarDue > 0, color: cust.udhaarDue > 0 ? C.amberText : C.muted }));
        sh.setCell(r, 11, toExcelDate(cust.joinedAt) ?? cust.joinedAt, st.data(z, { numFmt: FMT.date, color: C.slateMid }));
        sh.setCell(r, 12, cust.isBlocked ? "Blocked" : "Active", st.badge(cust.isBlocked ? "red" : "green"));
        r++;
      });
      const dataEnd = r - 1;
      sh.setAutoFilter(hdrRow, 0, dataEnd, cols.length - 1);

      sh.setRowHeight(r, 23);
      sh.merge(r, 0, r, 6, "TOTAL", st.total({ align: "right" }));
      sh.setCell(r, 7, { formula: `SUM(H${dataStart}:H${dataEnd})`, value: customers.reduce((a, x) => a + x.totalOrders, 0) }, st.total({ align: "right", numFmt: FMT.int }));
      sh.setCell(r, 8, { formula: `SUM(I${dataStart}:I${dataEnd})`, value: customers.reduce((a, x) => a + x.totalSpent, 0) }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 9, { formula: `SUM(J${dataStart}:J${dataEnd})`, value: customers.reduce((a, x) => a + x.periodSales, 0) }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 10, { formula: `SUM(K${dataStart}:K${dataEnd})`, value: customers.reduce((a, x) => a + x.udhaarDue, 0) }, st.total({ align: "right", numFmt: FMT.inr, color: C.amberText }));
      sh.merge(r, 11, r, 12, `${customers.length} customers`, st.total({ align: "center" }));
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 9. UDHAAR / RECEIVABLES (Today's Pending Customer Balances)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const cols = [
      { label: "#", width: 6, align: "center" },
      { label: "Customer Name", width: 28, align: "left" },
      { label: "Phone", width: 16, align: "left" },
      { label: "Open Bills", width: 12, align: "right" },
      { label: "Oldest Due Date", width: 16, align: "left" },
      { label: "Days Pending", width: 14, align: "right" },
      { label: "Amount Owed (₹)", width: 18, align: "right" },
      { label: "Share %", width: 12, align: "right" },
    ];
    const headerRow = 5;
    const sh = wb.addSheet(
      "Udhaar",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Udhaar (Customer Receivables)",
        periodText,
        orientation: "portrait",
        fitToHeight: 0,
        tabColor: "D97706",
        printTitlesRows: [headerRow, headerRow],
      })
    );
    sh.setWidths(cols.map((c) => c.width));
    let r = drawBanner(sh, cols.length, {
      shop,
      title: "UDHAAR RECEIVABLES (AS OF TODAY)",
      subtitle: `${udhaarRows.length} customer(s) owe money`,
      periodText,
      generatedText,
    });

    drawTableHeader(sh, r, cols);
    sh.setFreeze(r, 0);
    const hdrRow = r;
    r++;
    const dataStart = r;

    if (!udhaarRows.length) {
      sh.setRowHeight(r, 24);
      sh.merge(r, 0, r, cols.length - 1, "No pending customer udhaar balances today.", st.emptyNote);
    } else {
      const totDue = udhaarRows.reduce((a, x) => a + num(x.due), 0);
      const totRow = dataStart + udhaarRows.length;
      udhaarRows.forEach((u, idx) => {
        const z = idx % 2 === 1;
        const days = daysBetween(u.oldest);
        sh.setRowHeight(r, 19);
        sh.setCell(r, 0, idx + 1, st.data(z, { align: "center", color: C.muted }));
        sh.setCell(r, 1, u.name, st.data(z, { bold: true }));
        sh.setCell(r, 2, u.phone || "—", st.data(z, { color: C.slateMid }));
        sh.setCell(r, 3, u.bills !== "" ? Number(u.bills) : "—", st.data(z, { align: "right", numFmt: u.bills !== "" ? FMT.int : undefined }));
        sh.setCell(r, 4, u.oldest ? (toExcelDate(u.oldest) ?? u.oldest) : "—", st.data(z, { numFmt: u.oldest ? FMT.date : undefined }));
        sh.setCell(r, 5, days !== null ? days : "—", st.data(z, { align: "right", numFmt: days !== null ? FMT.int : undefined, color: days !== null && days >= 60 ? C.redText : days !== null && days >= 30 ? C.amberText : C.text, bold: days !== null && days >= 30 }));
        sh.setCell(r, 6, num(u.due), st.data(z, { align: "right", numFmt: FMT.inr, bold: true, color: C.amberText }));
        sh.setCell(r, 7, { formula: `IF($G$${totRow}=0,0,G${r}/$G$${totRow})`, value: totDue ? num(u.due) / totDue : 0 }, st.data(z, { align: "right", numFmt: FMT.pct }));
        r++;
      });
      const dataEnd = r - 1;
      sh.setAutoFilter(hdrRow, 0, dataEnd, cols.length - 1);
      sh.addDataBar(dataStart, 6, dataEnd, 6, "D97706");

      sh.setRowHeight(r, 23);
      sh.merge(r, 0, r, 5, "TOTAL RECEIVABLE (UDHAAR)", st.total({ align: "right" }));
      sh.setCell(r, 6, { formula: `SUM(G${dataStart}:G${dataEnd})`, value: totDue }, st.total({ align: "right", numFmt: FMT.inr, color: C.amberText }));
      sh.setCell(r, 7, 1, st.total({ align: "right", numFmt: FMT.pct }));
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 10. SUPPLIERS & PURCHASES
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const cols = [
      { label: "#", width: 5, align: "center" },
      { label: "Supplier Name", width: 28, align: "left" },
      { label: "Phone", width: 15, align: "left" },
      { label: "GSTIN", width: 18, align: "left" },
      { label: "Bills", width: 9, align: "right" },
      { label: "Total Purchased", width: 16, align: "right" },
      { label: "Amount Due (₹)", width: 16, align: "right" },
      { label: "Last Purchase", width: 14, align: "left" },
      { label: "Status", width: 11, align: "center" },
    ];
    const sh = wb.addSheet(
      "Suppliers & Purchases",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Suppliers & Purchase Bills",
        periodText,
        orientation: "landscape",
        fitToHeight: 0,
        tabColor: "B45309",
      })
    );
    sh.setWidths(cols.map((c) => c.width));
    let r = drawBanner(sh, cols.length, {
      shop,
      title: "SUPPLIERS & PURCHASE BILLS",
      subtitle: `${suppliers.length} suppliers · ${purchases.length} bills in period`,
      periodText,
      generatedText,
    });

    // Section A: All Suppliers
    sh.setRowHeight(r, 22);
    sh.merge(r, 0, r, cols.length - 1, "  A. ALL SUPPLIERS (CURRENT PAYABLE BALANCES)", st.sectionBar());
    r++;
    drawTableHeader(sh, r, cols);
    sh.setFreeze(r, 0);
    r++;
    const supStart = r;
    if (!suppliers.length) {
      sh.setRowHeight(r, 24);
      sh.merge(r, 0, r, cols.length - 1, "No suppliers recorded yet.", st.emptyNote);
      r++;
    } else {
      suppliers.forEach((sup, idx) => {
        const z = idx % 2 === 1;
        sh.setRowHeight(r, 19);
        sh.setCell(r, 0, idx + 1, st.data(z, { align: "center", color: C.muted }));
        sh.setCell(r, 1, sup.name, st.data(z, { bold: true }));
        sh.setCell(r, 2, sup.phone || "—", st.data(z, { color: C.slateMid }));
        sh.setCell(r, 3, sup.gstin || "", st.data(z, { size: 8.5, color: C.slateMid }));
        sh.setCell(r, 4, sup.billCount !== "" ? Number(sup.billCount) : "—", st.data(z, { align: "right", numFmt: sup.billCount !== "" ? FMT.int : undefined }));
        sh.setCell(r, 5, sup.totalPurchased !== null ? num(sup.totalPurchased) : "—", st.data(z, { align: "right", numFmt: sup.totalPurchased !== null ? FMT.inr : undefined }));
        sh.setCell(r, 6, num(sup.payable), st.data(z, { align: "right", numFmt: FMT.inr, bold: sup.payable > 0, color: sup.payable > 0 ? C.redText : C.muted }));
        sh.setCell(r, 7, sup.lastPurchaseAt ? (toExcelDate(sup.lastPurchaseAt) ?? sup.lastPurchaseAt) : "—", st.data(z, { numFmt: sup.lastPurchaseAt ? FMT.date : undefined, color: C.slateMid }));
        sh.setCell(r, 8, sup.payable > 0 ? "Due" : sup.active ? "Settled" : "Inactive", st.badge(sup.payable > 0 ? "amber" : sup.active ? "green" : "gray"));
        r++;
      });
      const supEnd = r - 1;
      sh.setRowHeight(r, 23);
      sh.merge(r, 0, r, 4, "TOTAL SUPPLIERS", st.total({ align: "right" }));
      sh.setCell(r, 5, { formula: `SUM(F${supStart}:F${supEnd})`, value: suppliers.reduce((a, x) => a + num(x.totalPurchased), 0) }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 6, { formula: `SUM(G${supStart}:G${supEnd})`, value: suppliers.reduce((a, x) => a + num(x.payable), 0) }, st.total({ align: "right", numFmt: FMT.inr, color: C.redText }));
      sh.merge(r, 7, r, 8, `${suppliers.length} suppliers`, st.total({ align: "center" }));
      r++;
    }

    // Section B: Purchase Bills in Period
    sh.setRowHeight(r, 12);
    r++;
    sh.setRowHeight(r, 22);
    sh.merge(r, 0, r, cols.length - 1, "  B. PURCHASE BILLS IN SELECTED PERIOD", st.sectionBar());
    r++;
    drawTableHeader(sh, r, [
      { label: "#", align: "center" },
      { label: "Purchase No.", align: "left" },
      { label: "Bill Date", align: "left" },
      { label: "Supplier", align: "left" },
      { label: "Items", align: "right" },
      { label: "Taxable (₹)", align: "right" },
      { label: "GST / Tax (₹)", align: "right" },
      { label: "Total (₹)", align: "right" },
      { label: "Status", align: "center" },
    ]);
    r++;
    const pbStart = r;
    if (!purchases.length) {
      sh.setRowHeight(r, 24);
      sh.merge(r, 0, r, cols.length - 1, "No confirmed purchase bills in this period.", st.emptyNote);
    } else {
      purchases.forEach((pb, idx) => {
        const z = idx % 2 === 1;
        sh.setRowHeight(r, 19);
        sh.setCell(r, 0, idx + 1, st.data(z, { align: "center", color: C.muted }));
        sh.setCell(r, 1, pb.purchaseNo || pb.billNo || "—", st.data(z, { bold: true }));
        sh.setCell(r, 2, toExcelDate(pb.date) ?? pb.date, st.data(z, { numFmt: FMT.date }));
        sh.setCell(r, 3, pb.supplierName, st.data(z));
        sh.setCell(r, 4, pb.itemCount, st.data(z, { align: "right", numFmt: FMT.int }));
        sh.setCell(r, 5, num(pb.taxable), st.data(z, { align: "right", numFmt: FMT.inr }));
        sh.setCell(r, 6, num(pb.tax), st.data(z, { align: "right", numFmt: FMT.inr }));
        sh.setCell(r, 7, num(pb.total), st.data(z, { align: "right", numFmt: FMT.inr, bold: true }));
        sh.setCell(r, 8, cap(pb.status), st.badge(pb.status === "CONFIRMED" ? "green" : "red"));
        r++;
      });
      const pbEnd = r - 1;
      sh.setRowHeight(r, 23);
      sh.merge(r, 0, r, 4, "TOTAL PURCHASES (CONFIRMED)", st.total({ align: "right" }));
      sh.setCell(r, 5, { formula: `SUMIF(I${pbStart}:I${pbEnd},"Confirmed",F${pbStart}:F${pbEnd})`, value: purchases.filter((x) => x.status === "CONFIRMED").reduce((a, x) => a + num(x.taxable), 0) }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 6, { formula: `SUMIF(I${pbStart}:I${pbEnd},"Confirmed",G${pbStart}:G${pbEnd})`, value: purchases.filter((x) => x.status === "CONFIRMED").reduce((a, x) => a + num(x.tax), 0) }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 7, { formula: `SUMIF(I${pbStart}:I${pbEnd},"Confirmed",H${pbStart}:H${pbEnd})`, value: purchases.filter((x) => x.status === "CONFIRMED").reduce((a, x) => a + num(x.total), 0) }, st.total({ align: "right", numFmt: FMT.inr }));
      sh.setCell(r, 8, "", st.total());
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 11. EXPENSES (Category Summary + Full Register)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const cols = [
      { label: "#", width: 5, align: "center" },
      { label: "Date", width: 14, align: "left" },
      { label: "Category", width: 24, align: "left" },
      { label: "Method", width: 13, align: "center" },
      { label: "Note / Description", width: 34, align: "left" },
      { label: "Source", width: 13, align: "center" },
      { label: "Amount (₹)", width: 17, align: "right" },
    ];
    const sh = wb.addSheet(
      "Expenses",
      sheetPrintOpts({
        shopName: shop.name,
        sheetTitle: "Expenses Report",
        periodText,
        orientation: "portrait",
        fitToHeight: 0,
        tabColor: "DC2626",
      })
    );
    sh.setWidths(cols.map((c) => c.width));
    let r = drawBanner(sh, cols.length, {
      shop,
      title: "OPERATING EXPENSES REPORT",
      subtitle: `${expenses.length} entries`,
      periodText,
      generatedText,
    });

    // Category summary mini-table
    const byCat = b.expenses?.byCategory || [];
    sh.setRowHeight(r, 22);
    sh.merge(r, 0, r, cols.length - 1, "  A. EXPENSE SUMMARY BY CATEGORY", st.sectionBar());
    r++;
    sh.setRowHeight(r, 22);
    sh.merge(r, 0, r, 3, "Category", st.header("left"));
    sh.setCell(r, 4, "Entries", st.header("right"));
    sh.setCell(r, 5, "Share %", st.header("right"));
    sh.setCell(r, 6, "Total (₹)", st.header("right"));
    r++;
    const catStart = r;
    if (!byCat.length) {
      sh.setRowHeight(r, 22);
      sh.merge(r, 0, r, cols.length - 1, "No expenses recorded in this period.", st.emptyNote);
      r++;
    } else {
      const catTot = byCat.reduce((a, x) => a + num(x.total), 0);
      const catTotRow = catStart + byCat.length;
      byCat.forEach((cat, idx) => {
        const z = idx % 2 === 1;
        sh.setRowHeight(r, 19);
        sh.merge(r, 0, r, 3, cat.label || cat.category, st.data(z, { bold: true }));
        sh.setCell(r, 4, Number(cat.count || 0), st.data(z, { align: "right", numFmt: FMT.int }));
        sh.setCell(r, 5, { formula: `IF($G$${catTotRow}=0,0,G${r}/$G$${catTotRow})`, value: catTot ? num(cat.total) / catTot : 0 }, st.data(z, { align: "right", numFmt: FMT.pct }));
        sh.setCell(r, 6, num(cat.total), st.data(z, { align: "right", numFmt: FMT.inr, bold: true }));
        r++;
      });
      const catEnd = r - 1;
      sh.setRowHeight(r, 22);
      sh.merge(r, 0, r, 3, "TOTAL BY CATEGORY", st.total({ align: "right" }));
      sh.setCell(r, 4, { formula: `SUM(E${catStart}:E${catEnd})`, value: byCat.reduce((a, x) => a + Number(x.count || 0), 0) }, st.total({ align: "right", numFmt: FMT.int }));
      sh.setCell(r, 5, 1, st.total({ align: "right", numFmt: FMT.pct }));
      sh.setCell(r, 6, { formula: `SUM(G${catStart}:G${catEnd})`, value: catTot }, st.total({ align: "right", numFmt: FMT.inr }));
      r++;
    }

    sh.setRowHeight(r, 12);
    r++;

    // Full expense register
    sh.setRowHeight(r, 22);
    sh.merge(r, 0, r, cols.length - 1, "  B. ALL EXPENSE ENTRIES (SELECTED PERIOD)", st.sectionBar());
    r++;
    drawTableHeader(sh, r, cols);
    const hdrRow = r;
    r++;
    const expStart = r;
    if (!expenses.length) {
      sh.setRowHeight(r, 22);
      sh.merge(r, 0, r, cols.length - 1, "No individual expense entries found for this period.", st.emptyNote);
    } else {
      expenses.forEach((e, idx) => {
        const z = idx % 2 === 1;
        sh.setRowHeight(r, 19);
        sh.setCell(r, 0, idx + 1, st.data(z, { align: "center", color: C.muted }));
        sh.setCell(r, 1, toExcelDate(e.date) ?? e.date, st.data(z, { numFmt: FMT.date }));
        sh.setCell(r, 2, e.categoryLabel, st.data(z, { bold: true }));
        sh.setCell(r, 3, methodLabel(e.method), st.data(z, { align: "center", color: C.slateMid }));
        sh.setCell(r, 4, e.note || "—", st.data(z, { wrap: true, color: e.note ? C.text : C.muted }));
        sh.setCell(r, 5, cap(e.source), st.data(z, { align: "center", color: C.slateMid }));
        sh.setCell(r, 6, num(e.amount), st.data(z, { align: "right", numFmt: FMT.inr, bold: true, color: C.redText }));
        r++;
      });
      const expEnd = r - 1;
      sh.setAutoFilter(hdrRow, 0, expEnd, cols.length - 1);
      sh.setRowHeight(r, 23);
      sh.merge(r, 0, r, 5, "TOTAL EXPENSES", st.total({ align: "right" }));
      sh.setCell(r, 6, { formula: `SUM(G${expStart}:G${expEnd})`, value: expenses.reduce((a, x) => a + num(x.amount), 0) }, st.total({ align: "right", numFmt: FMT.inr, color: C.redText }));
    }
  }

  return wb.toBuffer();
}

module.exports = { buildReportWorkbook };
