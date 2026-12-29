const authService = require('./auth.service');
const ApiResponse = require('../../utils/apiResponse');
const { resolveClientPlatform, touchUserPlatform } = require('../../utils/platformHelper');

class AuthController {
  /**
   * Handle user registration
   * POST /api/auth/register
   */
  async register(req, res, next) {
    try {
      const { name, phoneNumber, email, password, role } = req.body;
      const result = await authService.register({ name, phoneNumber, email, password, role });
      const platform = resolveClientPlatform(req);
      if (result?.user?._id || result?.user?.id) {
        await touchUserPlatform(result.user._id || result.user.id, platform);
      }

      return ApiResponse.success(res, {
        statusCode: 201,
        message: 'OTP sent to email successfully',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Handle OTP verification (for Registration & others)
   * POST /api/auth/verify-otp
   */
  async verifyOtp(req, res, next) {
    try {
      const { email, phoneNumber, otp, purpose } = req.body;
      const result = await authService.verifyOtp({ email, phoneNumber, otp, purpose });
      const platform = resolveClientPlatform(req);
      if (result?.user?._id || result?.user?.id) {
        await touchUserPlatform(result.user._id || result.user.id, platform);
      }

      const resolvedDeviceId = req.headers['x-device-id'] || req.body.deviceId;
      if (resolvedDeviceId && result.user) {
        try {
          const GuestDeviceTracking = require('../property/guestDeviceTracking.model');
          await GuestDeviceTracking.updateMany(
            { deviceId: resolvedDeviceId },
            {
              $set: {
                phoneNumber: result.user.phoneNumber,
                userName: result.user.name,
                userId: result.user._id || result.user.id,
              },
            }
          );
        } catch (_) {}
      }

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Account verified successfully',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Handle Resending OTP
   * POST /api/auth/resend-otp
   */
  async resendOtp(req, res, next) {
    try {
      const { email, phoneNumber, purpose } = req.body;
      const result = await authService.resendOtp({ email, phoneNumber, purpose });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'OTP resent successfully',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Handle User Login
   * POST /api/auth/login
   */
  async login(req, res, next) {
    try {
      const { phoneNumber, email, identifier, password } = req.body;
      const result = await authService.login({ phoneNumber, email, identifier, password });
      const platform = resolveClientPlatform(req);
      if (result?.user?._id || result?.user?.id) {
        await touchUserPlatform(result.user._id || result.user.id, platform);
      }

      const resolvedDeviceId = req.headers['x-device-id'] || req.body.deviceId;
      if (resolvedDeviceId && result.user) {
        try {
          const GuestDeviceTracking = require('../property/guestDeviceTracking.model');
          await GuestDeviceTracking.updateMany(
            { deviceId: resolvedDeviceId },
            {
              $set: {
                phoneNumber: result.user.phoneNumber,
                userName: result.user.name,
                userId: result.user._id || result.user.id,
              },
            }
          );
        } catch (_) {}
      }

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Login successful',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Handle Current User Profile
   * GET /api/auth/profile
   */
  async getProfile(req, res, next) {
    try {
      const platform = resolveClientPlatform(req);
      touchUserPlatform(req.user._id, platform).catch(() => {});
      const user = await authService.getProfile(req.user._id);

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'User profile retrieved successfully',
        data: { user },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Handle Update User Profile
   * PUT /api/auth/profile or PATCH /api/auth/profile
   */
  async updateProfile(req, res, next) {
    try {
      const user = await authService.updateProfile(req.user._id, req.body);

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'প্রোফাইল সফলভাবে আপডেট করা হয়েছে',
        data: { user },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Handle Request for Password Reset OTP
   * POST /api/auth/forgot-password
   */
  async forgotPassword(req, res, next) {
    try {
      const { email, phoneNumber } = req.body;
      const result = await authService.forgotPassword({ email, phoneNumber });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Password reset OTP sent to your email/phone',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Handle Reset Password
   * POST /api/auth/reset-password
   */
  async resetPassword(req, res, next) {
    try {
      const { email, phoneNumber, otp, newPassword } = req.body;
      await authService.resetPassword({ email, phoneNumber, otp, newPassword });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Password has been reset successfully. Please login.',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Handle Change Password for logged in user
   * POST /api/auth/change-password
   */
  async changePassword(req, res, next) {
    try {
      const { oldPassword, newPassword } = req.body;
      await authService.changePassword(req.user._id, { oldPassword, newPassword });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Password updated successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Handle Refresh Token
   * POST /api/auth/refresh-token
   */
  async refreshToken(req, res, next) {
    try {
      const { refreshToken } = req.body;
      const result = await authService.refreshToken(refreshToken);

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Token refreshed successfully',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Log out authenticated user
   * POST /api/auth/logout
   */
  async logout(req, res, next) {
    try {
      const result = await authService.logout(req.user ? req.user._id : null);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: {},
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new AuthController();
