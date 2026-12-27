const chatService = require('./chat.service');
const chatRetentionService = require('./chatRetention.service');
const ApiResponse = require('../../utils/apiResponse');

class ChatController {
  /**
   * POST /api/chat/assist
   * Hybrid AI Assistant endpoint for BasaBondhu mobile app
   */
  async assist(req, res, next) {
    try {
      const { message, history, state, quickAction, sessionId } = req.body || {};
      const deviceId = req.headers['x-device-id'] || req.body?.deviceId || '';
      const result = await chatService.assist({
        message,
        history,
        state,
        quickAction,
        sessionId,
        deviceId,
        user: req.user || null,
      });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'AI সহায়তা সফল হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/chat/history?sessionId=...
   */
  async getHistory(req, res, next) {
    try {
      const { sessionId } = req.query || {};
      const result = await chatService.getHistory({
        sessionId,
        user: req.user || null,
      });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'চ্যাট হিস্ট্রি লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/chat/history?sessionId=...
   */
  async clearHistory(req, res, next) {
    try {
      const sessionId = req.query?.sessionId || req.body?.sessionId;
      await chatService.clearHistory({
        sessionId,
        user: req.user || null,
      });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'চ্যাট হিস্ট্রি মুছে ফেলা হয়েছে',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/chat/mark-seen
   */
  async markSeen(req, res, next) {
    try {
      const sessionId = req.body?.sessionId || req.query?.sessionId;
      const result = await chatRetentionService.markChatSeen({
        sessionId,
        user: req.user || null,
      });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'চ্যাট সিন হিসেবে আপডেট হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/chat/found-status
   */
  async markFoundStatus(req, res, next) {
    try {
      const sessionId = req.body?.sessionId || req.query?.sessionId;
      const status = req.body?.status || 'FOUND';
      const result = await chatRetentionService.markFoundHouse({
        sessionId,
        user: req.user || null,
        status,
      });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'স্ট্যাটাস আপডেট হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/chat/admin/sessions
   */
  async getAdminSessions(req, res, next) {
    try {
      const { page, limit, area, tenantType } = req.query || {};
      const result = await chatService.getAdminSessions({
        page,
        limit,
        area,
        tenantType,
      });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'চ্যাট সেশন তালিকা',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new ChatController();
