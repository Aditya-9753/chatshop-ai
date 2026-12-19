const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { AppError } = require("../emi/utils/helpers");

// Supplier bill photos and PDFs. Kept outside backend/uploads (which is
// served publicly at /uploads): they are read only through the
// authenticated GET /api/emi/purchases/:id/file. One folder per shop; the
// file name is the content hash, so the same photo is stored once.

const ROOT = () => path.resolve(process.env.PURCHASE_FILES_DIR || path.join(__dirname, "../../private/purchase-bills"));
const MAX_BYTES = () => Math.max(1, Number(process.env.PURCHASE_MAX_FILE_MB) || 10) * 1024 * 1024;

const TYPES = {
  "image/jpeg": { ext: ".jpg", magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": { ext: ".png", magic: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  "image/webp": { ext: ".webp", magic: (b) => b.slice(0, 4).toString("latin1") === "RIFF" && b.slice(8, 12).toString("latin1") === "WEBP" },
  "application/pdf": { ext: ".pdf", magic: (b) => b.slice(0, 5).toString("latin1") === "%PDF-" },
};
const ACCEPTED = Object.keys(TYPES);

// The real type from the first bytes; the name or header a client sends
// isn't trusted
function sniff(buffer) {
  return ACCEPTED.find((type) => TYPES[type].magic(buffer)) || null;
}

function check(buffer) {
  if (!buffer?.length) throw new AppError(400, "File khali hai");
  if (buffer.length > MAX_BYTES()) throw new AppError(413, `File ${Math.round(MAX_BYTES() / 1024 / 1024)} MB se badi nahi ho sakti`);
  const mimeType = sniff(buffer);
  if (!mimeType) throw new AppError(415, "Sirf photo (JPG, PNG, WebP) ya PDF");
  return mimeType;
}

const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

const fullPath = (key) => {
  const file = path.resolve(ROOT(), key);
  if (!file.startsWith(ROOT() + path.sep)) throw new AppError(400, "File path galat hai");
  return file;
};

/** Save a bill file for a shop. Returns { key, mimeType, size, sha256 }. */
async function save(tenantId, buffer, originalName) {
  const mimeType = check(buffer);
  const hash = sha256(buffer);
  const key = `${String(tenantId)}/${hash}${TYPES[mimeType].ext}`;
  const file = fullPath(key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buffer, { flag: "w" });
  return { key, mimeType, size: buffer.length, sha256: hash, originalName: originalName ? String(originalName).slice(0, 200) : undefined };
}

const read = (key) => fs.readFile(fullPath(key));

module.exports = { save, read, check, sniff, sha256, ACCEPTED, MAX_BYTES, ROOT };
