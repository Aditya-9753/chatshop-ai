const zlib = require("zlib");

// Lightweight, zero-dependency ECMA-376 OpenXML (.xlsx) workbook builder.
// Built because SheetJS CE ignores cell styles, borders, fills, number formats,
// repeating print titles, freeze panes, headers/footers, tab colors, and data bars.

// ─── CRC-32 & Minimal ZIP Writer (UTF-8, DEFLATE) ────────────────────────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Fixed DOS timestamp (2026-01-01 00:00:00) isn't required; compute current date/time
  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((now.getFullYear() - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
    const crc = crc32(raw);
    const compressed = zlib.deflateRawSync(raw, { level: 6 });

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header signature
    local.writeUInt16LE(20, 4); // version needed to extract (2.0)
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(8, 8); // compression method: DEFLATE
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra length
    localParts.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // central file header signature
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8 flag
    central.writeUInt16LE(8, 10); // DEFLATE
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra length
    central.writeUInt16LE(0, 32); // comment length
    central.writeUInt16LE(0, 34); // disk number
    central.writeUInt16LE(0, 36); // internal file attrs
    central.writeUInt32LE(0, 38); // external file attrs
    central.writeUInt32LE(offset, 42); // relative offset of local header
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

// ─── XML & Excel Coordinate Helpers ──────────────────────────────────────────

// Remove illegal XML 1.0 control characters
const stripCtrl = (s) => String(s ?? "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");

function escXml(val) {
  return stripCtrl(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLetter(index0) {
  let n = index0 + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function cellRef(r1, c0) {
  return `${colLetter(c0)}${r1}`;
}

function rangeRef(r1Start, c0Start, r1End, c0End) {
  return `${cellRef(r1Start, c0Start)}:${cellRef(r1End, c0End)}`;
}

function argb(hex) {
  if (!hex) return null;
  const clean = String(hex).replace(/^#/, "").toUpperCase();
  if (clean.length === 6) return `FF${clean}`;
  if (clean.length === 8) return clean;
  return null;
}

function quoteSheetName(name) {
  return `'${String(name).replace(/'/g, "''")}'`;
}

function sanitizeSheetName(name, usedLower) {
  let base = stripCtrl(name)
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^'+|'+$/g, "");
  if (!base) base = "Sheet";
  base = base.slice(0, 31).trim();
  let candidate = base;
  let i = 2;
  while (usedLower.has(candidate.toLowerCase())) {
    const suffix = ` ${i}`;
    candidate = base.slice(0, 31 - suffix.length).trim() + suffix;
    i++;
  }
  usedLower.add(candidate.toLowerCase());
  return candidate;
}

// Convert JS Date or ISO date string (YYYY-MM-DD) to Excel serial number
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86400000;

function toExcelDate(input) {
  if (input === null || input === undefined || input === "") return null;
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    const [y, m, d] = input.trim().split("-").map(Number);
    return (Date.UTC(y, m - 1, d) - EXCEL_EPOCH_MS) / DAY_MS;
  }
  const dt = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(dt.getTime())) return null;
  return (dt.getTime() - EXCEL_EPOCH_MS) / DAY_MS;
}

// ─── Style Registry (deduplicates fonts/fills/borders/numFmts/xfs) ───────────

class StyleRegistry {
  constructor() {
    this.numFmts = [];
    this.numFmtMap = new Map();
    this.nextNumFmtId = 164;

    this.fonts = [];
    this.fontMap = new Map();
    this.fills = [
      '<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>',
    ];
    this.fillMap = new Map([["none", 0], ["gray125", 1]]);
    this.borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
    this.borderMap = new Map([["{}", 0]]);
    this.xfs = [];
    this.xfMap = new Map();

    // Index 0 defaults (required by ECMA-376)
    this.getFont({});
    this.getXf({});
  }

  getNumFmtId(code) {
    if (!code || code === "General") return 0;
    if (this.numFmtMap.has(code)) return this.numFmtMap.get(code);
    const id = this.nextNumFmtId++;
    this.numFmtMap.set(code, id);
    this.numFmts.push(`<numFmt numFmtId="${id}" formatCode="${escXml(code)}"/>`);
    return id;
  }

  getFont(spec = {}) {
    const name = spec.name || "Calibri";
    const size = spec.size || 10;
    const bold = Boolean(spec.bold);
    const italic = Boolean(spec.italic);
    const underline = Boolean(spec.underline);
    const color = argb(spec.color) || "FF1F2937";
    const key = JSON.stringify([name, size, bold, italic, underline, color]);
    if (this.fontMap.has(key)) return this.fontMap.get(key);

    const parts = [];
    if (bold) parts.push("<b/>");
    if (italic) parts.push("<i/>");
    if (underline) parts.push("<u/>");
    parts.push(`<sz val="${size}"/>`);
    parts.push(`<color rgb="${color}"/>`);
    parts.push(`<name val="${escXml(name)}"/>`);
    parts.push('<family val="2"/>');
    const idx = this.fonts.length;
    this.fonts.push(`<font>${parts.join("")}</font>`);
    this.fontMap.set(key, idx);
    return idx;
  }

  getFill(colorHex) {
    if (!colorHex) return 0;
    const c = argb(colorHex);
    if (!c) return 0;
    if (this.fillMap.has(c)) return this.fillMap.get(c);
    const idx = this.fills.length;
    this.fills.push(`<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`);
    this.fillMap.set(c, idx);
    return idx;
  }

  getBorder(spec = {}) {
    const key = JSON.stringify(spec || {});
    if (this.borderMap.has(key)) return this.borderMap.get(key);
    const sideXml = (tag, def) => {
      if (!def) return `<${tag}/>`;
      const style = def.style || "thin";
      const color = argb(def.color) || "FFD1D5DB";
      return `<${tag} style="${style}"><color rgb="${color}"/></${tag}>`;
    };
    const xml = `<border>${sideXml("left", spec.left)}${sideXml("right", spec.right)}${sideXml("top", spec.top)}${sideXml("bottom", spec.bottom)}<diagonal/></border>`;
    const idx = this.borders.length;
    this.borders.push(xml);
    this.borderMap.set(key, idx);
    return idx;
  }

  getXf(spec = {}) {
    const numFmtId = this.getNumFmtId(spec.numFmt);
    const fontId = this.getFont(spec.font || {});
    const fillId = this.getFill(spec.fill);
    const borderId = this.getBorder(spec.border);
    const hAlign = spec.align || null;
    const vAlign = spec.vAlign || "center";
    const wrap = Boolean(spec.wrap);
    const indent = spec.indent ? Number(spec.indent) : 0;

    const key = JSON.stringify([numFmtId, fontId, fillId, borderId, hAlign, vAlign, wrap, indent]);
    if (this.xfMap.has(key)) return this.xfMap.get(key);

    const attrs = [
      `numFmtId="${numFmtId}"`,
      `fontId="${fontId}"`,
      `fillId="${fillId}"`,
      `borderId="${borderId}"`,
      'xfId="0"',
    ];
    if (numFmtId > 0) attrs.push('applyNumberFormat="1"');
    if (fontId > 0) attrs.push('applyFont="1"');
    if (fillId > 0) attrs.push('applyFill="1"');
    if (borderId > 0) attrs.push('applyBorder="1"');
    attrs.push('applyAlignment="1"');

    const alignAttrs = [];
    if (hAlign) alignAttrs.push(`horizontal="${hAlign}"`);
    if (vAlign) alignAttrs.push(`vertical="${vAlign}"`);
    if (wrap) alignAttrs.push('wrapText="1"');
    if (indent > 0) alignAttrs.push(`indent="${indent}"`);

    const idx = this.xfs.length;
    this.xfs.push(`<xf ${attrs.join(" ")}><alignment ${alignAttrs.join(" ")}/></xf>`);
    this.xfMap.set(key, idx);
    return idx;
  }

  toXml() {
    const numFmtsXml = this.numFmts.length
      ? `<numFmts count="${this.numFmts.length}">${this.numFmts.join("")}</numFmts>`
      : "";
    return [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      numFmtsXml,
      `<fonts count="${this.fonts.length}">${this.fonts.join("")}</fonts>`,
      `<fills count="${this.fills.length}">${this.fills.join("")}</fills>`,
      `<borders count="${this.borders.length}">${this.borders.join("")}</borders>`,
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
      `<cellXfs count="${this.xfs.length}">${this.xfs.join("")}</cellXfs>`,
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
      "</styleSheet>",
    ].join("");
  }
}

// ─── Worksheet Builder ───────────────────────────────────────────────────────

class Worksheet {
  constructor(workbook, name, options = {}) {
    this.wb = workbook;
    this.name = name;
    this.tabColor = options.tabColor || null;
    this.showGridLines = options.showGridLines !== undefined ? Boolean(options.showGridLines) : true;
    this.cols = []; // array of widths
    this.rows = new Map(); // r1 -> { height, cells: Map(c0 -> cellObj) }
    this.merges = []; // [{ r1, c0, r2, c2 }]
    this.autoFilter = null; // { r1, c0, r2, c2 }
    this.freeze = null; // { row, col } (number of rows above / cols left to freeze)
    this.dataBars = []; // [{ sqref, color }]
    this.maxRow = 0;
    this.maxCol = 0;

    // Print configuration
    this.orientation = options.orientation || "landscape";
    this.paperSize = options.paperSize || 9; // 9 = A4
    this.fitToWidth = options.fitToWidth !== undefined ? options.fitToWidth : 1;
    this.fitToHeight = options.fitToHeight !== undefined ? options.fitToHeight : 0; // 0 = auto vertical pages
    this.margins = {
      left: 0.3,
      right: 0.3,
      top: 0.5,
      bottom: 0.45,
      header: 0.2,
      footer: 0.2,
      ...(options.margins || {}),
    };
    this.headerLeft = options.headerLeft || "";
    this.headerCenter = options.headerCenter || "";
    this.headerRight = options.headerRight || "";
    this.footerLeft = options.footerLeft || "";
    this.footerCenter = options.footerCenter || "Page &P of &N";
    this.footerRight = options.footerRight || "";
    this.printArea = null; // { r1, c0, r2, c2 } or auto
    this.printTitlesRows = options.printTitlesRows || null; // [startRow1, endRow1]
    this.horizontalCentered = options.horizontalCentered !== undefined ? Boolean(options.horizontalCentered) : true;
  }

  setWidths(widths) {
    this.cols = widths.map((w) => Math.max(4, Number(w) || 12));
    return this;
  }

  ensureRow(r1) {
    if (!this.rows.has(r1)) {
      this.rows.set(r1, { height: null, cells: new Map() });
    }
    if (r1 > this.maxRow) this.maxRow = r1;
    return this.rows.get(r1);
  }

  setRowHeight(r1, height) {
    this.ensureRow(r1).height = height;
    return this;
  }

  setCell(r1, c0, value, style = null) {
    const row = this.ensureRow(r1);
    if (c0 + 1 > this.maxCol) this.maxCol = c0 + 1;
    const xf = style ? this.wb.styles.getXf(style) : 0;

    if (value && typeof value === "object" && "formula" in value) {
      row.cells.set(c0, { type: "formula", formula: value.formula, value: value.value, xf });
    } else if (value === null || value === undefined || value === "") {
      row.cells.set(c0, { type: "blank", xf });
    } else if (typeof value === "number") {
      if (Number.isFinite(value)) {
        row.cells.set(c0, { type: "number", value, xf });
      } else {
        row.cells.set(c0, { type: "blank", xf });
      }
    } else if (typeof value === "boolean") {
      row.cells.set(c0, { type: "bool", value: value ? 1 : 0, xf });
    } else if (value instanceof Date) {
      const serial = toExcelDate(value);
      row.cells.set(c0, serial !== null ? { type: "number", value: serial, xf } : { type: "blank", xf });
    } else {
      row.cells.set(c0, { type: "string", value: String(value), xf });
    }
    return this;
  }

  merge(r1, c0, r2, c2, value, style) {
    this.merges.push({ r1, c0, r2, c2 });
    const baseBorder = style?.border || null;
    for (let r = r1; r <= r2; r++) {
      for (let c = c0; c <= c2; c++) {
        let cellStyle = style;
        if (baseBorder && (r1 !== r2 || c0 !== c2)) {
          cellStyle = {
            ...style,
            border: {
              ...(r === r1 && baseBorder.top ? { top: baseBorder.top } : {}),
              ...(r === r2 && baseBorder.bottom ? { bottom: baseBorder.bottom } : {}),
              ...(c === c0 && baseBorder.left ? { left: baseBorder.left } : {}),
              ...(c === c2 && baseBorder.right ? { right: baseBorder.right } : {}),
            },
          };
        }
        if (r === r1 && c === c0) {
          this.setCell(r, c, value, cellStyle);
        } else {
          this.setCell(r, c, "", cellStyle);
        }
      }
    }
    return this;
  }

  setAutoFilter(r1, c0, r2, c2) {
    this.autoFilter = { r1, c0, r2, c2 };
    return this;
  }

  setFreeze(rowsAbove = 0, colsLeft = 0) {
    this.freeze = { row: rowsAbove, col: colsLeft };
    return this;
  }

  addDataBar(r1, c0, r2, c2, color = "4F46E5") {
    if (r2 >= r1) {
      this.dataBars.push({ sqref: rangeRef(r1, c0, r2, c2), color: argb(color) || "FF4F46E5" });
    }
    return this;
  }

  setPrintArea(r1, c0, r2, c2) {
    this.printArea = { r1, c0, r2, c2 };
    return this;
  }

  setPrintTitlesRows(startRow1, endRow1) {
    this.printTitlesRows = [startRow1, endRow1];
    return this;
  }

  getResolvedPrintArea() {
    if (this.printArea) return this.printArea;
    const endCol = Math.max(0, (this.cols.length ? this.cols.length : this.maxCol) - 1);
    const endRow = Math.max(1, this.maxRow);
    return { r1: 1, c0: 0, r2: endRow, c2: endCol };
  }

  toXml() {
    const dimEnd = cellRef(Math.max(1, this.maxRow), Math.max(0, Math.max(this.maxCol, this.cols.length) - 1));
    const tabColorXml = this.tabColor ? `<tabColor rgb="${argb(this.tabColor)}"/>` : "";
    const sheetPrXml = `<sheetPr>${tabColorXml}<pageSetUpPr fitToPage="1"/></sheetPr>`;

    let viewInner = "";
    if (this.freeze && (this.freeze.row > 0 || this.freeze.col > 0)) {
      const ySplit = this.freeze.row;
      const xSplit = this.freeze.col;
      const topLeft = cellRef(ySplit + 1, xSplit);
      const pane = ySplit > 0 && xSplit > 0 ? "bottomRight" : ySplit > 0 ? "bottomLeft" : "topRight";
      const splitAttrs = [];
      if (xSplit > 0) splitAttrs.push(`xSplit="${xSplit}"`);
      if (ySplit > 0) splitAttrs.push(`ySplit="${ySplit}"`);
      viewInner = `<pane ${splitAttrs.join(" ")} topLeftCell="${topLeft}" activePane="${pane}" state="frozen"/><selection pane="${pane}" activeCell="${topLeft}" sqref="${topLeft}"/>`;
    }
    const sheetViewsXml = `<sheetViews><sheetView showGridLines="${this.showGridLines ? 1 : 0}" workbookViewId="0">${viewInner}</sheetView></sheetViews>`;

    const colsXml = this.cols.length
      ? `<cols>${this.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(2)}" customWidth="1"/>`).join("")}</cols>`
      : "";

    // Build rows in ascending order
    const rowNums = [...this.rows.keys()].sort((a, b) => a - b);
    const rowsXmlArr = [];
    for (const r1 of rowNums) {
      const row = this.rows.get(r1);
      const rowAttrs = [`r="${r1}"`];
      if (row.height !== null && row.height !== undefined) {
        rowAttrs.push(`ht="${Number(row.height).toFixed(1)}"`, 'customHeight="1"');
      }
      const colNums = [...row.cells.keys()].sort((a, b) => a - b);
      const cellsXmlArr = [];
      for (const c0 of colNums) {
        const cell = row.cells.get(c0);
        const ref = cellRef(r1, c0);
        const sAttr = cell.xf ? ` s="${cell.xf}"` : "";
        if (cell.type === "blank") {
          if (cell.xf) cellsXmlArr.push(`<c r="${ref}"${sAttr}/>`);
        } else if (cell.type === "number") {
          cellsXmlArr.push(`<c r="${ref}"${sAttr}><v>${cell.value}</v></c>`);
        } else if (cell.type === "bool") {
          cellsXmlArr.push(`<c r="${ref}"${sAttr} t="b"><v>${cell.value}</v></c>`);
        } else if (cell.type === "formula") {
          const cached = cell.value !== undefined && cell.value !== null && Number.isFinite(Number(cell.value))
            ? `<v>${Number(cell.value)}</v>`
            : (typeof cell.value === "string" ? `<v>${escXml(cell.value)}</v>` : "");
          const tAttr = typeof cell.value === "string" ? ' t="str"' : "";
          cellsXmlArr.push(`<c r="${ref}"${sAttr}${tAttr}><f>${escXml(cell.formula)}</f>${cached}</c>`);
        } else {
          const cleaned = stripCtrl(cell.value);
          const preserve = /^\s|\s$|\n/.test(cleaned) ? ' xml:space="preserve"' : "";
          cellsXmlArr.push(`<c r="${ref}"${sAttr} t="inlineStr"><is><t${preserve}>${escXml(cleaned)}</t></is></c>`);
        }
      }
      rowsXmlArr.push(`<row ${rowAttrs.join(" ")}>${cellsXmlArr.join("")}</row>`);
    }

    const autoFilterXml = this.autoFilter
      ? `<autoFilter ref="${rangeRef(this.autoFilter.r1, this.autoFilter.c0, this.autoFilter.r2, this.autoFilter.c2)}"/>`
      : "";

    const mergeXml = this.merges.length
      ? `<mergeCells count="${this.merges.length}">${this.merges.map((m) => `<mergeCell ref="${rangeRef(m.r1, m.c0, m.r2, m.c2)}"/>`).join("")}</mergeCells>`
      : "";

    const cfXml = this.dataBars
      .map(
        (bar, i) =>
          `<conditionalFormatting sqref="${bar.sqref}"><cfRule type="dataBar" priority="${i + 1}"><dataBar showValue="1"><cfvo type="num" val="0"/><cfvo type="max"/><color rgb="${bar.color}"/></dataBar></cfRule></conditionalFormatting>`
      )
      .join("");

    const printOptionsXml = `<printOptions horizontalCentered="${this.horizontalCentered ? 1 : 0}" gridLines="0" headings="0"/>`;
    const marginsXml = `<pageMargins left="${this.margins.left}" right="${this.margins.right}" top="${this.margins.top}" bottom="${this.margins.bottom}" header="${this.margins.header}" footer="${this.margins.footer}"/>`;
    const pageSetupXml = `<pageSetup paperSize="${this.paperSize}" orientation="${this.orientation}" fitToWidth="${this.fitToWidth}" fitToHeight="${this.fitToHeight}"/>`;

    const hdrParts = [];
    if (this.headerLeft) hdrParts.push(`&L${this.headerLeft}`);
    if (this.headerCenter) hdrParts.push(`&C${this.headerCenter}`);
    if (this.headerRight) hdrParts.push(`&R${this.headerRight}`);
    const ftrParts = [];
    if (this.footerLeft) ftrParts.push(`&L${this.footerLeft}`);
    if (this.footerCenter) ftrParts.push(`&C${this.footerCenter}`);
    if (this.footerRight) ftrParts.push(`&R${this.footerRight}`);
    const headerFooterXml =
      hdrParts.length || ftrParts.length
        ? `<headerFooter><oddHeader>${escXml(hdrParts.join(""))}</oddHeader><oddFooter>${escXml(ftrParts.join(""))}</oddFooter></headerFooter>`
        : "";

    // Strict ECMA-376 CT_Worksheet child element order
    return [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
      sheetPrXml,
      `<dimension ref="A1:${dimEnd}"/>`,
      sheetViewsXml,
      '<sheetFormatPr defaultRowHeight="18" outlineLevelRow="0" outlineLevelCol="0"/>',
      colsXml,
      `<sheetData>${rowsXmlArr.join("")}</sheetData>`,
      autoFilterXml,
      mergeXml,
      cfXml,
      printOptionsXml,
      marginsXml,
      pageSetupXml,
      headerFooterXml,
      "</worksheet>",
    ].join("");
  }
}

// ─── Workbook ────────────────────────────────────────────────────────────────

class Workbook {
  constructor(props = {}) {
    this.props = {
      title: props.title || "Business Report",
      subject: props.subject || "",
      creator: props.creator || "Converzi",
      company: props.company || "Converzi",
    };
    this.styles = new StyleRegistry();
    this.sheets = [];
    this.usedNames = new Set();
  }

  addSheet(name, options = {}) {
    const safeName = sanitizeSheetName(name, this.usedNames);
    const sheet = new Worksheet(this, safeName, options);
    this.sheets.push(sheet);
    return sheet;
  }

  toBuffer() {
    const nowIso = new Date().toISOString();
    const contentTypes = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
      ...this.sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
      "</Types>",
    ].join("");

    const rootRels = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>',
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>',
      "</Relationships>",
    ].join("");

    const wbRels = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      ...this.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`),
      `<Relationship Id="rId${this.sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
      "</Relationships>",
    ].join("");

    const definedNames = [];
    this.sheets.forEach((sheet, idx) => {
      const qn = quoteSheetName(sheet.name);
      const pa = sheet.getResolvedPrintArea();
      definedNames.push(
        `<definedName name="_xlnm.Print_Area" localSheetId="${idx}">${escXml(qn)}!$${colLetter(pa.c0)}$${pa.r1}:$${colLetter(pa.c2)}$${pa.r2}</definedName>`
      );
      if (sheet.printTitlesRows) {
        const [rStart, rEnd] = sheet.printTitlesRows;
        definedNames.push(
          `<definedName name="_xlnm.Print_Titles" localSheetId="${idx}">${escXml(qn)}!$${rStart}:$${rEnd}</definedName>`
        );
      }
    });

    const workbookXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
      '<fileVersion appName="xl" lastEdited="7" lowestEdited="7" rupBuild="27425"/>',
      '<workbookPr defaultThemeVersion="166925"/>',
      '<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="14400" activeTab="0"/></bookViews>',
      `<sheets>${this.sheets.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>`,
      definedNames.length ? `<definedNames>${definedNames.join("")}</definedNames>` : "",
      '<calcPr calcId="191029" fullCalcOnLoad="1"/>',
      "</workbook>",
    ].join("");

    const coreXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
      `<dc:title>${escXml(this.props.title)}</dc:title>`,
      `<dc:subject>${escXml(this.props.subject)}</dc:subject>`,
      `<dc:creator>${escXml(this.props.creator)}</dc:creator>`,
      `<cp:lastModifiedBy>${escXml(this.props.creator)}</cp:lastModifiedBy>`,
      `<dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>`,
      `<dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>`,
      "</cp:coreProperties>",
    ].join("");

    const appXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">',
      "<Application>Microsoft Excel</Application>",
      `<Company>${escXml(this.props.company)}</Company>`,
      `<HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>${this.sheets.length}</vt:i4></vt:variant></vt:vector></HeadingPairs>`,
      `<TitlesOfParts><vt:vector size="${this.sheets.length}" baseType="lpstr">${this.sheets.map((s) => `<vt:lpstr>${escXml(s.name)}</vt:lpstr>`).join("")}</vt:vector></TitlesOfParts>`,
      "</Properties>",
    ].join("");

    const entries = [
      { name: "[Content_Types].xml", data: contentTypes },
      { name: "_rels/.rels", data: rootRels },
      { name: "docProps/core.xml", data: coreXml },
      { name: "docProps/app.xml", data: appXml },
      { name: "xl/workbook.xml", data: workbookXml },
      { name: "xl/_rels/workbook.xml.rels", data: wbRels },
      { name: "xl/styles.xml", data: this.styles.toXml() },
      ...this.sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.toXml() })),
    ];

    return buildZip(entries);
  }
}

module.exports = {
  Workbook,
  colLetter,
  cellRef,
  rangeRef,
  toExcelDate,
};
