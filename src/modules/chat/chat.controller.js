const chatService = require('./chat.service');
const ApiResponse = require('../../utils/apiResponse');

class ChatController {
  /**
   * POST /api/chat/assist
   * Hybrid AI Assistant endpoint for BasaBondhu mobile app
   */
  async assist(req, res, next) {
    try {
      const { message, history, state, quickAction } = req.body || {};
      const result = await chatService.assist({
        message,
        history,
        state,
        quickAction,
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
}

module.exports = new ChatController();
