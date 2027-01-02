const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const env = require('../../config/env');
const User = require('../auth/user.model');
const IncomingSms = require('./incomingSms.model');
const PendingVerification = require('./pendingVerification.model');
const AppConfig = require('../admin/appConfig.model');

// 'LIVE' = 50 Tk paywall enabled for users; 'REVIEW' = Google Review Mode (free, zero paywalls)
let currentAppMode = process.env.APP_MODE || (process.env.IS_REVIEW_MODE === 'true' ? 'REVIEW' : 'LIVE');
let cachedConfig = null;

class PaymentService {
  /**
   * Check if payment / paywall is enabled
   */
  isPaymentEnabled() {
    return currentAppMode === 'LIVE';
  }

  /**
   * Effective monthly connection fee configured by Admin (default 100 Tk)
   */
  getEffectiveFeeAmount() {
    const cfg = cachedConfig || {};
    const parsed = Number(cfg.feeAmount);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    return Number(env.CONNECTION_FEE) || 100;
  }

  /**
   * Minimum SMS amount threshold matching the active subscription fee
   */
  getMinSubscriptionThreshold() {
    if (env.MIN_PAYMENT_THRESHOLD !== undefined && env.MIN_PAYMENT_THRESHOLD !== '') {
      const envThreshold = Number(env.MIN_PAYMENT_THRESHOLD);
      if (Number.isFinite(envThreshold) && envThreshold > 0) return envThreshold;
    }
    const fee = this.getEffectiveFeeAmount();
    return Math.max(10, fee - 5);
  }

  /**
   * Get current operational mode
   */
  getAppMode() {
    return currentAppMode;
  }

  /**
   * Load dynamic app config from DB on demand / startup
   */
  async loadConfig() {
    try {
      let config = await AppConfig.findOne({ key: 'main_config' });
      if (!config) {
        config = await AppConfig.create({
          key: 'main_config',
          appMode: process.env.APP_MODE || (process.env.IS_REVIEW_MODE === 'true' ? 'REVIEW' : 'LIVE'),
          bKashNumber: process.env.BKASH_PERSONAL_NUMBER || '01306070598',
          nagadNumber: process.env.NAGAD_PERSONAL_NUMBER || '01306070598',
          whatsAppNumber: process.env.WHATSAPP_SUPPORT_NUMBER || '01312757668',
          feeAmount: Number(env.CONNECTION_FEE) || 100,
          freeGuestLimit: (env.GUEST_FREE_CONTACT_LIMIT !== undefined && env.GUEST_FREE_CONTACT_LIMIT !== '')
            ? Number(env.GUEST_FREE_CONTACT_LIMIT)
            : 3,
          adminPasskey: '5980',
        });
      }
      cachedConfig = config.toObject();
      currentAppMode = cachedConfig.appMode;
      return cachedConfig;
    } catch {
      return null;
    }
  }

  getCachedConfig() {
    return cachedConfig;
  }

  setCachedConfig(cfg) {
    cachedConfig = cfg;
    if (cfg && cfg.appMode) {
      currentAppMode = cfg.appMode;
    }
  }

  /**
   * Dynamically switch mode between 'LIVE' and 'REVIEW'
   */
  async setAppMode(mode) {
    const normalized = String(mode).toUpperCase();
    if (normalized === 'REVIEW') {
      currentAppMode = 'REVIEW';
    } else {
      currentAppMode = 'LIVE';
    }
    try {
      await AppConfig.findOneAndUpdate(
        { key: 'main_config' },
        { $set: { appMode: currentAppMode } },
        { upsert: true, new: true }
      );
      if (cachedConfig) cachedConfig.appMode = currentAppMode;
    } catch {
      // ignore
    }
    return currentAppMode;
  }
  /**
   * Get current Month-Year string, e.g. "2026-11"
   */
  getCurrentMonthYear(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
  }

  /**
   * Get Bengali Month Name for a given date
   */
  getBengaliMonthName(date = new Date()) {
    const bengaliMonths = [
      'জানুয়ারি',
      'ফেব্রুয়ারি',
      'মার্চ',
      'এপ্রিল',
      'মে',
      'জুন',
      'জুলাই',
      'আগস্ট',
      'সেপ্টেম্বর',
      'অক্টোবর',
      'নভেম্বর',
      'ডিসেম্বর',
    ];
    return bengaliMonths[date.getMonth()];
  }

  /**
   * Helper to normalize Bangladeshi phone number to 11 digits: 01XXXXXXXXX
   */
  normalizePhoneNumber(phone) {
    if (!phone) return '';
    let cleaned = String(phone).replace(/[^0-9]/g, '');
    if (cleaned.startsWith('880')) {
      cleaned = cleaned.substring(2);
    }
    if (cleaned.length === 10 && cleaned.startsWith('1')) {
      cleaned = '0' + cleaned;
    }
    return cleaned;
  }

  /**
   * Helper to generate JWT tokens matching auth.service
   */
  generateTokens(user) {
    const payload = {
      id: user._id || user.id,
      phoneNumber: user.phoneNumber,
      email: user.email,
      role: user.role,
    };

    const accessToken = jwt.sign(payload, env.JWT_SECRET, {
      expiresIn: env.JWT_ACCESS_EXPIRES_IN || '30d',
    });

    const refreshToken = jwt.sign(
      { id: user._id || user.id },
      env.JWT_REFRESH_SECRET,
      {
        expiresIn: env.JWT_REFRESH_EXPIRES_IN || '30d',
      }
    );

    return { accessToken, refreshToken };
  }

  /**
   * Parse a money string like "1,000.00" -> 1000 (commas break plain parseFloat: "1,000.00" -> 1)
   */
  parseAmount(value) {
    if (value === null || value === undefined) return 0;
    const n = parseFloat(String(value).replace(/,/g, '').trim());
    return isNaN(n) ? 0 : n;
  }

  /**
   * Parse incoming bKash or Nagad SMS body
   */
  parseSms(rawSms) {
    if (!rawSms || typeof rawSms !== 'string') return null;

    let text = rawSms.trim();
    let provider = 'UNKNOWN';
    let amount = 0;
    let senderNumber = '';
    let trxId = null;

    // Detect bKash format:
    // e.g. "You have received Tk 50.00 from 01712345678. Ref ... Fee Tk 0.00. Balance Tk ... TrxID 7K3XYZ9"
    // or "Tk 50.00 received from 01712345678"
    if (/bkash/i.test(text) || /received.*from.*TrxID/i.test(text) || /Tk.*from/i.test(text)) {
      provider = 'BKASH';
      const amountMatch = text.match(/(?:Tk|TK|BDT)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
      if (amountMatch) {
        amount = this.parseAmount(amountMatch[1]);
      }

      const phoneMatch = text.match(/from\s*(?:\+?88)?(01[3-9][0-9]{8})/i);
      if (phoneMatch) {
        senderNumber = phoneMatch[1];
      }

      const trxMatch = text.match(/TrxID\s*([A-Za-z0-9]+)/i);
      if (trxMatch) {
        trxId = trxMatch[1];
      }
    }

    // Detect Nagad format:
    // e.g. "Customer: 01712345678 ... Amount: Tk 50.00 ... TxnID: 7K3XYZ9"
    if (/nagad/i.test(text) || /Customer:.*Amount:/i.test(text) || /TxnID:/i.test(text)) {
      provider = 'NAGAD';
      const amountMatch = text.match(/Amount:\s*(?:Tk|TK)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
      if (amountMatch) {
        amount = this.parseAmount(amountMatch[1]);
      }

      const phoneMatch = text.match(/(?:Customer|from):\s*(?:\+?88)?(01[3-9][0-9]{8})/i);
      if (phoneMatch) {
        senderNumber = phoneMatch[1];
      }

      const txnMatch = text.match(/(?:TxnID|Txn ID|TrxID):\s*([A-Za-z0-9]+)/i);
      if (txnMatch) {
        trxId = txnMatch[1];
      }
    }

    // Fallback regex if standard format matches any general SMS
    if (!senderNumber) {
      const anyPhone = text.match(/(?:\+?88)?(01[3-9][0-9]{8})/);
      if (anyPhone) senderNumber = anyPhone[1];
    }
    if (!amount) {
      const anyAmount = text.match(/(?:Tk|TK|BDT)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
      if (anyAmount) amount = this.parseAmount(anyAmount[1]);
    }

    senderNumber = this.normalizePhoneNumber(senderNumber);

    return {
      provider,
      amount,
      senderNumber,
      trxId,
      rawSms: text,
    };
  }

  /**
   * Process incoming SMS pushed by Android Companion APK
   */
  async processIncomingSms({ rawSms, secretKey, senderPhoneOverride, amountOverride, trxIdOverride }) {
    const configuredSecret = env.SMS_GATEWAY_SECRET || 'bashabondhu_sms_secret_2026';
    if (secretKey !== configuredSecret) {
      const error = new Error('অননুমোদিত গেটওয়ে রিকোয়েস্ট (Unauthorized Gateway)');
      error.statusCode = 401;
      throw error;
    }

    let parsed = this.parseSms(rawSms);
    if (!parsed) {
      const error = new Error('এসএমএস রিড করতে ব্যর্থ হয়েছে');
      error.statusCode = 400;
      throw error;
    }

    // Allow manual/parsed overrides only if it is a valid 11-digit mobile number
    if (senderPhoneOverride) {
      const normalizedOverride = this.normalizePhoneNumber(senderPhoneOverride);
      if (normalizedOverride && normalizedOverride.length === 11 && normalizedOverride.startsWith('01')) {
        parsed.senderNumber = normalizedOverride;
      }
    }
    const overrideAmount = this.parseAmount(amountOverride);
    if (overrideAmount > 0) {
      parsed.amount = overrideAmount;
    }
    if (trxIdOverride && String(trxIdOverride).trim()) {
      parsed.trxId = String(trxIdOverride).trim();
    }

    if (!parsed.senderNumber) {
      const error = new Error('এসএমএস থেকে প্রেরকের ফোন নম্বর পাওয়া যায়নি');
      error.statusCode = 422;
      throw error;
    }

    const minThreshold = this.getMinSubscriptionThreshold();
    const monthYear = this.getCurrentMonthYear();

    // Prevent duplicate SMS insertions if trxId already exists
    if (parsed.trxId) {
      const existing = await IncomingSms.findOne({ trxId: parsed.trxId });
      if (existing) {
        return {
          success: true,
          duplicate: true,
          message: 'এই লেনদেনটি ইতোমধ্যে সংরক্ষিত রয়েছে',
          sms: existing,
        };
      }
    }

    const incomingSmsDoc = await IncomingSms.create({
      senderNumber: parsed.senderNumber,
      amount: parsed.amount,
      trxId: parsed.trxId,
      rawSms: parsed.rawSms,
      provider: parsed.provider,
      isClaimed: false,
      monthYear,
      receivedAt: new Date(),
    });

    // Check if amount meets the tolerance threshold (>= 40 Tk)
    if (parsed.amount < minThreshold) {
      return {
        success: true,
        accepted: false,
        belowThreshold: true,
        message: `টাকার পরিমাণ ${minThreshold} টাকার নিচে হওয়ায় স্বয়ংক্রিয় অনুমোদন হবে না`,
        sms: incomingSmsDoc,
      };
    }

    // 1. Check if this is a House Hunter 1000 Tk service fee payment
    if (parsed.amount >= 950) {
      const pendingHH = await PendingVerification.findOne({
        phoneNumber: parsed.senderNumber,
        type: 'HOUSE_HUNTER',
        status: 'WAITING',
      }).sort({ createdAt: -1 });

      if (pendingHH) {
        const HouseHunterRequest = require('../houseHunter/houseHunter.model');
        const houseHunterService = require('../houseHunter/houseHunter.service');
        let doc = null;

        if (pendingHH.houseHunterRequestId) {
          doc = await HouseHunterRequest.findById(pendingHH.houseHunterRequestId);
          if (doc) {
            doc.status = 'PAID_ACTIVE';
            doc.paymentTrxId = (parsed.trxId || parsed.senderNumber || '').trim();
            doc.paidAt = new Date();
            await doc.save();
          }
        } else if (pendingHH.houseHunterData) {
          doc = await houseHunterService.submitRequest({
            ...pendingHH.houseHunterData,
            status: 'PAID_ACTIVE',
            paymentTrxId: (parsed.trxId || parsed.senderNumber || '').trim(),
            senderPhone: parsed.senderNumber,
          }, pendingHH.matchedUserId ? { _id: pendingHH.matchedUserId } : null);
        }

        incomingSmsDoc.isClaimed = true;
        incomingSmsDoc.claimedAt = new Date();
        if (doc?.user) incomingSmsDoc.claimedByUserId = doc.user;
        await incomingSmsDoc.save();

        pendingHH.status = 'MATCHED';
        pendingHH.matchedSmsId = incomingSmsDoc._id;
        if (doc) pendingHH.houseHunterRequestId = doc._id;
        await pendingHH.save();

        return {
          success: true,
          matchedImmediately: true,
          type: 'HOUSE_HUNTER',
          houseHunterRequest: doc,
          sms: incomingSmsDoc,
        };
      }
    }

    // 2. Otherwise check if a customer is currently waiting in Subscription PendingVerification queue!
    const pending = await PendingVerification.findOne({
      phoneNumber: parsed.senderNumber,
      monthYear,
      type: { $ne: 'HOUSE_HUNTER' },
      status: 'WAITING',
    }).sort({ createdAt: -1 });

    if (pending) {
      // Instant match!
      const userResult = await this.activateOrRegisterPaidUser(parsed.senderNumber, monthYear);
      incomingSmsDoc.isClaimed = true;
      incomingSmsDoc.claimedByUserId = userResult.user._id;
      incomingSmsDoc.claimedAt = new Date();
      await incomingSmsDoc.save();

      pending.status = 'MATCHED';
      pending.matchedSmsId = incomingSmsDoc._id;
      pending.matchedUserId = userResult.user._id;
      pending.autoPassword = userResult.autoPassword;
      pending.token = userResult.tokens.accessToken;
      await pending.save();

      return {
        success: true,
        matchedImmediately: true,
        user: userResult.user,
        sms: incomingSmsDoc,
      };
    }

    return {
      success: true,
      matchedImmediately: false,
      message: 'এসএমএস সফলভাবে সংরক্ষিত হয়েছে, কাস্টমার রিকোয়েস্টের অপেক্ষা করছে',
      sms: incomingSmsDoc,
    };
  }

  /**
   * Activate or Auto-Register a Paid User for the month
   */
  async activateOrRegisterPaidUser(phoneNumber, monthYear) {
    const cleanPhone = this.normalizePhoneNumber(phoneNumber);
    let user = await User.findOne({ phoneNumber: cleanPhone });
    let autoPassword = null;
    let isNewUser = false;

    if (!user) {
      // Auto-create account: basha + last 3 digits
      const last3 = cleanPhone.slice(-3);
      autoPassword = `basha${last3}`;

      user = await User.create({
        name: 'বাসা বন্ধু গ্রাহক',
        phoneNumber: cleanPhone,
        password: autoPassword, // Pre-save hook hashes with bcrypt
        role: 'Seeker',
        isPhoneVerified: true,
        isEmailVerified: false,
        hasEmailLinked: false,
        authProvider: 'phone_auto',
        isPaid: true,
        paidMonth: monthYear,
        paidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
      });
      isNewUser = true;
    } else {
      // Update existing user's paid status for 30 days from now
      user.isPaid = true;
      user.paidMonth = monthYear;
      user.paidUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      await user.save();

      // If user was auto-generated originally and hasn't linked email, password was basha + last3
      if (user.authProvider === 'phone_auto' && !user.hasEmailLinked) {
        autoPassword = `basha${cleanPhone.slice(-3)}`;
      }
    }

    const tokens = this.generateTokens(user);

    return {
      user: user.toJSON(),
      tokens,
      autoPassword,
      isNewUser,
    };
  }

  /**
   * Submit connection request by customer entering sender phone number
   */
  async submitConnectionRequest(phoneNumber, deviceId = null) {
    const cleanPhone = this.normalizePhoneNumber(phoneNumber);
    if (!cleanPhone || cleanPhone.length !== 11 || !cleanPhone.startsWith('01')) {
      const error = new Error('সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)');
      error.statusCode = 400;
      throw error;
    }

    const monthYear = this.getCurrentMonthYear();
    const minThreshold = this.getMinSubscriptionThreshold();

    // Immediately link this customer phone number to their device tracking record
    if (deviceId) {
      try {
        const GuestDeviceTracking = require('../property/guestDeviceTracking.model');
        await GuestDeviceTracking.updateMany(
          { deviceId },
          { $set: { phoneNumber: cleanPhone } }
        );
      } catch (err) {
        console.error('[Device Tracking Link Error]:', err.message);
      }
    }

    // Check if user already exists and already has active 30-day access
    const existingUser = await User.findOne({ phoneNumber: cleanPhone });
    const now = new Date();
    const isAlreadyActive = Boolean(
      existingUser &&
      existingUser.isPaid &&
      ((existingUser.paidUntil && new Date(existingUser.paidUntil) > now) ||
        (!existingUser.paidUntil && existingUser.paidMonth === monthYear))
    );
    if (isAlreadyActive) {
      const tokens = this.generateTokens(existingUser);
      return {
        matched: true,
        alreadyActive: true,
        message: 'আপনার ৩০ দিনের আনলিমিটেড কল আগে থেকেই চালু আছে!',
        user: existingUser.toJSON(),
        tokens,
        autoPassword: existingUser.authProvider === 'phone_auto' ? `basha${cleanPhone.slice(-3)}` : null,
      };
    }

    // Check if there is an unclaimed SMS received in the last 24 hours with amount >= minThreshold
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const unclaimedSms = await IncomingSms.findOne({
      senderNumber: cleanPhone,
      monthYear,
      isClaimed: false,
      amount: { $gte: minThreshold },
      receivedAt: { $gte: twentyFourHoursAgo },
    }).sort({ receivedAt: -1 });

    if (unclaimedSms) {
      // Match found right away!
      const userResult = await this.activateOrRegisterPaidUser(cleanPhone, monthYear);

      unclaimedSms.isClaimed = true;
      unclaimedSms.claimedByUserId = userResult.user._id || userResult.user.id;
      unclaimedSms.claimedAt = new Date();
      await unclaimedSms.save();

      return {
        matched: true,
        isNewUser: userResult.isNewUser,
        message: 'অভিনন্দন! এখন ৩০ দিন অ্যাপের সব বাড়িওয়ালাকে সরাসরি কল দিতে পারবেন।',
        user: userResult.user,
        tokens: userResult.tokens,
        autoPassword: userResult.autoPassword,
      };
    }

    // No matching SMS yet. Queue into PendingVerification for live matching!
    await PendingVerification.findOneAndUpdate(
      { phoneNumber: cleanPhone, monthYear },
      {
        status: 'WAITING',
        deviceId,
        createdAt: new Date(),
      },
      { upsert: true, new: true }
    );

    return {
      matched: false,
      waiting: true,
      phoneNumber: cleanPhone,
      pollIntervalMs: 4000,
      message: 'পেমেন্ট ভেরিফাই করা হচ্ছে... বিকাশ নেটওয়ার্কের কারণে ২০-৬০ সেকেন্ড সময় লাগতে পারে। পেজটিতে অপেক্ষা করুন।',
    };
  }

  /**
   * Poll verification status (called by app every 4-5 seconds while waiting)
   */
  async checkVerificationStatus(phoneNumber) {
    const cleanPhone = this.normalizePhoneNumber(phoneNumber);
    const monthYear = this.getCurrentMonthYear();

    const pending = await PendingVerification.findOne({
      phoneNumber: cleanPhone,
      monthYear,
    }).sort({ updatedAt: -1 });

    if (!pending) {
      return {
        matched: false,
        waiting: false,
        message: 'কোনো পেন্ডিং ভেরিফিকেশন পাওয়া যায়নি।',
      };
    }

    if (pending.status === 'MATCHED') {
      const user = await User.findById(pending.matchedUserId);
      return {
        matched: true,
        waiting: false,
        message: `পেমেন্ট সফলভাবে ভেরিফাইড হয়েছে! পুরো ${this.getBengaliMonthName()} মাস আনলিমিটেড বাসা দেখুন।`,
        user: user ? user.toJSON() : null,
        token: pending.token,
        autoPassword: pending.autoPassword,
      };
    }

    // If still WAITING, check if an SMS just arrived and can be matched right now
    const minThreshold = this.getMinSubscriptionThreshold();
    const unclaimedSms = await IncomingSms.findOne({
      senderNumber: cleanPhone,
      monthYear,
      isClaimed: false,
      amount: { $gte: minThreshold },
    }).sort({ receivedAt: -1 });

    if (unclaimedSms) {
      const userResult = await this.activateOrRegisterPaidUser(cleanPhone, monthYear);

      unclaimedSms.isClaimed = true;
      unclaimedSms.claimedByUserId = userResult.user._id || userResult.user.id;
      unclaimedSms.claimedAt = new Date();
      await unclaimedSms.save();

      pending.status = 'MATCHED';
      pending.matchedSmsId = unclaimedSms._id;
      pending.matchedUserId = userResult.user._id || userResult.user.id;
      pending.autoPassword = userResult.autoPassword;
      pending.token = userResult.tokens.accessToken;
      await pending.save();

      return {
        matched: true,
        waiting: false,
        message: `পেমেন্ট সফলভাবে ভেরিফাইড হয়েছে! পুরো ${this.getBengaliMonthName()} মাস আনলিমিটেড বাসা দেখুন।`,
        user: userResult.user,
        token: userResult.tokens.accessToken,
        autoPassword: userResult.autoPassword,
      };
    }

    return {
      matched: false,
      waiting: true,
      message: 'ভেরিফাই চলছে, অনুগ্রহ করে অপেক্ষা করুন...',
    };
  }

  /**
   * Return dynamic month & pricing configuration for the app
   */
  getPricingConfig() {
    const now = new Date();
    const monthName = this.getBengaliMonthName(now);
    const monthYear = this.getCurrentMonthYear(now);
    const cfg = cachedConfig || {};

    const feeAmount = this.getEffectiveFeeAmount();

    return {
      mode: this.getAppMode(),
      isPaymentEnabled: this.isPaymentEnabled(),
      feeAmount,
      currency: 'BDT',
      currencySymbol: '৳',
      currentMonthName: monthName,
      currentMonthYear: monthYear,
      bKashNumber: cfg.bKashNumber || process.env.BKASH_PERSONAL_NUMBER || '01306070598',
      nagadNumber: cfg.nagadNumber || process.env.NAGAD_PERSONAL_NUMBER || '01306070598',
      whatsAppNumber: cfg.whatsAppNumber || process.env.WHATSAPP_SUPPORT_NUMBER || '01312757668',
      paymentType: 'Send Money (পার্সোনাল)',
      title: `মাত্র ${feeAmount} টাকায় ৩০ দিন সব বাড়িওয়ালাকে সরাসরি কল`,
      complianceHeading: 'মাঠপর্যায়ে টু-লেট সংগ্রহ ও বাড়িওয়ালার সাথে সরাসরি কানেকশন সার্ভিস চার্জ',
      emotionalHook:
        `মাত্র ${feeAmount} টাকায় ৩০ দিন অ্যাপের সব বাসা ও সামনে আসা নতুন সব বাসার বাড়িওয়ালাকে সরাসরি কল দিন।`,
      freeGuestLimit: (cfg?.freeGuestLimit !== undefined && cfg?.freeGuestLimit !== null)
        ? Number(cfg.freeGuestLimit)
        : ((env.GUEST_FREE_CONTACT_LIMIT !== undefined && env.GUEST_FREE_CONTACT_LIMIT !== '')
            ? Number(env.GUEST_FREE_CONTACT_LIMIT)
            : 3),
      noticeBanner: cfg.noticeBanner || '',
    };
  }
}

module.exports = new PaymentService();

