const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const env = require('../../config/env');
const User = require('./user.model');
const OTP = require('./otp.model');
const { generateOTP, sendSMS } = require('../../utils/smsHelper');
const { sendEmailOtp } = require('../../utils/emailHelper');

class AuthService {
  /**
   * Attach dynamic affiliation & approved House Finder flags to a serialized user object.
   * Ensures freshly registered, OTP-verified, logged-in, and profiled users all see their
   * Finder portal immediately when their phone number matches an approved House Finder application.
   */
  async _attachDynamicUserFlags(userObj, userId, phoneNumber) {
    const userService = require('../user/user.service');
    const paymentService = require('../payment/payment.service');
    const [activeAffiliation, finderFlags] = await Promise.all([
      userService.getUserActiveAffiliation(userId, phoneNumber),
      userService.getHouseFinderAccountFlags(phoneNumber),
    ]);
    const currentMonthYear = paymentService.getCurrentMonthYear();
    userObj.activeAffiliation = activeAffiliation;
    userObj.isApprovedFinder = finderFlags.isApprovedFinder;
    userObj.needsFinderNidResubmission = finderFlags.needsFinderNidResubmission;
    userObj.isPaid = Boolean(userObj.isPaid && userObj.paidMonth === currentMonthYear);
    return userObj;
  }

  /**
   * Helper to sign JWT Access and Refresh tokens
   * @param {Object} user 
   * @returns {{accessToken: string, refreshToken: string}}
   */
  generateTokens(user) {
    const payload = {
      id: user._id || user.id,
      phoneNumber: user.phoneNumber,
      email: user.email,
      role: user.role,
    };

    const accessToken = jwt.sign(payload, env.JWT_SECRET, {
      expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    });

    const refreshToken = jwt.sign(
      { id: user._id || user.id },
      env.JWT_REFRESH_SECRET,
      {
        expiresIn: env.JWT_REFRESH_EXPIRES_IN,
      }
    );

    return { accessToken, refreshToken };
  }

  /**
   * Create, hash, store, and dispatch an OTP to an email or phone number
   * @param {string|Object} target - Email/phone string or { email, phoneNumber, purpose }
   * @param {'REGISTRATION'|'FORGOT_PASSWORD'} [purposeParam] 
   * @returns {Promise<{email?: string, phoneNumber?: string, otp?: string}>}
   */
  async createAndSendOtp(target, purposeParam) {
    let email = null;
    let phoneNumber = null;
    let purpose = purposeParam || 'REGISTRATION';

    if (typeof target === 'object' && target !== null) {
      email = target.email ? target.email.toLowerCase().trim() : null;
      phoneNumber = target.phoneNumber ? String(target.phoneNumber).trim() : null;
      purpose = target.purpose || purpose;
    } else if (typeof target === 'string') {
      const cleanTarget = target.trim();
      if (cleanTarget.includes('@')) {
        email = cleanTarget.toLowerCase();
      } else {
        phoneNumber = cleanTarget;
      }
    }

    // Purge expired OTPs older than 10 minutes to prevent DB clutter, while allowing in-flight emails to remain valid within expiry window
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    const deleteQuery = { purpose, createdAt: { $lt: tenMinutesAgo } };
    if (email) {
      deleteQuery.email = email;
    } else if (phoneNumber) {
      deleteQuery.phoneNumber = phoneNumber;
    }
    await OTP.deleteMany(deleteQuery);

    const rawOtp = generateOTP(4);
    const hashedOtp = await bcrypt.hash(rawOtp, 10);
    const expiresAt = new Date(Date.now() + env.OTP_EXPIRY_MINUTES * 60 * 1000);

    await OTP.create({
      ...(email ? { email } : {}),
      ...(phoneNumber ? { phoneNumber } : {}),
      otp: hashedOtp,
      purpose,
      expiresAt,
    });

    // Send OTP via Email first (as requested) or SMS fallback
    // Dispatched asynchronously so SMTP/gateway latency does not block client response or cause mobile TimeoutException
    if (email) {
      sendEmailOtp({ email, otp: rawOtp, purpose }).catch((err) =>
        console.error(`[Email Send Error]: ${err.message}`)
      );
    } else if (phoneNumber) {
      const message =
        purpose === 'REGISTRATION'
          ? `Your BasaBondhu registration verification code is ${rawOtp}. Valid for ${env.OTP_EXPIRY_MINUTES} minutes.`
          : `Your BasaBondhu password reset verification code is ${rawOtp}. Valid for ${env.OTP_EXPIRY_MINUTES} minutes.`;

      sendSMS({ phoneNumber, message, otp: rawOtp }).catch((err) =>
        console.error(`[SMS Send Error]: ${err.message}`)
      );
    }

    return {
      ...(email ? { email } : {}),
      ...(phoneNumber ? { phoneNumber } : {}),
      otp: rawOtp,
    };
  }

  /**
   * User Registration
   */
  async register({ name, phoneNumber, email, password, role }) {
    const cleanPhone = String(phoneNumber || '').trim();
    const cleanEmail = email ? String(email).toLowerCase().trim() : null;

    // Check if phone already registered
    let existingUser = await User.findOne({ phoneNumber: cleanPhone });
    if (existingUser) {
      // If user was auto-generated from payment and has no email linked yet, allow upgrading!
      if (!existingUser.email || !existingUser.hasEmailLinked || existingUser.authProvider === 'phone_auto') {
        if (cleanEmail) {
          const emailCheck = await User.findOne({ email: cleanEmail, _id: { $ne: existingUser._id } });
          if (emailCheck) {
            const error = new Error('এই ইমেইল দিয়ে ইতিমধ্যে একটি অ্যাকাউন্ট খোলা আছে। (An account with this email already exists)');
            error.statusCode = 400;
            throw error;
          }
        }

        existingUser.name = name.trim();
        if (cleanEmail) existingUser.email = cleanEmail;
        existingUser.password = password; // Hashed by pre-save
        if (role) existingUser.role = role;
        existingUser.hasEmailLinked = Boolean(cleanEmail);
        existingUser.isPhoneVerified = true;
        existingUser.isEmailVerified = true;
        existingUser.authProvider = 'standard';
        await existingUser.save();

        const tokens = this.generateTokens(existingUser);
        const userJson = await this._attachDynamicUserFlags(
          existingUser.toJSON(),
          existingUser._id,
          existingUser.phoneNumber
        );

        return {
          user: userJson,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          name: existingUser.name,
          isAccountUpgrade: true,
          isVerified: true,
          message: 'আপনার অ্যাকাউন্টটি সফলভাবে আপডেট করা হয়েছে!',
        };
      }

      const error = new Error('এই মোবাইল নম্বর দিয়ে ইতিমধ্যে একটি অ্যাকাউন্ট খোলা আছে। অনুগ্রহ করে লগইন করুন। (An account with this phone number already exists)');
      error.statusCode = 400;
      throw error;
    }

    // Check if email already registered
    if (cleanEmail) {
      existingUser = await User.findOne({ email: cleanEmail });
      if (existingUser) {
        const error = new Error('এই ইমেইল দিয়ে ইতিমধ্যে একটি অ্যাকাউন্ট খোলা আছে। (An account with this email already exists)');
        error.statusCode = 400;
        throw error;
      }
    }

    const user = await User.create({
      name: name.trim(),
      phoneNumber: cleanPhone,
      email: cleanEmail,
      password,
      role: role || 'Seeker',
      isPhoneVerified: true,
      isEmailVerified: true,
    });

    const tokens = this.generateTokens(user);
    const userJson = await this._attachDynamicUserFlags(
      user.toJSON(),
      user._id,
      user.phoneNumber
    );

    return {
      user: userJson,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      name: user.name,
      isVerified: true,
      message: 'রেজিস্ট্রেশন সফল হয়েছে!',
    };
  }

  /**
   * Verify Registration / General OTP
   */
  async verifyOtp({ email, phoneNumber, otp, purpose = 'REGISTRATION' }) {
    const cleanEmail = email ? String(email).toLowerCase().trim() : null;
    const cleanPhone = phoneNumber ? String(phoneNumber).trim() : null;
    const cleanOtp = String(otp || '').trim();

    if (!cleanEmail && !cleanPhone) {
      const error = new Error('Email or phone number is required for OTP verification.');
      error.statusCode = 400;
      throw error;
    }

    if (!cleanOtp) {
      const error = new Error('ওটিপি কোড প্রদান করুন (OTP code is required).');
      error.statusCode = 400;
      throw error;
    }

    // Search query matches by email OR phoneNumber
    const orConditions = [];
    if (cleanEmail) orConditions.push({ email: cleanEmail });
    if (cleanPhone) orConditions.push({ phoneNumber: cleanPhone });

    // Find all valid unexpired OTP records for this user
    const activeOtps = await OTP.find({
      purpose,
      expiresAt: { $gt: new Date() },
      $or: orConditions,
    }).sort({ createdAt: -1 });

    if (!activeOtps || activeOtps.length === 0) {
      const error = new Error('ওটিপি কোডের মেয়াদ শেষ হয়ে গেছে বা কোনো ওটিপি পাওয়া যায়নি। অনুগ্রহ করে পুনরায় ওটিপি পাঠান (OTP expired. Please request a new one).');
      error.statusCode = 400;
      throw error;
    }

    let isMatch = false;
    for (const record of activeOtps) {
      if (await record.compareOTP(cleanOtp)) {
        isMatch = true;
        break;
      }
    }

    if (!isMatch) {
      const error = new Error('ভুল ওটিপি কোড প্রদান করেছেন। অনুগ্রহ করে সঠিক ওটিপি দিন (Incorrect OTP code. Please check and try again).');
      error.statusCode = 400;
      throw error;
    }

    if (purpose === 'REGISTRATION') {
      const user = await User.findOne({ $or: orConditions });
      if (!user) {
        const error = new Error('User account not found.');
        error.statusCode = 404;
        throw error;
      }

      user.isEmailVerified = true;
      user.isPhoneVerified = true;
      await user.save();

      // Clear all used OTPs for this user
      await OTP.deleteMany({
        purpose,
        $or: orConditions,
      });

      const tokens = this.generateTokens(user);
      const userJson = await this._attachDynamicUserFlags(
        user.toJSON(),
        user._id,
        user.phoneNumber
      );

      return {
        user: userJson,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      };
    }

    // For other purposes like password reset verification step
    return {
      verified: true,
      email: cleanEmail,
      phoneNumber: cleanPhone,
    };
  }

  /**
   * Resend OTP
   */
  async resendOtp({ email, phoneNumber, purpose = 'REGISTRATION' }) {
    const cleanEmail = email ? String(email).toLowerCase().trim() : null;
    const cleanPhone = phoneNumber ? String(phoneNumber).trim() : null;

    if (!cleanEmail && !cleanPhone) {
      const error = new Error('Email or phone number is required to resend OTP.');
      error.statusCode = 400;
      throw error;
    }

    const query = cleanEmail ? { email: cleanEmail } : { phoneNumber: cleanPhone };
    const user = await User.findOne(query).lean();

    if (!user) {
      const error = new Error('No account found with this information.');
      error.statusCode = 404;
      throw error;
    }

    const targetEmail = cleanEmail || user.email;
    const targetPhone = cleanPhone || user.phoneNumber;

    const otpResult = await this.createAndSendOtp({
      email: targetEmail,
      phoneNumber: targetPhone,
      purpose,
    });
    return otpResult;
  }

  /**
   * Standard User Login
   */
  async login({ phoneNumber, email, identifier, password }) {
    const cleanPhone = phoneNumber ? String(phoneNumber).trim() : null;
    const cleanEmail = email ? String(email).toLowerCase().trim() : null;
    const cleanIdentifier = identifier ? String(identifier).trim() : null;
    const cleanPassword = String(password || '').trim();

    let query = {};
    if (cleanPhone) {
      query = { phoneNumber: cleanPhone };
    } else if (cleanEmail) {
      query = { email: cleanEmail };
    } else if (cleanIdentifier) {
      if (cleanIdentifier.includes('@')) {
        query = { email: cleanIdentifier.toLowerCase() };
      } else {
        query = { phoneNumber: cleanIdentifier };
      }
    } else {
      const error = new Error('Phone number or email is required.');
      error.statusCode = 400;
      throw error;
    }

    const user = await User.findOne(query).select('+password');

    if (!user) {
      if (env.NODE_ENV === 'development') {
        console.warn(`[Login Warning] No user found with query:`, query);
      }
      const error = new Error('ভুল মোবাইল নম্বর/ইমেইল অথবা পাসওয়ার্ড। (Invalid phone number/email or password.)');
      error.statusCode = 401;
      throw error;
    }

    // Auto-mark verified so existing users are never locked out of login
    if (!user.isPhoneVerified || !user.isEmailVerified) {
      user.isPhoneVerified = true;
      user.isEmailVerified = true;
      await user.save();
    }

    const isPasswordMatch = await user.comparePassword(cleanPassword);
    if (!isPasswordMatch) {
      if (env.NODE_ENV === 'development') {
        console.warn(`[Login Warning] Password does not match for user:`, query);
      }
      const error = new Error('ভুল মোবাইল নম্বর/ইমেইল অথবা পাসওয়ার্ড। (Invalid phone number/email or password.)');
      error.statusCode = 401;
      throw error;
    }

    const tokens = this.generateTokens(user);
    const userJson = await this._attachDynamicUserFlags(
      user.toJSON(),
      user._id,
      user.phoneNumber
    );

    return {
      user: userJson,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  /**
   * Update User Profile (Name, Email, Avatar)
   */
  async updateProfile(userId, { name, email, avatar }) {
    const user = await User.findById(userId);

    if (!user) {
      const error = new Error('User not found.');
      error.statusCode = 404;
      throw error;
    }

    if (name !== undefined && String(name).trim().length >= 2) {
      user.name = String(name).trim();
    }
    if (email !== undefined) {
      user.email = email ? String(email).trim().toLowerCase() : null;
    }
    if (avatar !== undefined) {
      user.avatar = avatar ? String(avatar).trim() : null;
    }

    await user.save();
    return this.getProfile(user._id);
  }

  /**
   * Retrieve User Profile (Mongoose .lean() optimization)
   */
  async getProfile(userId) {
    const user = await User.findById(userId).select('-password').lean();

    if (!user) {
      const error = new Error('User not found.');
      error.statusCode = 404;
      throw error;
    }

    user.id = user._id.toString();

    // Dynamically resolve user's current active affiliation & approved Finder status
    return this._attachDynamicUserFlags(user, user._id, user.phoneNumber);
  }

  /**
   * Initiate Forgot Password
   */
  async forgotPassword(target) {
    let email = null;
    let phoneNumber = null;

    if (typeof target === 'object' && target !== null) {
      email = target.email ? String(target.email).toLowerCase().trim() : null;
      phoneNumber = target.phoneNumber ? String(target.phoneNumber).trim() : null;
    } else if (typeof target === 'string') {
      const cleanTarget = target.trim();
      if (cleanTarget.includes('@')) {
        email = cleanTarget.toLowerCase();
      } else {
        phoneNumber = cleanTarget;
      }
    }

    if (!email && !phoneNumber) {
      const error = new Error('Email or phone number is required.');
      error.statusCode = 400;
      throw error;
    }

    const query = email ? { email } : { phoneNumber };
    const user = await User.findOne(query).lean();

    if (!user) {
      const error = new Error('এই তথ্য দিয়ে কোনো অ্যাকাউন্ট পাওয়া যায়নি। (No user account found)');
      error.statusCode = 404;
      throw error;
    }

    // Smart Auto-Account check: If user account has no email linked yet
    if (!user.email && !email) {
      return {
        needsEmail: true,
        phoneNumber: user.phoneNumber,
        message: 'আপনার অ্যাকাউন্টে কোনো ইমেইল যুক্ত নেই। ভেরিফিকেশন ও পাসওয়ার্ড রিসেটের জন্য আপনার একটি ইমেইল দিন।',
      };
    }

    const targetEmail = email || user.email;
    const targetPhone = phoneNumber || user.phoneNumber;

    const otpResult = await this.createAndSendOtp({
      email: targetEmail,
      phoneNumber: targetPhone,
      purpose: 'FORGOT_PASSWORD',
    });
    return otpResult;
  }

  /**
   * Reset Password with OTP
   */
  async resetPassword({ email, phoneNumber, otp, newPassword }) {
    const cleanEmail = email ? String(email).toLowerCase().trim() : null;
    const cleanPhone = phoneNumber ? String(phoneNumber).trim() : null;

    if (!cleanEmail && !cleanPhone) {
      const error = new Error('Email or phone number is required to reset password.');
      error.statusCode = 400;
      throw error;
    }

    const query = {
      purpose: 'FORGOT_PASSWORD',
      expiresAt: { $gt: new Date() },
    };
    if (cleanEmail) {
      query.email = cleanEmail;
    } else {
      query.phoneNumber = cleanPhone;
    }

    const otpRecord = await OTP.findOne(query).sort({ createdAt: -1 });

    if (!otpRecord) {
      const error = new Error('Invalid or expired OTP. Please request a new password reset OTP.');
      error.statusCode = 400;
      throw error;
    }

    const isMatch = await otpRecord.compareOTP(otp);
    if (!isMatch) {
      const error = new Error('Incorrect OTP code.');
      error.statusCode = 400;
      throw error;
    }

    const userQuery = cleanPhone ? { phoneNumber: cleanPhone } : { email: cleanEmail };
    let user = await User.findOne(userQuery);
    if (!user && cleanEmail) {
      user = await User.findOne({ email: cleanEmail });
    }
    if (!user) {
      const error = new Error('User account not found.');
      error.statusCode = 404;
      throw error;
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);
    const updatePayload = {
      password: hashedPassword,
      isEmailVerified: true,
      isPhoneVerified: true,
    };
    if (!user.email && cleanEmail) {
      updatePayload.email = cleanEmail;
      updatePayload.hasEmailLinked = true;
    }

    await User.findByIdAndUpdate(user._id, updatePayload);

    // Invalidate OTPs
    await OTP.deleteMany(cleanEmail ? { email: cleanEmail, purpose: 'FORGOT_PASSWORD' } : { phoneNumber: cleanPhone, purpose: 'FORGOT_PASSWORD' });

    return true;
  }

  /**
   * Change Password (Authenticated User)
   */
  async changePassword(userId, { oldPassword, newPassword }) {
    const user = await User.findById(userId).select('+password');

    if (!user) {
      const error = new Error('User not found.');
      error.statusCode = 404;
      throw error;
    }

    const isMatch = await user.comparePassword(oldPassword);
    if (!isMatch) {
      const error = new Error('Current password does not match.');
      error.statusCode = 400;
      throw error;
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);
    await User.findByIdAndUpdate(userId, { password: hashedPassword });

    return true;
  }

  /**
   * Refresh JWT Access Token
   */
  async refreshToken(refreshToken) {
    let decoded;
    try {
      decoded = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET);
    } catch (err) {
      const error = new Error('Invalid or expired refresh token. Please login again.');
      error.statusCode = 401;
      throw error;
    }

    const user = await User.findById(decoded.id).select('-password').lean();
    if (!user) {
      const error = new Error('User no longer exists.');
      error.statusCode = 401;
      throw error;
    }

    const accessToken = jwt.sign(
      {
        id: user._id,
        phoneNumber: user.phoneNumber,
        role: user.role,
      },
      env.JWT_SECRET,
      { expiresIn: env.JWT_ACCESS_EXPIRES_IN }
    );

    return { accessToken };
  }

  /**
   * Log out authenticated user and unregister their push FCM token
   */
  async logout(userId) {
    if (userId) {
      await User.findByIdAndUpdate(userId, { fcmToken: null });
    }
    return { success: true, message: 'সফলভাবে লগআউট সম্পন্ন হয়েছে' };
  }
}

module.exports = new AuthService();
