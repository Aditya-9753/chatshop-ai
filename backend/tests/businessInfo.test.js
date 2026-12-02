const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const request = require("supertest");
const { startApp, stopApp, registerUser } = require("./helpers");

let app;

before(async () => {
  app = await startApp("chatshop-test-invoice-settings");
});
after(stopApp);

test("shop owners can save and remove their custom invoice design", async () => {
  const { token } = await registerUser(app, { email: "invoice-settings@example.com" });
  const update = (design) =>
    request(app)
      .put("/api/users/business-info/invoice-design")
      .set("Authorization", `Bearer ${token}`)
      .field("design", JSON.stringify(design))
      .field("removeAssets", "[]");

  const saved = await update({
    layout: "custom",
    headerAlignment: "center",
    tableStyle: "striped",
    sectionSpacing: "relaxed",
    totalsAlignment: "left",
    sectionsOrder: ["terms", "customer", "items", "totals", "notes", "qrCode", "signature"],
    fontFamily: "serif",
    accentColor: "#15803d",
    headerText: "Daily Store Bill",
    terms: ["  No returns  ", "Keep this bill"],
    columns: ["item", "quantity", "amount"],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.data.invoiceSettings.customDesign.terms, ["No returns", "Keep this bill"]);
  assert.equal(saved.body.data.invoiceSettings.customDesign.layout, "custom");
  assert.equal(saved.body.data.invoiceSettings.customDesign.headerAlignment, "center");
  assert.equal(saved.body.data.invoiceSettings.customDesign.tableStyle, "striped");
  assert.deepEqual(saved.body.data.invoiceSettings.customDesign.sectionsOrder, ["terms", "customer", "items", "totals", "notes", "qrCode", "signature"]);
  assert.deepEqual(saved.body.data.invoiceSettings.customDesign.columns, ["item", "quantity", "amount"]);

  const removed = await update({ terms: [] });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.deepEqual(removed.body.data.invoiceSettings.customDesign.terms, []);
  assert.equal(removed.body.data.invoiceSettings.customDesign.layout, "custom");
});

test("invoice settings reject terms exceeding the supported limit", async () => {
  const { token } = await registerUser(app, { email: "invoice-settings-limit@example.com" });
  const response = await request(app)
    .put("/api/users/business-info/invoice-design")
    .set("Authorization", `Bearer ${token}`)
    .field("design", JSON.stringify({ terms: Array(21).fill("Term") }))
    .field("removeAssets", "[]");

  assert.equal(response.status, 400);
});

test("shop owners can upload a logo for their custom invoice", async () => {
  const { token } = await registerUser(app, { email: "invoice-logo@example.com" });
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qC8AAAAASUVORK5CYII=",
    "base64"
  );
  let uploadedPath;
  try {
    const response = await request(app)
      .put("/api/users/business-info/invoice-design")
      .set("Authorization", `Bearer ${token}`)
      .field("design", JSON.stringify({ showLogo: true }))
      .field("removeAssets", "[]")
      .attach("logo", png, { filename: "shop-logo.png", contentType: "image/png" });

    assert.equal(response.status, 200, JSON.stringify(response.body));
    uploadedPath = response.body.data.invoiceSettings.customDesign.logoPath;
    assert.match(uploadedPath, /^\/uploads\/invoice-design\/logo-[\d-]+\.png$/);

    const removed = await request(app)
      .put("/api/users/business-info/invoice-design")
      .set("Authorization", `Bearer ${token}`)
      .field("design", JSON.stringify({}))
      .field("removeAssets", JSON.stringify(["logo"]));
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(removed.body.data.invoiceSettings.customDesign.logoPath, undefined);
  } finally {
    if (uploadedPath) {
      await fs.unlink(path.join(__dirname, "..", uploadedPath.slice(1))).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }
});
