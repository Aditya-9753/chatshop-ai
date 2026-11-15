const crypto = require("crypto");

// Encryption for third-party secrets kept in the database (Meta access
// tokens, the WhatsApp two-step PIN). AES-256-GCM: each value gets its own
// random IV, and the auth tag means a tampered value fails to decrypt
// instead of producing garbage.
//
// Stored format: "enc:v1:<iv b64>:<tag b64>:<ciphertext b64>"
// Values without the prefix are legacy plain text (saved before
// encryption existed); they are returned as-is and encrypted on next save.

const PREFIX = "enc:v1:";
let cachedKey = null;
let warned = false;

// TOKEN_ENCRYPTION_KEY: 32 bytes as 64 hex chars or base64. Without it the
// key is derived from JWT_SECRET so development and tests still work; set a
// dedicated key in production (rotating JWT_SECRET would otherwise make the
// stored tokens unreadable, and every channel would need reconnecting).
function key() {
  if (cachedKey) return cachedKey;
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (raw) {
    const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (buf.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64)");
    cachedKey = buf;
  } else {
    if (!process.env.JWT_SECRET) throw new Error("Set TOKEN_ENCRYPTION_KEY (or JWT_SECRET) to store channel tokens");
    if (!warned && process.env.NODE_ENV === "production") {
      console.warn("TOKEN_ENCRYPTION_KEY is not set: channel tokens are encrypted with a key derived from JWT_SECRET");
      warned = true;
    }
    cachedKey = crypto.createHash("sha256").update(`chatshop-token-key:${process.env.JWT_SECRET}`).digest();
  }
  return cachedKey;
}

const isEncrypted = (value) => typeof value === "string" && value.startsWith(PREFIX);

function encrypt(plain) {
  if (plain === undefined || plain === null || plain === "" || isEncrypted(plain)) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  return `${PREFIX}${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${data.toString("base64")}`;
}

function decrypt(stored) {
  if (!isEncrypted(stored)) return stored;
  const [iv, tag, data] = stored.slice(PREFIX.length).split(":");
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    // Wrong key or tampered value: behave like "no token" so the channel
    // shows as needing reconnection rather than crashing every request
    return "";
  }
}

// For tests: forget the cached key after changing the environment
const resetKey = () => {
  cachedKey = null;
};

module.exports = { encrypt, decrypt, isEncrypted, resetKey };
