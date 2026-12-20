const analyticsService = require("../services/analytics.service");
const reportService = require("../services/report.service");
const ResponseHandler = require("../utils/response.handler");

// @desc    Get dashboard statistics
exports.getDashboardStats = async (req, res) => {
  try {
    const stats = await analyticsService.getDashboardStats(req.user._id);
    return ResponseHandler.success(res, stats);
  } catch (error) {
    console.error("Get dashboard stats error:", error);
    return ResponseHandler.error(res, error.message);
  }
};

// @desc    Get revenue analytics
exports.getRevenueAnalytics = async (req, res) => {
  try {
    const { period } = req.query;
    const analytics = await analyticsService.getRevenueAnalytics(
      req.user._id,
      period
    );
    return ResponseHandler.success(res, analytics);
  } catch (error) {
    console.error("Get revenue analytics error:", error);
    return ResponseHandler.error(res, error.message);
  }
};

// @desc    Get customer analytics
exports.getCustomerAnalytics = async (req, res) => {
  try {
    const analytics = await analyticsService.getCustomerAnalytics(req.user._id);
    return ResponseHandler.success(res, analytics);
  } catch (error) {
    console.error("Get customer analytics error:", error);
    return ResponseHandler.error(res, error.message);
  }
};

// @desc    Get message analytics
exports.getMessageAnalytics = async (req, res) => {
  try {
    const { period } = req.query;
    const analytics = await analyticsService.getMessageAnalytics(
      req.user._id,
      period
    );
    return ResponseHandler.success(res, analytics);
  } catch (error) {
    console.error("Get message analytics error:", error);
    return ResponseHandler.error(res, error.message);
  }
};

// @desc    Dashboard overview: last 7 days vs the 7 before, plus what needs attention
// @route   GET /api/analytics/overview?tz=Asia/Kolkata
exports.getOverview = async (req, res) => {
  try {
    const overview = await reportService.overview(req.user._id, { tz: req.query.tz, days: req.query.days });
    return ResponseHandler.success(res, overview);
  } catch (error) {
    console.error("Get overview error:", error);
    return ResponseHandler.error(res, error.message);
  }
};

// @desc    Report for any date range, compared with the period before it
// @route   GET /api/analytics/report?start=ISO&end=ISO&tz=Asia/Kolkata
exports.getReport = async (req, res) => {
  try {
    const { start, end, tz } = req.query;
    const report = await reportService.report(req.user._id, { start, end, tz });
    return ResponseHandler.success(res, report);
  } catch (error) {
    console.error("Get report error:", error);
    return ResponseHandler.badRequest(res, error.message);
  }
};

// Shopkeeper's business view: sales (cash + udhaar), gross profit, udhaar,
// supplier dues and stock value. GET /api/analytics/business?start&end
exports.getBusiness = async (req, res) => {
  try {
    const end = req.query.end ? new Date(req.query.end) : new Date();
    const start = req.query.start ? new Date(req.query.start) : new Date(end.getTime() - 7 * 24 * 3600 * 1000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
      return ResponseHandler.badRequest(res, "Invalid date range");
    }
    const businessService = require("../services/business.service");
    return ResponseHandler.success(res, await businessService.summary(req.user._id, { start, end }));
  } catch (error) {
    console.error("Get business summary error:", error);
    return ResponseHandler.badRequest(res, "Couldn't load the business summary");
  }
};

// Download the complete, print-ready business report Excel workbook.
exports.downloadReport = async (req, res) => {
  try {
    const { start, end, tz } = req.query;
    const reportTz = tz || "Asia/Kolkata";
    const report = await reportService.report(req.user._id, { start, end, tz: reportTz });
    const rangeStart = new Date(report.range.start);
    const rangeEnd = new Date(report.range.end);
    const businessService = require("../services/business.service");
    const { loadExportData, dateKeyInTz } = require("../services/reportExportData.service");
    const [business, details] = await Promise.all([
      businessService.summary(req.user._id, { start: rangeStart, end: rangeEnd }),
      loadExportData(req.user._id, { start: rangeStart, end: rangeEnd, tz: report.range.timeZone }),
    ]);
    const excelService = require("../services/reportExcel.service");
    const workbook = await excelService.buildReportWorkbook({ report, business, start: rangeStart, end: rangeEnd, details });
    const fromLabel = dateKeyInTz(rangeStart, report.range.timeZone);
    const toLabel = dateKeyInTz(new Date(rangeEnd.getTime() - 1), report.range.timeZone);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="business-report-${fromLabel}-to-${toLabel}.xlsx"`);
    return res.send(workbook);
  } catch (error) {
    console.error("Download Excel report error:", error);
    return ResponseHandler.badRequest(res, error.message || "Couldn't create Excel report");
  }
};
