const paymentService = require('./payment.service');
const ApiResponse = require('../../utils/apiResponse');
const { resolveClientPlatform, touchUserPlatform } = require('../../utils/platformHelper');

class PaymentController {
  /**
   * POST /api/payments/sms-webhook
   * Pushed by Android Companion SMS Gateway APK
   */
  async handleSmsWebhook(req, res, next) {
    try {
      const secretKey = req.headers['x-gateway-secret'] || req.body.secretKey;
      const { rawSms, senderPhone, amount, trxId } = req.body;

      const result = await paymentService.processIncomingSms({
        rawSms,
        secretKey,
        senderPhoneOverride: senderPhone,
        amountOverride: amount,
        trxIdOverride: trxId,
      });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message || 'SMS processed successfully',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/payments/submit-connection
   * Customer enters sender phone number from BasaBondhu app
   */
  async submitConnection(req, res, next) {
    try {
      const { phoneNumber, deviceId } = req.body;
      const resolvedDeviceId = deviceId || req.headers['x-device-id'] || null;
      const platform = resolveClientPlatform(req);

      const result = await paymentService.submitConnectionRequest(phoneNumber, resolvedDeviceId);
      if (result?.user?._id || result?.user?.id) {
        await touchUserPlatform(result.user._id || result.user.id, platform);
      }

      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/payments/poll-status?phoneNumber=017XXXXXXXX
   * Polled by app every 4-5 seconds while waiting for SMS match
   */
  async pollStatus(req, res, next) {
    try {
      const { phoneNumber } = req.query;
      if (!phoneNumber) {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'Phone number query parameter is required',
        });
      }

      const result = await paymentService.checkVerificationStatus(phoneNumber);
      const platform = resolveClientPlatform(req);
      if (result?.matched && (result?.user?._id || result?.user?.id)) {
        await touchUserPlatform(result.user._id || result.user.id, platform);
      }

      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/payments/config
   * Returns monthly pricing, dynamic Bengali month name, and payment instructions
   */
  async getConfig(req, res, next) {
    try {
      const config = paymentService.getPricingConfig();
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Payment configuration fetched successfully',
        data: config,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET/POST /api/payments/mode
   * Read-only: returns the current mode. This public route can no longer change it;
   * switching modes is done only from the Admin Dashboard (POST /admin/api/mode, Super Admin).
   */
  async getOrSetMode(req, res, next) {
    try {
      const setParam = req.query.set || req.body?.mode;
      if (setParam) {
        return ApiResponse.error(res, {
          statusCode: 403,
          message: 'মোড পরিবর্তন শুধুমাত্র এডমিন ড্যাশবোর্ড থেকে করা যাবে।',
        });
      }

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Current payment mode fetched',
        data: {
          mode: paymentService.getAppMode(),
          isPaymentEnabled: paymentService.isPaymentEnabled(),
        },
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new PaymentController();

