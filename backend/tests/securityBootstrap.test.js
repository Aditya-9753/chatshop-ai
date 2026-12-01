const test = require("node:test");
const assert = require("node:assert/strict");
const { adminBootstrapConfig } = require("../src/db/connection");

test("production admin bootstrap never falls back to known passwords", () => {
  assert.deepEqual(adminBootstrapConfig({ NODE_ENV: "production" }), {
    email: "",
    password: "",
    panelPassword: "",
  });
  assert.deepEqual(
    adminBootstrapConfig({
      NODE_ENV: "production",
      ADMIN_EMAIL: "owner@example.test",
      ADMIN_PASSWORD: "owner-secret",
      ADMIN_PANEL_PASSWORD: "panel-secret",
    }),
    {
      email: "owner@example.test",
      password: "owner-secret",
      panelPassword: "panel-secret",
    }
  );
});

test("non-production admin bootstrap keeps the documented local defaults", () => {
  assert.deepEqual(adminBootstrapConfig({ NODE_ENV: "development" }), {
    email: "admin@chatshopai.com",
    password: "Admin@12345",
    panelPassword: "Admin@123456",
  });
});
