const User = require("../models/User.model");
const bcrypt = require("bcryptjs");
const tokenVault = require("../utils/tokenVault");
const ReservedEmail = require("../models/ReservedEmail.model");

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });

class UserService {
  // Get user profile
  async getProfile(userId) {
    const user = await User.findById(userId).select("-password");
    if (!user) {
      throw new Error("User not found");
    }
    return user;
  }

  // Update user profile
  async updateProfile(userId, updateData, profilePhotoPath = null) {
    const { name, email, phone, businessName } = updateData;

    const user = await User.findById(userId);
    if (!user) {
      throw new Error("User not found");
    }

    // Check if email is being changed and if it already exists
    const normalizedEmail = email === undefined ? undefined : String(email).trim().toLowerCase();
    if (normalizedEmail && normalizedEmail !== user.email) {
      const existingUser = await User.findOne({ email: normalizedEmail });
      if (existingUser) {
        throw new Error("Email already in use");
      }
      const reservedEmail = await ReservedEmail.findOne({ email: normalizedEmail });
      if (reservedEmail) {
        throw new Error("This email belongs to a deleted account and cannot be used.");
      }
      user.email = normalizedEmail;
      user.isVerified = false;
      user.emailVerifiedAt = undefined;
      user.emailVerificationToken = undefined;
      user.emailVerificationExpires = undefined;
      user.emailVerificationCodeHash = undefined;
      user.emailVerificationCodeExpires = undefined;
      user.emailVerificationCodeAttempts = 0;
      user.emailVerificationSentAt = undefined;
      user.emailVerificationSendCount = 0;
    }

    if (name) user.name = name;
    if (phone !== undefined && phone !== user.phone) {
      user.phone = phone;
      user.phoneVerified = false;
      user.phoneVerificationOtpHash = undefined;
      user.phoneVerificationExpires = undefined;
      user.phoneVerificationAttempts = 0;
    }
    if (businessName !== undefined) {
      if (!user.businessInfo) {
        user.businessInfo = {};
      }
      user.businessInfo.businessName = businessName;
    }

    // Update profile photo if provided
    if (profilePhotoPath) {
      user.profilePhoto = profilePhotoPath;
    }

    await user.save();

    // Return user without password
    const updatedUser = await User.findById(userId).select("-password");
    return updatedUser;
  }

  // Change password. The password field is select: false, so it has to be
  // requested explicitly. Older sessions are logged out afterwards.
  async updatePassword(userId, currentPassword, newPassword) {
    const user = await User.findById(userId).select("+password");
    if (!user) {
      throw new Error("User not found");
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      throw new Error("Current password is incorrect");
    }

    if (!newPassword || newPassword.length < 6) {
      throw new Error("New password must be at least 6 characters");
    }

    if (await bcrypt.compare(newPassword, user.password)) {
      throw new Error("New password must be different from the current one");
    }

    const salt = await bcrypt.genSalt(10);
    user.password = await bcrypt.hash(newPassword, salt);
    // 1s back so the token issued below for this session stays valid
    user.passwordChangedAt = new Date(Date.now() - 1000);
    await user.save();

    return true;
  }

  // Delete account
  async deleteAccount(userId) {
    const user = await User.findById(userId);
    if (!user) {
      throw new Error("User not found");
    }
    await ReservedEmail.updateOne(
      { email: user.email.toLowerCase() },
      { $set: { email: user.email.toLowerCase(), previousUserId: user._id, reason: "account_deleted" } },
      { upsert: true }
    );
    await User.deleteOne({ _id: userId });
    return true;
  }

  // Update WhatsApp configuration
  async updateWhatsAppConfig(userId, configData) {
    const user = await User.findById(userId);
    if (!user) {
      throw new Error("User not found");
    }

    const {
      isConnected,
      phoneNumber,
      phoneNumberId,
      businessAccountId,
      accessToken,
    } = configData;

    if (isConnected !== undefined)
      user.whatsappConfig.isConnected = isConnected;
    if (phoneNumber) user.whatsappConfig.phoneNumber = phoneNumber;
    if (phoneNumberId) user.whatsappConfig.phoneNumberId = phoneNumberId;
    if (businessAccountId)
      user.whatsappConfig.businessAccountId = businessAccountId;
    if (accessToken) user.whatsappConfig.accessToken = tokenVault.encrypt(accessToken);

    await user.save();
    return user.toJSON().whatsappConfig;
  }

  // Update Instagram configuration
  async updateInstagramConfig(userId, configData) {
    const user = await User.findById(userId);
    if (!user) {
      throw new Error("User not found");
    }

    const { isConnected, username, businessAccountId, accessToken } =
      configData;

    if (isConnected !== undefined)
      user.instagramConfig.isConnected = isConnected;
    if (username) user.instagramConfig.username = username;
    if (businessAccountId)
      user.instagramConfig.businessAccountId = businessAccountId;
    if (accessToken) user.instagramConfig.accessToken = accessToken;

    await user.save();
    return user.toJSON().instagramConfig;
  }

  // Update AI configuration
  async updateAIConfig(userId, configData) {
    const user = await User.findById(userId);
    if (!user) {
      throw new Error("User not found");
    }

    const {
      isEnabled,
      whatsappAutoReplyEnabled,
      whatsappBillCreationEnabled,
      language,
      responseSpeed,
    } = configData;

    if (isEnabled !== undefined) {
      if (typeof isEnabled !== "boolean") throw badRequest("isEnabled must be a boolean");
      user.aiConfig.isEnabled = isEnabled;
    }
    if (whatsappAutoReplyEnabled !== undefined) {
      if (typeof whatsappAutoReplyEnabled !== "boolean") {
        throw badRequest("whatsappAutoReplyEnabled must be a boolean");
      }
      user.aiConfig.whatsappAutoReplyEnabled = whatsappAutoReplyEnabled;
    }
    if (whatsappBillCreationEnabled !== undefined) {
      if (typeof whatsappBillCreationEnabled !== "boolean") {
        throw badRequest("whatsappBillCreationEnabled must be a boolean");
      }
      if (
        whatsappBillCreationEnabled &&
        (!user.aiConfig.isEnabled || !user.aiConfig.whatsappAutoReplyEnabled)
      ) {
        throw badRequest(
          "Enable WhatsApp auto-replies before allowing invoice creation",
        );
      }
      user.aiConfig.whatsappBillCreationEnabled = whatsappBillCreationEnabled;
    }
    if (!user.aiConfig.isEnabled || !user.aiConfig.whatsappAutoReplyEnabled) {
      user.aiConfig.whatsappBillCreationEnabled = false;
    }
    if (language !== undefined) {
      if (!["english", "hindi", "hinglish"].includes(language)) {
        throw badRequest("Unsupported AI reply language");
      }
      user.aiConfig.language = language;
    }
    if (responseSpeed !== undefined) {
      if (!["instant", "natural"].includes(responseSpeed)) {
        throw badRequest("Unsupported AI response speed");
      }
      user.aiConfig.responseSpeed = responseSpeed;
    }

    await user.save();
    return {
      ...user.aiConfig.toObject(),
      whatsappGeminiAvailable:
        process.env.WHATSAPP_AI_GEMINI_DATA_SHARING_ENABLED === "true" &&
        Boolean(process.env.GEMINI_API_KEY),
    };
  }

  // Update business information
  async updateBusinessInfo(userId, businessData) {
    const user = await User.findById(userId);
    if (!user) {
      throw new Error("User not found");
    }

    // Strings can be cleared by sending ""; missing fields are left alone
    const FIELDS = ["businessName", "businessType", "website", "address", "gstNumber", "businessEmail", "businessPhone", "description"];
    if (!user.businessInfo) user.businessInfo = {};
    for (const field of FIELDS) {
      if (typeof businessData[field] === "string") user.businessInfo[field] = businessData[field].trim();
    }

    if (businessData.invoiceSettings !== undefined) {
      const settings = businessData.invoiceSettings;
      const templates = ["auto", "classic", "retail", "grocery", "fashion", "electronics", "service"];
      const colors = ["#2563eb", "#15803d", "#be123c", "#7c3aed", "#0f766e", "#1f2937"];
      if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
        throw badRequest("Invoice settings must be an object");
      }
      if (!user.businessInfo.invoiceSettings) user.businessInfo.invoiceSettings = {};
      if (settings.template !== undefined) {
        if (!templates.includes(settings.template)) throw badRequest("Unsupported invoice template");
        user.businessInfo.invoiceSettings.template = settings.template;
      }
      if (settings.invoiceTitle !== undefined) {
        if (typeof settings.invoiceTitle !== "string" || settings.invoiceTitle.trim().length > 40) {
          throw badRequest("Invoice title must be 40 characters or fewer");
        }
        user.businessInfo.invoiceSettings.invoiceTitle = settings.invoiceTitle.trim();
      }
      if (settings.accentColor !== undefined) {
        if (!colors.includes(settings.accentColor)) throw badRequest("Unsupported invoice colour");
        user.businessInfo.invoiceSettings.accentColor = settings.accentColor;
      }
      if (settings.terms !== undefined) {
        if (!Array.isArray(settings.terms) || settings.terms.length > 20) {
          throw badRequest("Add up to 20 invoice terms");
        }
        const terms = settings.terms.map((term) => (typeof term === "string" ? term.trim() : ""));
        if (terms.some((term) => !term || term.length > 300)) {
          throw badRequest("Each invoice term must contain 1 to 300 characters");
        }
        user.businessInfo.invoiceSettings.terms = terms;
      }
    }

    await user.save();
    return user.toJSON().businessInfo;
  }

  async updateInvoiceDesign(userId, design, assetPaths = {}, removeAssets = []) {
    const user = await User.findById(userId);
    if (!user) throw new Error("User not found");
    if (!design || typeof design !== "object" || Array.isArray(design)) {
      throw badRequest("Invoice design must be an object");
    }

    const layouts = ["classic", "modern", "compact", "centered", "split", "custom"];
    const fonts = ["sans", "serif", "mono"];
    const headerAlignments = ["left", "center", "right"];
    const tableStyles = ["plain", "striped", "grid"];
    const spacingStyles = ["compact", "normal", "relaxed"];
    const totalsAlignments = ["left", "right"];
    const columns = ["item", "quantity", "price", "amount"];
    const sections = ["customer", "items", "totals", "notes", "terms", "qrCode", "signature"];
    const switches = [
      "showLogo",
      "showAddress",
      "showPhone",
      "showGst",
      "showCustomer",
      "showShipping",
      "showNotes",
      "showTax",
      "showPaymentMethod",
      "showQrCode",
      "showSignature",
    ];
    const textFields = { headerText: 120, footerText: 300 };
    const acceptedFields = new Set([
      "layout",
      "headerAlignment",
      "tableStyle",
      "sectionSpacing",
      "totalsAlignment",
      "sectionsOrder",
      "fontFamily",
      "accentColor",
      "columns",
      "terms",
      ...switches,
      ...Object.keys(textFields),
    ]);
    if (Object.keys(design).some((field) => !acceptedFields.has(field))) {
      throw badRequest("Invoice design contains unsupported settings");
    }

    if (!user.businessInfo) user.businessInfo = {};
    if (!user.businessInfo.invoiceSettings) user.businessInfo.invoiceSettings = {};
    if (!user.businessInfo.invoiceSettings.customDesign) user.businessInfo.invoiceSettings.customDesign = {};
    const saved = user.businessInfo.invoiceSettings.customDesign;

    if (design.layout !== undefined) {
      if (!layouts.includes(design.layout)) throw badRequest("Unsupported invoice layout");
      saved.layout = design.layout;
    }
    for (const [field, allowed] of [
      ["headerAlignment", headerAlignments],
      ["tableStyle", tableStyles],
      ["sectionSpacing", spacingStyles],
      ["totalsAlignment", totalsAlignments],
    ]) {
      if (design[field] !== undefined) {
        if (!allowed.includes(design[field])) throw badRequest(`Unsupported ${field}`);
        saved[field] = design[field];
      }
    }
    if (design.fontFamily !== undefined) {
      if (!fonts.includes(design.fontFamily)) throw badRequest("Unsupported invoice font");
      saved.fontFamily = design.fontFamily;
    }
    if (design.accentColor !== undefined) {
      if (typeof design.accentColor !== "string" || !/^#[0-9a-fA-F]{6}$/.test(design.accentColor)) {
        throw badRequest("Choose a valid invoice colour");
      }
      saved.accentColor = design.accentColor;
    }
    for (const [field, maxLength] of Object.entries(textFields)) {
      if (design[field] !== undefined) {
        if (typeof design[field] !== "string" || design[field].length > maxLength) {
          throw badRequest(`${field} must be ${maxLength} characters or fewer`);
        }
        saved[field] = design[field].trim();
      }
    }
    for (const field of switches) {
      if (design[field] !== undefined) {
        if (typeof design[field] !== "boolean") throw badRequest(`${field} must be true or false`);
        saved[field] = design[field];
      }
    }
    if (design.columns !== undefined) {
      if (!Array.isArray(design.columns) || design.columns.some((column) => !columns.includes(column))) {
        throw badRequest("Choose valid invoice table columns");
      }
      const selected = [...new Set(design.columns)];
      if (!selected.includes("item") || !selected.includes("amount")) {
        throw badRequest("Invoice table must include item and amount columns");
      }
      saved.columns = selected;
    }
    if (design.sectionsOrder !== undefined) {
      if (!Array.isArray(design.sectionsOrder) || design.sectionsOrder.some((section) => !sections.includes(section))) {
        throw badRequest("Choose a valid invoice section order");
      }
      const selected = [...new Set(design.sectionsOrder)];
      if (selected.length !== sections.length) throw badRequest("Keep every invoice section in the layout");
      saved.sectionsOrder = selected;
    }
    if (design.terms !== undefined) {
      if (!Array.isArray(design.terms) || design.terms.length > 20) {
        throw badRequest("Add up to 20 invoice terms");
      }
      const terms = design.terms.map((term) => (typeof term === "string" ? term.trim() : ""));
      if (terms.some((term) => !term || term.length > 300)) {
        throw badRequest("Each invoice term must contain 1 to 300 characters");
      }
      saved.terms = terms;
    }

    const assetFields = { logo: "logoPath", qrCode: "qrCodePath", signature: "signaturePath" };
    if (!Array.isArray(removeAssets) || removeAssets.some((asset) => !Object.prototype.hasOwnProperty.call(assetFields, asset))) {
      throw badRequest("Choose a valid invoice image to remove");
    }
    for (const [field, path] of Object.entries(assetPaths)) {
      if (!Object.prototype.hasOwnProperty.call(assetFields, field) || typeof path !== "string" || !/^\/uploads\/invoice-design\/[a-zA-Z0-9._-]+$/.test(path)) {
        throw badRequest("Invalid invoice image upload");
      }
      saved[assetFields[field]] = path;
    }
    for (const asset of removeAssets) {
      if (!assetPaths[asset]) saved[assetFields[asset]] = undefined;
    }

    await user.save();
    return user.toJSON().businessInfo;
  }

  // Update Facebook configuration
  async updateFacebookConfig(userId, configData) {
    const user = await User.findById(userId);
    if (!user) {
      throw new Error("User not found");
    }

    const { isConnected, pageName, pageId, accessToken } = configData;

    if (isConnected !== undefined)
      user.facebookConfig.isConnected = isConnected;
    if (pageName) user.facebookConfig.pageName = pageName;
    if (pageId) user.facebookConfig.pageId = pageId;
    if (accessToken) user.facebookConfig.accessToken = accessToken;

    await user.save();
    return user.toJSON().facebookConfig;
  }
}

module.exports = new UserService();
