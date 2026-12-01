/**
 * Unit Tests: User model instance methods
 * Tests changedPasswordAfter() and changedAdminPanelPasswordAfter().
 */
const User = require("../../../src/models/User.model");

describe("User.changedPasswordAfter()", () => {
  let user;

  beforeEach(async () => {
    user = new User({
      name: "Test User",
      email: `test-${Date.now()}@example.com`,
      password: "hashed",
      phone: "+919999999999",
    });
  });

  it("returns false when passwordChangedAt is not set", () => {
    // iat = now in seconds
    const iat = Math.floor(Date.now() / 1000);
    expect(user.changedPasswordAfter(iat)).toBe(false);
  });

  it("returns false when password was changed BEFORE the token was issued", () => {
    // Password changed 10 minutes ago
    user.passwordChangedAt = new Date(Date.now() - 10 * 60 * 1000);
    // Token issued 5 minutes ago (more recent)
    const iat = Math.floor((Date.now() - 5 * 60 * 1000) / 1000);
    expect(user.changedPasswordAfter(iat)).toBe(false);
  });

  it("returns true when password was changed AFTER the token was issued", () => {
    // Token issued 10 minutes ago
    const iat = Math.floor((Date.now() - 10 * 60 * 1000) / 1000);
    // Password changed 5 minutes ago (more recent than token)
    user.passwordChangedAt = new Date(Date.now() - 5 * 60 * 1000);
    expect(user.changedPasswordAfter(iat)).toBe(true);
  });
});

describe("User.changedAdminPanelPasswordAfter()", () => {
  let user;

  beforeEach(() => {
    user = new User({
      name: "Admin",
      email: `admin-${Date.now()}@example.com`,
      password: "hashed",
      phone: "+919999999999",
      role: "admin",
    });
  });

  it("returns false when adminPanel.changedAt is not set", () => {
    const iat = Math.floor(Date.now() / 1000);
    expect(user.changedAdminPanelPasswordAfter(iat)).toBe(false);
  });

  it("returns false when panel password changed before token", () => {
    user.adminPanel = { changedAt: new Date(Date.now() - 10 * 60 * 1000) };
    const iat = Math.floor((Date.now() - 5 * 60 * 1000) / 1000);
    expect(user.changedAdminPanelPasswordAfter(iat)).toBe(false);
  });

  it("returns true when panel password changed after token", () => {
    user.adminPanel = { changedAt: new Date(Date.now() - 2 * 60 * 1000) };
    const iat = Math.floor((Date.now() - 10 * 60 * 1000) / 1000);
    expect(user.changedAdminPanelPasswordAfter(iat)).toBe(true);
  });
});
