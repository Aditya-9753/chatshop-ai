const conversationService = require("../services/conversation.service");
const ResponseHandler = require("../utils/response.handler");
const Conversation = require("../models/Conversation.model");
const { windowFor } = require("../services/messagingWindow");

/**
 * @desc    Get all conversations for inbox
 * @route   GET /api/conversations
 * @access  Private
 */
exports.getConversations = async (req, res) => {
  try {
    const { platform, status } = req.query;
    const conversations = await conversationService.getConversations(
      req.user._id,
      { platform, status }
    );
    return ResponseHandler.success(res, conversations);
  } catch (error) {
    console.error("Get conversations error:", error);
    return ResponseHandler.error(res, error.message);
  }
};

/**
 * @desc    Mark conversation as read
 * @route   PUT /api/conversations/:id/read
 * @access  Private
 */
exports.markAsRead = async (req, res) => {
  try {
    const conversation = await conversationService.markAsRead(
      req.user._id,
      req.params.id
    );
    return ResponseHandler.success(
      res,
      conversation,
      "Conversation marked as read"
    );
  } catch (error) {
    console.error("Mark as read error:", error);
    return ResponseHandler.notFound(res, error.message);
  }
};

/**
 * @desc    Update conversation status
 * @route   PUT /api/conversations/:id/status
 * @access  Private
 */
exports.updateStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const conversation = await conversationService.updateStatus(
      req.user._id,
      req.params.id,
      status
    );
    return ResponseHandler.success(
      res,
      conversation,
      "Conversation status updated"
    );
  } catch (error) {
    console.error("Update status error:", error);
    return ResponseHandler.notFound(res, error.message);
  }
};

/**
 * @desc    Assign conversation to team member
 * @route   PUT /api/conversations/:id/assign
 * @access  Private
 */
// @desc    People chats can be assigned to (owner + this shop's staff)
// @route   GET /api/conversations/team
exports.getTeam = async (req, res) => {
  try {
    return ResponseHandler.success(res, await conversationService.team(req.user._id));
  } catch (error) {
    console.error("Get team error:", error);
    return ResponseHandler.error(res, error.message);
  }
};

// @desc    Whether a free-form reply can be sent now (Meta's 24-hour window)
// @route   GET /api/conversations/:id/window
exports.getWindow = async (req, res) => {
  try {
    const conversation = await Conversation.findOne({ _id: req.params.id, userId: req.user._id }).select("customerId platform").lean();
    if (!conversation) return ResponseHandler.notFound(res, "Conversation not found");
    const window = await windowFor(req.user._id, conversation.customerId, conversation.platform);
    return ResponseHandler.success(res, { ...window, platform: conversation.platform });
  } catch (error) {
    console.error("Get window error:", error);
    return ResponseHandler.notFound(res, "Conversation not found");
  }
};

exports.assignConversation = async (req, res) => {
  try {
    const { assignedTo } = req.body;
    const conversation = await conversationService.assignConversation(
      req.user._id,
      req.params.id,
      assignedTo
    );
    return ResponseHandler.success(
      res,
      conversation,
      "Conversation assigned successfully"
    );
  } catch (error) {
    console.error("Assign conversation error:", error);
    // Picking someone outside the team is the caller's mistake, not "not found"
    return /team/.test(error.message) ? ResponseHandler.badRequest(res, error.message) : ResponseHandler.notFound(res, error.message);
  }
};

/**
 * @desc    Add tags to conversation
 * @route   PUT /api/conversations/:id/tags
 * @access  Private
 */
exports.addTags = async (req, res) => {
  try {
    const { tags } = req.body;
    const conversation = await conversationService.addTags(
      req.user._id,
      req.params.id,
      tags
    );
    return ResponseHandler.success(res, conversation, "Tags added successfully");
  } catch (error) {
    console.error("Add tags error:", error);
    return ResponseHandler.notFound(res, error.message);
  }
};

/**
 * @desc    Remove tags from conversation
 * @route   DELETE /api/conversations/:id/tags
 * @access  Private
 */
exports.removeTags = async (req, res) => {
  try {
    const { tags } = req.body;
    const conversation = await conversationService.removeTags(
      req.user._id,
      req.params.id,
      tags
    );
    return ResponseHandler.success(
      res,
      conversation,
      "Tags removed successfully"
    );
  } catch (error) {
    console.error("Remove tags error:", error);
    return ResponseHandler.notFound(res, error.message);
  }
};
