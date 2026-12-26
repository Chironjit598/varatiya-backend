const chatService = require('./chat.service');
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
