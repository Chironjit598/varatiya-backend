const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const User = require('../auth/user.model');
const Property = require('../property/property.model');
const PropertyReport = require('../property/propertyReport.model');
const GuestDeviceTracking = require('../property/guestDeviceTracking.model');
const PendingVerification = require('../payment/pendingVerification.model');
const IncomingSms = require('../payment/incomingSms.model');
const UserInterest = require('../notification/userInterest.model');
const paymentService = require('../payment/payment.service');
const AppConfig = require('./appConfig.model');
const CrmLead = require('./crmLead.model');
const PushLog = require('./pushLog.model');
const HomeServiceBooking = require('../homeService/homeService.model');
const HouseHunterRequest = require('../houseHunter/houseHunter.model');
const ChatSession = require('../chat/chatSession.model');
const SearchDemandLog = require('../chat/searchDemandLog.model');
const { sendFcmPushNotification, isFirebaseInitialized } = require('../../config/firebase');
const locationHelper = require('../../utils/locationHelper');
const { formatPlatformMeta } = require('../../utils/platformHelper');

class AdminService {
  /**
   * Helper to get Bangladesh (UTC+6) Start of Day
   */
  getStartOfTodayBST() {
    const now = new Date();
    const nowBST = new Date(now.getTime() + 6 * 3600 * 1000);
    return new Date(
      Date.UTC(nowBST.getUTCFullYear(), nowBST.getUTCMonth(), nowBST.getUTCDate(), 0, 0, 0) -
        6 * 3600 * 1000
    );
  }

  getEndOfMonthBST() {
    const now = new Date();
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    return new Date(nextMonth.getTime() - 1);
  }

  /**
   * Build MongoDB date range { $gte, $lte } in Bangladesh Time (UTC+6)
   */
  getDateRangeBST(dateFilter = 'all', customDate = '') {
    const startToday = this.getStartOfTodayBST();
    const now = new Date();

    if (dateFilter === 'today') {
      return { $gte: startToday, $lte: now };
    }
    if (dateFilter === 'yesterday') {
      const startYesterday = new Date(startToday.getTime() - 24 * 3600 * 1000);
      const endYesterday = new Date(startToday.getTime() - 1);
      return { $gte: startYesterday, $lte: endYesterday };
    }
    if (dateFilter === 'last7days') {
      const start7 = new Date(startToday.getTime() - 6 * 24 * 3600 * 1000);
      return { $gte: start7, $lte: now };
    }
    if (dateFilter === 'thisMonth') {
      const nowBST = new Date(now.getTime() + 6 * 3600 * 1000);
      const startMonth = new Date(
        Date.UTC(nowBST.getUTCFullYear(), nowBST.getUTCMonth(), 1, 0, 0, 0) - 6 * 3600 * 1000
      );
      return { $gte: startMonth, $lte: now };
    }
    if (dateFilter === 'custom' && customDate && /^\d{4}-\d{2}-\d{2}$/.test(String(customDate).trim())) {
      const [y, m, d] = String(customDate).trim().split('-').map(Number);
      const startMs = Date.UTC(y, m - 1, d, 0, 0, 0) - 6 * 3600 * 1000;
      const endMs = startMs + 24 * 3600 * 1000 - 1;
      return { $gte: new Date(startMs), $lte: new Date(endMs) };
    }
    return null;
  }

  /**
   * Admin Login via Phone + Password only.
   * The shared PIN / passkey login was removed: a short shared PIN could be brute-forced.
   */
  async adminLogin({ phoneNumber, password }) {
    await paymentService.loadConfig();

    if (!phoneNumber || !password) {
      throw new Error('মোবাইল নম্বর ও পাসওয়ার্ড দিন');
    }

    const cleanPhone = paymentService.normalizePhoneNumber(phoneNumber);
    const user = await User.findOne({ phoneNumber: cleanPhone }).select('+password');

    if (!user) {
      throw new Error('এই নম্বরে কোনো এডমিন একাউন্ট পাওয়া যায়নি');
    }

    if (user.role !== 'bachelor_admin' && user.role !== 'manager' && cleanPhone !== '01306070598') {
      throw new Error('এই একাউন্টটির এডমিন প্যানেলে প্রবেশের অনুমতি নেই');
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      throw new Error('ভুল পাসওয়ার্ড। আবার চেষ্টা করুন');
    }

    const token = jwt.sign(
      {
        id: user._id.toString(),
        phoneNumber: user.phoneNumber,
        role: user.role,
        isAdmin: true,
      },
      env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    return {
      success: true,
      token,
      user: {
        id: user._id,
        name: user.name,
        phoneNumber: user.phoneNumber,
        role: user.role,
      },
    };
  }

  /**
   * Comprehensive stats for the Admin Dashboard
   */
  async getDashboardStats() {
    await paymentService.loadConfig();
    const startOfToday = this.getStartOfTodayBST();
    const currentMonthYear = paymentService.getCurrentMonthYear();

    const [
      totalUsers,
      todayUsers,
      recentUsers,
      paidUsers,
      totalProperties,
      todayProperties,
      limitDevicesRaw,
      recentSms,
      recentPending,
      totalReports,
      activeReports,
      todayFollowUpsCount,
      totalHomeServices,
      pendingHomeServices,
    ] = await Promise.all([
      User.countDocuments(),
      User.find({ createdAt: { $gte: startOfToday } })
        .sort({ createdAt: -1 })
        .select('name phoneNumber role isPaid paidMonth createdAt'),
      User.find()
        .sort({ createdAt: -1 })
        .limit(20)
        .select('name phoneNumber role isPaid paidMonth createdAt'),
      User.find({ isPaid: true, paidMonth: currentMonthYear })
        .sort({ updatedAt: -1 })
        .select('name phoneNumber role isPaid paidMonth paidUntil updatedAt'),
      Property.countDocuments(),
      Property.countDocuments({ createdAt: { $gte: startOfToday } }),
      GuestDeviceTracking.find({ count: { $gte: 3 } }).sort({ updatedAt: -1 }),
      IncomingSms.find().sort({ receivedAt: -1 }).limit(10),
      PendingVerification.find().sort({ createdAt: -1 }).limit(10),
      PropertyReport.countDocuments(),
      PropertyReport.countDocuments({ status: 'ACTIVE' }),
      CrmLead.countDocuments({
        nextFollowUpDate: { $lte: new Date(startOfToday.getTime() + 24 * 3600 * 1000 - 1) },
      }),
      HomeServiceBooking.countDocuments(),
      HomeServiceBooking.countDocuments({ negotiationStatus: 'pending' }),
    ]);

    // Build enriched limit reached devices
    const enrichedLimitDevices = [];
    for (const dev of limitDevicesRaw) {
      const props = await Property.find({ _id: { $in: dev.viewedPropertyIds } })
        .select('title area rentPrice contactPhone landlordPhone propertyCode')
        .lean();

      let matchedPhone = dev.phoneNumber || null;
      let matchedUserName = dev.userName || null;
      let isPaid = false;

      if (!matchedPhone) {
        const pending = await PendingVerification.findOne({ deviceId: dev.deviceId });
        if (pending?.phoneNumber) matchedPhone = pending.phoneNumber;
      }

      if (!matchedPhone) {
        const interest = await UserInterest.findOne({ deviceId: dev.deviceId });
        if (interest?.userId) {
          const u = await User.findById(interest.userId).select('name phoneNumber isPaid');
          if (u) {
            matchedPhone = u.phoneNumber;
            matchedUserName = u.name;
            isPaid = u.isPaid;
          }
        }
      }

      if (matchedPhone && (!matchedUserName || !isPaid)) {
        const u = await User.findOne({ phoneNumber: matchedPhone }).select('name phoneNumber isPaid');
        if (u) {
          matchedUserName = u.name;
          isPaid = u.isPaid;
        }
      }

      let crmLead = null;
      if (matchedPhone) {
        crmLead = await CrmLead.findOne({ phoneNumber: matchedPhone }).lean();
      }

      enrichedLimitDevices.push({
        deviceId: dev.deviceId,
        shortDeviceId: dev.deviceId.slice(-10),
        count: dev.count,
        monthYear: dev.monthYear,
        updatedAt: dev.updatedAt,
        matchedPhone,
        matchedUserName: matchedUserName || null,
        isPaid: Boolean(isPaid),
        customLimit: dev.customLimit || crmLead?.customLimit || null,
        crmPriority: crmLead?.priority || 'MEDIUM',
        crmStatus: crmLead?.leadStatus || 'NEW',
        crmNextFollowUp: crmLead?.nextFollowUpDate || null,
        crmLatestNote: crmLead?.latestNote || '',
        properties: props.map((p) => ({
          id: p._id,
          propertyCode: p.propertyCode || '',
          title: p.title,
          area: p.area,
          rent: p.rentPrice || 'আলোচনা সাপেক্ষে',
          phone: p.contactPhone || p.landlordPhone,
        })),
      });
    }

    const pricing = paymentService.getPricingConfig();

    return {
      summary: {
        totalUsers,
        todayUsersCount: todayUsers.length,
        limitReachedCount: limitDevicesRaw.length,
        paidUsersCount: paidUsers.length,
        totalProperties,
        todayPropertiesCount: todayProperties,
        totalReports,
        activeReports,
        todayFollowUpsCount: todayFollowUpsCount || 0,
        totalHomeServices: totalHomeServices || 0,
        pendingHomeServices: pendingHomeServices || 0,
        appMode: paymentService.getAppMode(),
        isPaymentEnabled: paymentService.isPaymentEnabled(),
        currentMonthYear,
        bengaliMonth: paymentService.getBengaliMonthName(),
        serverTimeBST: new Date().toLocaleString('en-US', { timeZone: 'Asia/Dhaka' }),
        pricing,
      },
      limitReachedDevices: enrichedLimitDevices,
      todayUsers,
      recentUsers,
      paidUsers,
      recentSms,
      recentPending,
    };
  }

  /**
   * User Management: Search & filter users
   */
  async getAllUsers({
    search,
    filter,
    dateFilter = 'all',
    customDate = '',
    activityFilter = 'all',
    platformFilter = 'all',
    page = 1,
    limit = 50,
  }) {
    const query = {};
    const currentMonthYear = paymentService.getCurrentMonthYear();

    const effectiveDateFilter = (filter === 'today' || filter === 'yesterday') ? filter : dateFilter;
    const regRange = this.getDateRangeBST(effectiveDateFilter, customDate);
    if (regRange) {
      query.createdAt = regRange;
    }

    const activeRange = this.getDateRangeBST(activityFilter, '');
    if (activeRange) {
      query.lastActiveAt = activeRange;
    }

    if (platformFilter === 'both') {
      query.platformsUsed = { $all: ['app', 'web'] };
    } else if (platformFilter === 'web') {
      query.$and = query.$and || [];
      query.$and.push({
        $or: [{ platformsUsed: 'web' }, { lastPlatform: 'web' }],
      });
    } else if (platformFilter === 'web_only') {
      query.platformsUsed = { $all: ['web'], $nin: ['app'] };
    } else if (platformFilter === 'app') {
      query.$and = query.$and || [];
      query.$and.push({
        $or: [
          { platformsUsed: 'app' },
          { platformsUsed: { $exists: false } },
          { platformsUsed: { $size: 0 } },
        ],
      });
    }

    if (filter === 'paid') {
      query.isPaid = true;
      query.paidMonth = currentMonthYear;
    } else if (filter === 'free') {
      query.$or = [
        { isPaid: false },
        { isPaid: { $exists: false } },
        { paidMonth: { $ne: currentMonthYear } },
      ];
    }

    if (search && search.trim()) {
      const term = search.trim();
      query.$and = query.$and || [];
      query.$and.push({
        $or: [
          { phoneNumber: { $regex: term, $options: 'i' } },
          { name: { $regex: term, $options: 'i' } },
        ],
      });
    }

    const skip = (Math.max(1, parseInt(page)) - 1) * parseInt(limit);
    const [total, users] = await Promise.all([
      User.countDocuments(query),
      User.find(query)
        .sort(activityFilter !== 'all' ? { lastActiveAt: -1, createdAt: -1 } : { createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .select('name phoneNumber role isPaid paidMonth paidUntil createdAt lastActiveAt platformsUsed lastPlatform lastAppActiveAt lastWebActiveAt'),
    ]);

    // Enrich users with viewed property count & CRM correlation
    const enrichedUsers = await Promise.all(
      users.map(async (u) => {
        const uObj = u.toObject();
        try {
          // 1. Gather all deviceIds associated with this user
          const [uInterests, gTrackings] = await Promise.all([
            UserInterest.find({ userId: u._id }).select('deviceId viewedProperties').lean(),
            GuestDeviceTracking.find({
              $or: [{ userId: u._id }, { phoneNumber: u.phoneNumber }],
            })
              .select('deviceId viewedPropertyIds')
              .lean(),
          ]);

          const deviceIds = new Set();
          uInterests.forEach((i) => {
            if (i.deviceId) deviceIds.add(i.deviceId);
          });
          gTrackings.forEach((g) => {
            if (g.deviceId) deviceIds.add(g.deviceId);
          });

          // 2. Query all UserInterest and GuestDeviceTracking records matching userId, phone, or any known deviceId
          const orConditions = [{ userId: u._id }, { phoneNumber: u.phoneNumber }];
          if (deviceIds.size > 0) {
            orConditions.push({ deviceId: { $in: Array.from(deviceIds) } });
          }

          const [allInterests, allGuests] = await Promise.all([
            UserInterest.find({ $or: orConditions }).select('viewedProperties').lean(),
            GuestDeviceTracking.find({ $or: orConditions }).select('viewedPropertyIds').lean(),
          ]);

          const propIdSet = new Set();
          allInterests.forEach((i) => {
            (i.viewedProperties || []).forEach((p) => {
              if (p.propertyId) propIdSet.add(p.propertyId.toString());
            });
          });
          allGuests.forEach((g) => {
            (g.viewedPropertyIds || []).forEach((id) => {
              propIdSet.add(id.toString());
            });
          });

          let crmLead = null;
          if (u.phoneNumber) {
            crmLead = await CrmLead.findOne({ phoneNumber: u.phoneNumber }).lean();
          }
          uObj.customLimit = u.customLimit || crmLead?.customLimit || null;
          uObj.crmPriority = crmLead?.priority || 'MEDIUM';
          uObj.crmStatus = crmLead?.leadStatus || 'NEW';
          uObj.crmNextFollowUp = crmLead?.nextFollowUpDate || null;
          uObj.crmLatestNote = crmLead?.latestNote || '';
          uObj.viewedCount = propIdSet.size;
        } catch {
          uObj.viewedCount = 0;
        }
        Object.assign(uObj, formatPlatformMeta(uObj));
        return uObj;
      })
    );

    return {
      users: enrichedUsers,
      pagination: {
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / parseInt(limit)) || 1,
      },
    };
  }

  /**
   * Get all properties viewed by a specific user with full details
   * Supports either user ObjectId OR 11-digit phoneNumber
   */
  async getUserViewedProperties(userIdOrPhone) {
    let user = null;
    const isPhone = /^\d{11}$/.test(userIdOrPhone);

    if (isPhone) {
      user = await User.findOne({ phoneNumber: userIdOrPhone })
        .select('name phoneNumber role isPaid paidMonth createdAt customLimit')
        .lean();
    } else {
      user = await User.findById(userIdOrPhone)
        .select('name phoneNumber role isPaid paidMonth createdAt customLimit')
        .lean();
    }

    if (!user) {
      if (isPhone) {
        user = {
          _id: userIdOrPhone,
          name: 'গেস্ট ব্রাউজার',
          phoneNumber: userIdOrPhone,
          role: 'Seeker',
          isPaid: false,
          createdAt: new Date(),
        };
      } else {
        throw new Error('ইউজার পাওয়া যায়নি');
      }
    }

    // Gather all linked deviceIds
    const [uInterests, gTrackings] = await Promise.all([
      user._id ? UserInterest.find({ userId: user._id }).select('deviceId').lean() : [],
      user.phoneNumber
        ? GuestDeviceTracking.find({
            $or: [{ phoneNumber: user.phoneNumber }, ...(user._id ? [{ userId: user._id }] : [])],
          })
            .select('deviceId')
            .lean()
        : [],
    ]);

    const deviceIds = new Set();
    uInterests.forEach((i) => {
      if (i.deviceId) deviceIds.add(i.deviceId);
    });
    gTrackings.forEach((g) => {
      if (g.deviceId) deviceIds.add(g.deviceId);
    });

    const queryOr = [];
    if (user.phoneNumber) queryOr.push({ phoneNumber: user.phoneNumber });
    if (user._id) queryOr.push({ userId: user._id });
    if (deviceIds.size > 0) {
      queryOr.push({ deviceId: { $in: Array.from(deviceIds) } });
    }

    const [allInterests, allGuests] = await Promise.all([
      UserInterest.find({ $or: queryOr }).lean(),
      GuestDeviceTracking.find({ $or: queryOr }).lean(),
    ]);

    const viewedMap = new Map(); // propId -> { viewedAt }
    allInterests.forEach((interest) => {
      if (interest?.viewedProperties) {
        interest.viewedProperties.forEach((p) => {
          if (p.propertyId) {
            const key = p.propertyId.toString();
            if (!viewedMap.has(key)) {
              viewedMap.set(key, { viewedAt: p.viewedAt || interest.updatedAt });
            }
          }
        });
      }
    });

    allGuests.forEach((g) => {
      if (g?.viewedPropertyIds) {
        g.viewedPropertyIds.forEach((id) => {
          const key = id.toString();
          if (!viewedMap.has(key)) {
            viewedMap.set(key, { viewedAt: g.updatedAt });
          }
        });
      }
    });

    const propIds = Array.from(viewedMap.keys());
    const properties = await Property.find({ _id: { $in: propIds } })
      .select(
        'propertyCode title description area subArea rentPrice contactPhone landlordPhone landlordName isActive isVerified createdAt'
      )
      .lean();

    const enrichedProperties = properties.map((p) => {
      const meta = viewedMap.get(p._id.toString()) || {};
      return {
        ...p,
        viewedAt: meta.viewedAt || p.createdAt,
      };
    });

    let crmLead = null;
    if (user.phoneNumber) {
      crmLead = await CrmLead.findOne({ phoneNumber: user.phoneNumber }).lean();
    }

    const currentMonthYear = paymentService.getCurrentMonthYear();
    const tracking = await GuestDeviceTracking.findOne({
      $or: queryOr,
      monthYear: currentMonthYear,
    }).lean();

    const cachedLimit = paymentService.getCachedConfig()?.freeGuestLimit;
    const baseLimit = (cachedLimit !== undefined && cachedLimit !== null)
      ? Number(cachedLimit)
      : ((env.GUEST_FREE_CONTACT_LIMIT !== undefined && env.GUEST_FREE_CONTACT_LIMIT !== '')
          ? Number(env.GUEST_FREE_CONTACT_LIMIT)
          : 0);
    const currentLimit = (tracking?.customLimit !== undefined && tracking?.customLimit !== null)
      ? tracking.customLimit
      : ((crmLead?.customLimit !== undefined && crmLead?.customLimit !== null)
          ? crmLead.customLimit
          : ((user.customLimit !== undefined && user.customLimit !== null) ? user.customLimit : baseLimit));
    const currentCount = tracking?.count || 0;

    return {
      user,
      crmLead,
      currentLimit,
      currentCount,
      properties: enrichedProperties,
      totalViews: enrichedProperties.length,
    };
  }

  /**
   * Save or Update CRM Lead details (priority, status, notes, follow-up date, customLimit)
   */
  async saveCrmLead(data) {
    const {
      phoneNumber,
      userName,
      priority,
      leadStatus,
      nextFollowUpDate,
      newNote,
      customLimit,
      adminName = 'Chironjit Roy',
    } = data;

    const cleanPhone = paymentService.normalizePhoneNumber(phoneNumber);
    if (!cleanPhone || cleanPhone.length !== 11) {
      throw new Error('সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন');
    }

    let lead = await CrmLead.findOne({ phoneNumber: cleanPhone });
    if (!lead) {
      lead = new CrmLead({
        phoneNumber: cleanPhone,
        userName: userName || '',
      });
    }

    if (userName) lead.userName = userName;
    if (priority) lead.priority = priority;
    if (leadStatus) lead.leadStatus = leadStatus;

    if (nextFollowUpDate !== undefined) {
      lead.nextFollowUpDate = nextFollowUpDate ? new Date(nextFollowUpDate) : null;
    }

    if (newNote && newNote.trim()) {
      lead.notes.unshift({
        text: newNote.trim(),
        adminName,
        createdAt: new Date(),
      });
      lead.latestNote = newNote.trim();
      lead.lastContactedAt = new Date();
    }

    if (customLimit !== undefined && customLimit !== null && customLimit !== '') {
      const numLimit = parseInt(customLimit);
      if (!isNaN(numLimit)) {
        lead.customLimit = numLimit;
        await Promise.all([
          User.updateMany({ phoneNumber: cleanPhone }, { customLimit: numLimit }),
          GuestDeviceTracking.updateMany({ phoneNumber: cleanPhone }, { customLimit: numLimit }),
        ]);
      }
    }

    if (!lead.userId) {
      const u = await User.findOne({ phoneNumber: cleanPhone }).select('_id name');
      if (u) {
        lead.userId = u._id;
        if (!lead.userName) lead.userName = u.name;
      }
    }

    await lead.save();

    return {
      success: true,
      lead,
      message: `${cleanPhone} এর সিআরএম তথ্য ও নোট সফলভাবে সেভ হয়েছে!`,
    };
  }

  /**
   * Directly set or extend custom free contact limit for a user or device
   */
  async setUserCustomLimit(idOrPhone, limitNumber) {
    const numLimit = parseInt(limitNumber);
    if (isNaN(numLimit) || numLimit < 1) {
      throw new Error('সঠিক লিমিট সংখ্যা দিন (যেমন: ৫ বা ১০)');
    }

    const isPhone = /^\d{11}$/.test(idOrPhone);
    let user = null;
    let cleanPhone = null;

    if (isPhone) {
      cleanPhone = idOrPhone;
      user = await User.findOne({ phoneNumber: cleanPhone });
    } else {
      user = await User.findById(idOrPhone);
      if (user) cleanPhone = user.phoneNumber;
    }

    const updates = [];
    if (user) {
      user.customLimit = numLimit;
      updates.push(user.save());
    }

    if (cleanPhone) {
      updates.push(
        GuestDeviceTracking.updateMany({ phoneNumber: cleanPhone }, { customLimit: numLimit }),
        CrmLead.findOneAndUpdate(
          { phoneNumber: cleanPhone },
          { $set: { customLimit: numLimit } },
          { upsert: true }
        )
      );
    } else if (idOrPhone) {
      updates.push(
        GuestDeviceTracking.updateMany({ deviceId: idOrPhone }, { customLimit: numLimit })
      );
    }

    await Promise.all(updates);

    return {
      success: true,
      customLimit: numLimit,
      message: `ফ্রি নম্বর দেখার লিমিট সফলভাবে ${numLimit}টিতে উন্নীত করা হয়েছে!`,
    };
  }

  /**
   * Get CRM Leads list
   */
  async getCrmLeads({ filter, page = 1, limit = 50 }) {
    const query = {};
    const startOfToday = this.getStartOfTodayBST();
    const endOfToday = new Date(startOfToday.getTime() + 24 * 3600 * 1000 - 1);

    if (filter === 'today') {
      query.nextFollowUpDate = { $lte: endOfToday };
    } else if (filter === 'urgent') {
      query.priority = { $in: ['URGENT', 'HIGH'] };
    } else if (filter === 'pending') {
      query.leadStatus = { $in: ['INTERESTED', 'PAYMENT_PENDING'] };
    }

    const skip = (Math.max(1, parseInt(page)) - 1) * parseInt(limit);
    const [total, leads] = await Promise.all([
      CrmLead.countDocuments(query),
      CrmLead.find(query)
        .sort({ nextFollowUpDate: 1, updatedAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
    ]);

    return {
      leads,
      pagination: {
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / parseInt(limit)) || 1,
      },
    };
  }

  /**
   * Toggle user paid status
   */
  async toggleUserPaid(userId) {
    const user = await User.findById(userId);
    if (!user) throw new Error('ইউজার পাওয়া যায়নি');

    const currentMonthYear = paymentService.getCurrentMonthYear();
    const newStatus = !user.isPaid;

    user.isPaid = newStatus;
    if (newStatus) {
      user.paidMonth = currentMonthYear;
      user.paidUntil = this.getEndOfMonthBST();
    } else {
      user.paidMonth = null;
      user.paidUntil = null;
    }
    await user.save();

    return {
      success: true,
      isPaid: user.isPaid,
      message: `${user.phoneNumber} এর পেইড স্ট্যাটাস ${user.isPaid ? 'সক্রিয় (PAID)' : 'বন্ধ (FREE)'} করা হয়েছে`,
    };
  }

  /**
   * Reset user password
   */
  async resetUserPassword(userId, newPassword = '123456') {
    const user = await User.findById(userId).select('+password');
    if (!user) throw new Error('ইউজার পাওয়া যায়নি');

    user.password = newPassword;
    await user.save();

    return {
      success: true,
      newPassword,
      message: `${user.phoneNumber} এর পাসওয়ার্ড সফলভাবে রিসেট করে '${newPassword}' করা হয়েছে`,
    };
  }

  /**
   * Delete user
   */
  async deleteUser(userId) {
    const user = await User.findById(userId);
    if (!user) throw new Error('ইউজার পাওয়া যায়নি');
    if (user.role === 'bachelor_admin' || user.phoneNumber === '01306070598') {
      throw new Error('এডমিন একাউন্ট ডিলেট করা যাবে না');
    }
    await User.findByIdAndDelete(userId);
    return {
      success: true,
      message: `${user.phoneNumber} (${user.name}) একাউন্টটি সফলভাবে ডিলেট করা হয়েছে`,
    };
  }

  /**
   * Property Management: Search & filter properties
   */
  async getAllProperties({ search, filter, page = 1, limit = 50 }) {
    const query = {};

    if (filter === 'active') {
      query.isActive = true;
    } else if (filter === 'hidden') {
      query.isActive = false;
    }

    if (search && search.trim()) {
      const term = search.trim();
      const orClauses = [
        { title: { $regex: term, $options: 'i' } },
        { area: { $regex: term, $options: 'i' } },
        { subArea: { $regex: term, $options: 'i' } },
        { contactPhone: { $regex: term, $options: 'i' } },
        { landlordPhone: { $regex: term, $options: 'i' } },
      ];
      if (/^\d+$/.test(term)) {
        orClauses.push({ propertyCode: term });
      }
      query.$and = query.$and || [];
      query.$and.push({ $or: orClauses });
    }

    const skip = (Math.max(1, parseInt(page)) - 1) * parseInt(limit);
    const [total, properties] = await Promise.all([
      Property.countDocuments(query),
      Property.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
    ]);

    return {
      properties,
      pagination: {
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / parseInt(limit)) || 1,
      },
    };
  }

  /**
   * Toggle property active/hide
   */
  async togglePropertyActive(propertyId) {
    const prop = await Property.findById(propertyId);
    if (!prop) throw new Error('বিজ্ঞাপন পাওয়া যায়নি');

    prop.isActive = !prop.isActive;
    await prop.save();

    return {
      success: true,
      isActive: prop.isActive,
      message: `বিজ্ঞাপন #${prop.propertyCode || prop._id} এখন ${prop.isActive ? 'সক্রিয় (অ্যাপে দৃশ্যমান)' : 'হাইড/লুকানো (অ্যাপে অদৃশ্য)'}`,
    };
  }

  /**
   * Update property (Admin full edit)
   */
  async updateProperty(propertyId, payload) {
    const prop = await Property.findById(propertyId);
    if (!prop) throw new Error('বিজ্ঞাপনটি পাওয়া যায়নি');

    const updatableFields = [
      'title',
      'buildingName',
      'houseNumber',
      'floorLevel',
      'bedrooms',
      'bathrooms',
      'balconies',
      'area',
      'subArea',
      'goliNumber',
      'detailedAddress',
      'rentPrice',
      'isNegotiable',
      'tenantType',
      'tenantTypes',
      'rentType',
      'description',
      'availableMonth',
      'contactPhone',
      'landlordName',
      'landlordPhone',
      'isMess',
      'isActive',
      'googleMapLocation',
    ];

    updatableFields.forEach((field) => {
      if (payload[field] !== undefined) {
        prop[field] = payload[field];
      }
    });

    if (payload.amenities !== undefined && Array.isArray(payload.amenities)) {
      prop.amenities = payload.amenities;
    }

    if (payload.imageUrls !== undefined && Array.isArray(payload.imageUrls)) {
      prop.imageUrls = payload.imageUrls;
      if (prop.images) {
        prop.images = payload.imageUrls;
      }
    }

    // Format displayPrice
    const price = Number(prop.rentPrice) || 0;
    const isNeg = Boolean(prop.isNegotiable) || price === 0;
    if (isNeg) {
      prop.displayPrice = 'আলোচনা সাপেক্ষে';
    } else if (prop.isMess) {
      prop.displayPrice = `৳ ${price.toLocaleString('en-US')} থেকে শুরু`;
    } else {
      prop.displayPrice = `৳ ${price.toLocaleString('en-US')} / মাস`;
    }

    // Clean phone numbers
    if (prop.contactPhone) {
      prop.contactPhone = String(prop.contactPhone).replace(/[^\d]/g, '');
    }
    if (prop.landlordPhone) {
      prop.landlordPhone = String(prop.landlordPhone).replace(/[^\d]/g, '');
    }
    if (!prop.landlordPhone && prop.contactPhone) {
      prop.landlordPhone = prop.contactPhone;
    }
    if (!prop.contactPhone && prop.landlordPhone) {
      prop.contactPhone = prop.landlordPhone;
    }

    // Tenant types sync
    if (payload.tenantType && (!payload.tenantTypes || !payload.tenantTypes.length)) {
      prop.tenantTypes = [payload.tenantType];
    } else if (Array.isArray(prop.tenantTypes) && prop.tenantTypes.length > 0) {
      prop.tenantType = prop.tenantTypes[0];
    }

    // Coordinates update if area or subArea changed
    if (payload.area !== undefined || payload.subArea !== undefined) {
      const coords = locationHelper.getCoordinatesForArea(prop.area, prop.subArea);
      prop.location = {
        type: 'Point',
        coordinates: coords,
      };
    }

    await prop.save();
    return prop;
  }

  /**
   * Delete property
   */
  async deleteProperty(propertyId) {
    const prop = await Property.findById(propertyId);
    if (!prop) throw new Error('বিজ্ঞাপনটি পাওয়া যায়নি');

    await Property.findByIdAndDelete(propertyId);
    await PropertyReport.deleteMany({ propertyId });

    return {
      success: true,
      message: `বিজ্ঞাপন #${prop.propertyCode || prop._id} সফলভাবে ডিলেট করা হয়েছে`,
    };
  }

  /**
   * Reports Management: Get all property reports
   */
  async getReports() {
    const reports = await PropertyReport.find()
      .sort({ createdAt: -1 })
      .populate('propertyId', 'propertyCode title area subArea rentPrice contactPhone landlordPhone isActive')
      .populate('userId', 'name phoneNumber')
      .lean();

    return reports;
  }

  /**
   * Resolve a report (mark rented or dismiss)
   */
  async resolveReport(reportId, action) {
    const report = await PropertyReport.findById(reportId);
    if (!report) throw new Error('রিপোর্ট পাওয়া যায়নি');

    if (action === 'RENTED') {
      report.status = 'RESOLVED';
      report.resolvedAt = new Date();
      await report.save();
      if (report.propertyId) {
        await Property.findByIdAndUpdate(report.propertyId, { isActive: false });
      }
      return {
        success: true,
        message: 'বাসাটি সফলভাবে "ভাড়া হয়ে গেছে" মার্ক করা হয়েছে এবং অ্যাপ থেকে হাইড করা হয়েছে',
      };
    } else {
      report.status = 'DISMISSED';
      report.resolvedAt = new Date();
      await report.save();
      return {
        success: true,
        message: 'রিপোর্টটি বাতিল (Dismissed) করা হয়েছে',
      };
    }
  }

  /**
   * App Configuration
   */
  async getAppConfig() {
    await paymentService.loadConfig();
    let config = await AppConfig.findOne({ key: 'main_config' });
    if (!config) {
      config = await AppConfig.create({ key: 'main_config' });
    }
    return config;
  }

  async updateAppConfig(data) {
    const allowed = [
      'appMode',
      'bKashNumber',
      'nagadNumber',
      'whatsAppNumber',
      'feeAmount',
      'freeGuestLimit',
      'adminPasskey',
      'noticeBanner',
    ];
    const update = {};
    for (const key of allowed) {
      if (data[key] !== undefined) {
        update[key] = data[key];
      }
    }

    const updated = await AppConfig.findOneAndUpdate(
      { key: 'main_config' },
      { $set: update },
      { upsert: true, new: true }
    );

    paymentService.setCachedConfig(updated.toObject());

    return {
      success: true,
      config: updated,
      message: 'অ্যাপ কনফিগারেশন সফলভাবে আপডেট হয়েছে',
    };
  }

  /**
   * Toggle App Mode (Review vs Live)
   */
  async setAppMode(mode) {
    return paymentService.setAppMode(mode);
  }

  /**
   * Manually approve / unlock a customer by phone number
   */
  async manualApproveUser(phoneNumber) {
    const monthYear = paymentService.getCurrentMonthYear();
    const cleanPhone = paymentService.normalizePhoneNumber(phoneNumber);

    if (!cleanPhone || cleanPhone.length !== 11) {
      throw new Error('সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন');
    }

    const effectiveFee = paymentService.getEffectiveFeeAmount();
    const fakeSms = await IncomingSms.create({
      senderNumber: cleanPhone,
      amount: effectiveFee,
      trxId: 'ADMIN_' + Date.now().toString().slice(-6),
      rawSms: `Admin Manual Approval for Tk ${effectiveFee} from ${cleanPhone}`,
      provider: 'BKASH',
      isClaimed: true,
      monthYear,
      receivedAt: new Date(),
    });

    const userResult = await paymentService.activateOrRegisterPaidUser(cleanPhone, monthYear);
    fakeSms.claimedByUserId = userResult.user._id || userResult.user.id;
    await fakeSms.save();

    const pending = await PendingVerification.findOne({ phoneNumber: cleanPhone, monthYear });
    if (pending) {
      pending.status = 'MATCHED';
      pending.matchedSmsId = fakeSms._id;
      pending.matchedUserId = userResult.user._id || userResult.user.id;
      pending.autoPassword = userResult.autoPassword;
      pending.token = userResult.tokens.accessToken;
      await pending.save();
    }

    return {
      success: true,
      user: userResult.user,
      autoPassword: userResult.autoPassword,
      message: `${cleanPhone} নম্বরটি সফলভাবে আনলক ও পেইড করা হয়েছে!`,
    };
  }

  /**
   * Helper to resolve distinct FCM tokens by audience filter
   */
  async _resolveAudienceTokens(targetAudience = 'ALL', specificPhone = null) {
    const tokens = new Set();

    if (targetAudience === 'SPECIFIC_PHONE' && specificPhone) {
      const cleanPhone = String(specificPhone).trim();
      const user = await User.findOne({ phoneNumber: cleanPhone }).select('fcmToken _id').lean();
      if (user?.fcmToken) tokens.add(user.fcmToken);

      // Check linked device trackings and user interests
      const gTrackings = await GuestDeviceTracking.find({ phoneNumber: cleanPhone }).select('deviceId').lean();
      const deviceIds = gTrackings.map((g) => g.deviceId).filter(Boolean);
      const orConditions = [{ phoneNumber: cleanPhone }];
      if (user?._id) orConditions.push({ userId: user._id });
      if (deviceIds.length) orConditions.push({ deviceId: { $in: deviceIds } });

      const interests = await UserInterest.find({ $or: orConditions }).select('fcmToken').lean();
      interests.forEach((i) => {
        if (i.fcmToken) tokens.add(i.fcmToken);
      });

      return Array.from(tokens).filter(Boolean);
    }

    if (targetAudience === 'ALL') {
      const [userTokens, interestTokens] = await Promise.all([
        User.find({ fcmToken: { $ne: null, $exists: true } }).select('fcmToken').lean(),
        UserInterest.find({ fcmToken: { $ne: null, $exists: true } }).select('fcmToken').lean(),
      ]);
      userTokens.forEach((u) => { if (u.fcmToken) tokens.add(u.fcmToken); });
      interestTokens.forEach((i) => { if (i.fcmToken) tokens.add(i.fcmToken); });
      return Array.from(tokens).filter(Boolean);
    }

    if (targetAudience === 'TODAY') {
      const now = new Date();
      const startOfDayBST = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), -6, 0, 0, 0));
      const todayUsers = await User.find({ createdAt: { $gte: startOfDayBST } }).select('fcmToken _id').lean();
      const todayUserIds = todayUsers.map((u) => u._id);
      todayUsers.forEach((u) => { if (u.fcmToken) tokens.add(u.fcmToken); });

      const todayInterests = await UserInterest.find({
        $or: [{ userId: { $in: todayUserIds } }, { updatedAt: { $gte: startOfDayBST } }],
      })
        .select('fcmToken')
        .lean();
      todayInterests.forEach((i) => { if (i.fcmToken) tokens.add(i.fcmToken); });
      return Array.from(tokens).filter(Boolean);
    }

    if (targetAudience === 'LIMIT_REACHED') {
      const limitDevices = await GuestDeviceTracking.find({ count: { $gte: 3 }, isPaid: { $ne: true } }).lean();
      const limitPhones = limitDevices.map((d) => d.phoneNumber).filter(Boolean);
      const limitDeviceIds = limitDevices.map((d) => d.deviceId).filter(Boolean);

      const [limitUsers, limitInterests] = await Promise.all([
        User.find({ $or: [{ phoneNumber: { $in: limitPhones } }, { isPaid: false }] }).select('fcmToken').lean(),
        UserInterest.find({ deviceId: { $in: limitDeviceIds } }).select('fcmToken').lean(),
      ]);

      limitUsers.forEach((u) => { if (u.fcmToken) tokens.add(u.fcmToken); });
      limitInterests.forEach((i) => { if (i.fcmToken) tokens.add(i.fcmToken); });
      return Array.from(tokens).filter(Boolean);
    }

    if (targetAudience === 'PAID') {
      const paidUsers = await User.find({ isPaid: true }).select('fcmToken').lean();
      paidUsers.forEach((u) => { if (u.fcmToken) tokens.add(u.fcmToken); });
      return Array.from(tokens).filter(Boolean);
    }

    if (targetAudience === 'UNPAID') {
      const unpaidUsers = await User.find({ isPaid: { $ne: true } }).select('fcmToken').lean();
      unpaidUsers.forEach((u) => { if (u.fcmToken) tokens.add(u.fcmToken); });
      return Array.from(tokens).filter(Boolean);
    }

    return Array.from(tokens).filter(Boolean);
  }

  /**
   * Calculate audience token count based on filter
   */
  async getAudienceCount(targetAudience = 'ALL', specificPhone = null) {
    const tokens = await this._resolveAudienceTokens(targetAudience, specificPhone);
    return {
      targetAudience,
      specificPhone,
      tokenCount: tokens.length,
      isFirebaseActive: isFirebaseInitialized(),
    };
  }

  /**
   * Send Broadcast Push Notification
   */
  async sendBroadcastPushNotification({ title, body, targetAudience = 'ALL', specificPhone = null, adminName = 'Admin' }) {
    if (!title || !title.trim()) throw new Error('নোটিফিকেশনের শিরোনাম (Title) দিন');
    if (!body || !body.trim()) throw new Error('নোটিফিকেশনের বিবরণ (Body) দিন');

    const cleanTitle = title.trim();
    const cleanBody = body.trim();

    const tokens = await this._resolveAudienceTokens(targetAudience, specificPhone);
    if (!tokens.length) {
      throw new Error('এই ফিল্টারে কোনো সক্রিয় ডিভাইসের পুশ টোকেন পাওয়া যায়নি');
    }

    let successCount = 0;
    let failedCount = 0;

    // Send with concurrency control (10 at a time)
    const BATCH_SIZE = 10;
    for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
      const chunk = tokens.slice(i, i + BATCH_SIZE);
      const results = await Promise.allSettled(
        chunk.map((tok) =>
          sendFcmPushNotification({
            token: tok,
            title: cleanTitle,
            body: cleanBody,
            data: {
              type: 'ADMIN_BROADCAST',
              targetAudience,
              click_action: 'FLUTTER_NOTIFICATION_CLICK',
            },
          })
        )
      );

      results.forEach((r) => {
        if (r.status === 'fulfilled' && r.value?.success) {
          successCount++;
        } else {
          failedCount++;
        }
      });
    }

    // Save Push Log
    const log = await PushLog.create({
      title: cleanTitle,
      body: cleanBody,
      targetAudience,
      specificPhone: targetAudience === 'SPECIFIC_PHONE' ? specificPhone : null,
      targetCount: tokens.length,
      successCount,
      failedCount,
      sentBy: adminName,
    });

    return {
      logId: log._id,
      targetAudience,
      targetCount: tokens.length,
      successCount,
      failedCount,
      isFirebaseActive: isFirebaseInitialized(),
      message: `${tokens.length}টি টার্গেট ডিভাইসের মধ্যে ${successCount}টিতে নোটিফিকেশন সফলভাবে পাঠানো হয়েছে`,
    };
  }

  /**
   * Get push notification history logs
   */
  async getPushLogs({ page = 1, limit = 15 } = {}) {
    const skip = (Math.max(1, parseInt(page)) - 1) * parseInt(limit);
    const [total, logs] = await Promise.all([
      PushLog.countDocuments(),
      PushLog.find().sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit)).lean(),
    ]);

    return {
      logs,
      pagination: {
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / parseInt(limit)) || 1,
      },
    };
  }

  /**
   * Demand Insights: Unfulfilled / Missed Searches (Chatbot + App Search/Filter)
   */
  async getDemandInsights({
    source = 'all',
    onlyUnmatched = 'true',
    onlyIdentified = 'false',
    accountFilter = 'all',
    dateFilter = 'all',
    customDate = '',
    area = '',
    page = 1,
    limit = 25,
  } = {}) {
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(60, Math.max(1, parseInt(limit, 10) || 25));
    const skip = (safePage - 1) * safeLimit;

    const filter = {};
    const dateRange = this.getDateRangeBST(dateFilter, customDate);
    if (dateRange) {
      filter.createdAt = dateRange;
    }
    if (accountFilter && accountFilter !== 'all') {
      const accRange = this.getDateRangeBST(accountFilter, '');
      if (accRange) {
        const accUsers = await User.find({ createdAt: accRange }).select('_id phoneNumber').lean();
        const accIds = accUsers.map((u) => u._id);
        const accPhones = accUsers.map((u) => u.phoneNumber).filter(Boolean);
        filter.$and = (filter.$and || []).concat([
          {
            $or: [
              { userId: { $in: accIds } },
              ...(accPhones.length > 0 ? [{ userPhone: { $in: accPhones } }] : []),
            ],
          },
        ]);
      }
    }
    if (source === 'chatbot' || source === 'app_search') {
      filter.source = source;
    }
    if (onlyUnmatched === 'true' || onlyUnmatched === true) {
      filter.isUnmatched = true;
    }
    if (onlyIdentified === 'true' || onlyIdentified === true) {
      filter.$and = (filter.$and || []).concat([
        { $or: [{ userId: { $ne: null } }, { userPhone: { $nin: ['', null] } }] },
      ]);
    }
    if (area && String(area).trim()) {
      const rx = new RegExp(String(area).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$and = (filter.$and || []).concat([
        { $or: [{ area: rx }, { subArea: rx }, { queryText: rx }] },
      ]);
    }

    const startOfToday = this.getStartOfTodayBST();
    const [
      total,
      rawItems,
      totalUnmatchedAll,
      totalUnmatchedToday,
      chatbotUnmatchedCount,
      searchUnmatchedCount,
      topUnmetAreasRaw,
    ] = await Promise.all([
      SearchDemandLog.countDocuments(filter),
      SearchDemandLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(safeLimit).lean(),
      SearchDemandLog.countDocuments({ isUnmatched: true }),
      SearchDemandLog.countDocuments({ isUnmatched: true, createdAt: { $gte: startOfToday } }),
      SearchDemandLog.countDocuments({ isUnmatched: true, source: 'chatbot' }),
      SearchDemandLog.countDocuments({ isUnmatched: true, source: 'app_search' }),
      SearchDemandLog.aggregate([
        { $match: { isUnmatched: true, area: { $nin: ['', null] } } },
        { $group: { _id: '$area', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 10 },
      ]),
    ]);

    const userIds = rawItems.map((i) => i.userId).filter(Boolean);
    const deviceIds = Array.from(new Set(rawItems.map((i) => i.deviceId).filter(Boolean)));
    const sessionIds = Array.from(new Set(rawItems.map((i) => i.sessionId).filter(Boolean)));

    const [users, interestsByUser, interestsByDevice, guestTrackings, chatSessions] = await Promise.all([
      userIds.length > 0
        ? User.find({ _id: { $in: userIds } }).select('name phoneNumber isPaid role createdAt').lean()
        : [],
      userIds.length > 0
        ? UserInterest.find({ userId: { $in: userIds } }).select('userId deviceId summary viewedProperties').lean()
        : [],
      deviceIds.length > 0
        ? UserInterest.find({ deviceId: { $in: deviceIds } })
            .populate('userId', 'name phoneNumber isPaid role createdAt')
            .select('userId deviceId fcmToken summary viewedProperties')
            .lean()
        : [],
      deviceIds.length > 0
        ? GuestDeviceTracking.find({ deviceId: { $in: deviceIds } })
            .populate('userId', 'name phoneNumber isPaid role createdAt')
            .select('deviceId userId phoneNumber')
            .lean()
        : [],
      sessionIds.length > 0
        ? ChatSession.find({ sessionId: { $in: sessionIds } })
            .populate('userId', 'name phoneNumber isPaid role createdAt')
            .select('sessionId userId userName userPhone')
            .lean()
        : [],
    ]);

    const fcmTokens = Array.from(new Set(interestsByDevice.map((i) => i.fcmToken).filter(Boolean)));
    const usersByFcm = fcmTokens.length > 0
      ? await User.find({ fcmToken: { $in: fcmTokens } }).select('name phoneNumber isPaid role createdAt fcmToken').lean()
      : [];

    const userMap = new Map();
    users.forEach((u) => userMap.set(u._id.toString(), u));
    const userByFcmMap = new Map();
    usersByFcm.forEach((u) => {
      if (u.fcmToken) userByFcmMap.set(u.fcmToken, u);
    });

    const interestByUserMap = new Map();
    interestsByUser.forEach((i) => {
      if (i.userId) interestByUserMap.set(i.userId.toString(), i);
    });

    const interestByDeviceMap = new Map();
    interestsByDevice.forEach((i) => {
      if (i.deviceId) interestByDeviceMap.set(i.deviceId, i);
    });

    const guestByDeviceMap = new Map();
    guestTrackings.forEach((g) => {
      if (g.deviceId && (g.phoneNumber || g.userId)) guestByDeviceMap.set(g.deviceId, g);
    });

    const chatBySidMap = new Map();
    chatSessions.forEach((c) => {
      if (c.sessionId) chatBySidMap.set(c.sessionId, c);
    });

    const items = rawItems.map((item) => {
      let u = item.userId ? userMap.get(item.userId.toString()) : null;
      const devInt = item.deviceId ? interestByDeviceMap.get(item.deviceId) : null;
      if (!u && devInt?.userId && typeof devInt.userId === 'object') {
        u = devInt.userId;
      }
      if (!u && devInt?.fcmToken) {
        u = userByFcmMap.get(devInt.fcmToken) || null;
      }
      const gTrack = item.deviceId ? guestByDeviceMap.get(item.deviceId) : null;
      if (!u && gTrack?.userId && typeof gTrack.userId === 'object') {
        u = gTrack.userId;
      }
      const cSess = item.sessionId ? chatBySidMap.get(item.sessionId) : null;
      if (!u && cSess?.userId && typeof cSess.userId === 'object') {
        u = cSess.userId;
      }

      const intDoc = (u?._id ? interestByUserMap.get(u._id.toString()) : null) || devInt;
      const resolvedPhone = u?.phoneNumber || item.userPhone || gTrack?.phoneNumber || cSess?.userPhone || '';
      const resolvedName = u?.name || item.userName || cSess?.userName || (resolvedPhone ? 'গ্রাহক' : 'অশনাক্তকৃত (পুরোনো অ্যাপ)');

      return {
        ...item,
        resolvedUserId: u?._id?.toString() || (item.userId ? item.userId.toString() : ''),
        resolvedName,
        resolvedPhone,
        isPaid: Boolean(u?.isPaid),
        userCreatedAt: u?.createdAt || null,
        viewedCount: intDoc?.viewedProperties?.length || 0,
      };
    });

    return {
      summary: {
        totalUnmatchedAll,
        totalUnmatchedToday,
        chatbotUnmatchedCount,
        searchUnmatchedCount,
        topUnmetAreas: topUnmetAreasRaw.map((a) => ({ area: a._id, count: a.count })),
      },
      items,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  }

  /**
   * Recent User Property Views ("কোন ইউজার কোন বাসা দেখেছে")
   * Resolves real users via userId, deviceId, GuestDeviceTracking, and FCM token; deduplicates viewed houses.
   */
  async getRecentUserViews({
    page = 1,
    limit = 25,
    area = '',
    phone = '',
    onlyIdentified = 'true',
    accountFilter = 'all',
    dateFilter = 'all',
    customDate = '',
  } = {}) {
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 25));
    const skip = (safePage - 1) * safeLimit;

    const filter = { 'viewedProperties.0': { $exists: true } };
    const dateRange = this.getDateRangeBST(dateFilter, customDate);
    if (dateRange) {
      filter.$and = (filter.$and || []).concat([
        { $or: [{ lastActiveAt: dateRange }, { 'viewedProperties.viewedAt': dateRange }] },
      ]);
    }
    if (accountFilter && accountFilter !== 'all') {
      const accRange = this.getDateRangeBST(accountFilter, '');
      if (accRange) {
        const accUsers = await User.find({ createdAt: accRange }).select('_id fcmToken').lean();
        const accIds = accUsers.map((u) => u._id);
        const accFcms = accUsers.map((u) => u.fcmToken).filter(Boolean);
        filter.$and = (filter.$and || []).concat([
          {
            $or: [
              { userId: { $in: accIds } },
              ...(accFcms.length > 0 ? [{ fcmToken: { $in: accFcms } }] : []),
            ],
          },
        ]);
      }
    }
    if (area && String(area).trim()) {
      const rx = new RegExp(String(area).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$and = (filter.$and || []).concat([
        { $or: [{ 'summary.primaryArea': rx }, { 'viewedProperties.area': rx }] },
      ]);
    }

    if (phone && String(phone).trim()) {
      const rxPhone = new RegExp(String(phone).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const matchedUsers = await User.find({
        $or: [{ phoneNumber: rxPhone }, { name: rxPhone }],
      })
        .select('_id')
        .lean();
      filter.userId = { $in: matchedUsers.map((u) => u._id) };
    }

    if (onlyIdentified === 'true' || onlyIdentified === true) {
      // Include docs with userId OR matching fcmToken/deviceId so FCM backfill can resolve them too
      const knownUsersWithFcm = await User.find({ fcmToken: { $nin: ['', null] } })
        .select('fcmToken')
        .lean();
      const knownFcms = knownUsersWithFcm.map((u) => u.fcmToken).filter(Boolean);
      const guestLinkedDevices = await GuestDeviceTracking.find({
        $or: [{ userId: { $ne: null } }, { phoneNumber: { $nin: ['', null] } }],
      })
        .select('deviceId')
        .lean();
      const knownDevs = guestLinkedDevices.map((g) => g.deviceId).filter(Boolean);

      filter.$and = (filter.$and || []).concat([
        {
          $or: [
            { userId: { $ne: null } },
            ...(knownFcms.length > 0 ? [{ fcmToken: { $in: knownFcms } }] : []),
            ...(knownDevs.length > 0 ? [{ deviceId: { $in: knownDevs } }] : []),
          ],
        },
      ]);
    }

    const [total, rawInterests] = await Promise.all([
      UserInterest.countDocuments(filter),
      UserInterest.find(filter)
        .sort({ lastActiveAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .populate('userId', 'name phoneNumber isPaid role createdAt lastActiveAt platformsUsed lastPlatform lastAppActiveAt lastWebActiveAt')
        .lean(),
    ]);

    const propIds = [];
    const deviceIds = [];
    const fcmTokens = [];
    rawInterests.forEach((doc) => {
      if (doc.deviceId) deviceIds.push(doc.deviceId);
      if (doc.fcmToken) fcmTokens.push(doc.fcmToken);
      (doc.viewedProperties || []).slice(-15).forEach((v) => {
        if (v.propertyId) propIds.push(v.propertyId);
      });
    });

    const [props, guestTrackings, usersByFcm] = await Promise.all([
      propIds.length > 0
        ? Property.find({ _id: { $in: propIds } })
            .select('propertyCode title area subArea rentPrice displayPrice tenantType isMess isActive')
            .lean()
        : [],
      deviceIds.length > 0
        ? GuestDeviceTracking.find({ deviceId: { $in: deviceIds }, $or: [{ phoneNumber: { $nin: ['', null] } }, { userId: { $ne: null } }] })
            .populate('userId', 'name phoneNumber isPaid role')
            .select('deviceId userId phoneNumber')
            .lean()
        : [],
      fcmTokens.length > 0
        ? User.find({ fcmToken: { $in: fcmTokens } })
            .select('name phoneNumber isPaid role fcmToken platformsUsed lastPlatform lastAppActiveAt lastWebActiveAt')
            .lean()
        : [],
    ]);

    const propMap = new Map();
    props.forEach((p) => propMap.set(p._id.toString(), p));

    const guestMap = new Map();
    guestTrackings.forEach((g) => {
      if (g.deviceId) guestMap.set(g.deviceId, g);
    });

    const fcmUserMap = new Map();
    usersByFcm.forEach((u) => {
      if (u.fcmToken) fcmUserMap.set(u.fcmToken, u);
    });

    const items = rawInterests.map((doc) => {
      let u = doc.userId && typeof doc.userId === 'object' ? doc.userId : null;
      const gTrack = doc.deviceId ? guestMap.get(doc.deviceId) : null;
      if (!u && gTrack?.userId && typeof gTrack.userId === 'object') {
        u = gTrack.userId;
      }
      if (!u && doc.fcmToken) {
        u = fcmUserMap.get(doc.fcmToken) || null;
      }

      const phoneNum = u?.phoneNumber || gTrack?.phoneNumber || '';

      // Deduplicate viewed properties by propertyId keeping most recent timestamp + count
      const uniqueMap = new Map();
      const rawViews = doc.viewedProperties || [];
      for (let i = rawViews.length - 1; i >= 0; i--) {
        const v = rawViews[i];
        const pid = v.propertyId?.toString();
        if (!pid) continue;
        if (!uniqueMap.has(pid)) {
          const p = propMap.get(pid);
          uniqueMap.set(pid, {
            propertyId: pid,
            propertyCode: p?.propertyCode || 'N/A',
            title: p?.title || `${v.area || ''} ${v.tenantType || ''}`.trim(),
            area: p?.area || v.area || '',
            subArea: p?.subArea || v.subArea || '',
            rentPrice: p?.rentPrice ?? v.rentPrice ?? 0,
            displayPrice: p?.displayPrice || '',
            isActive: p ? p.isActive !== false : true,
            platform: v.platform || 'app',
            viewedAt: v.viewedAt,
            viewCount: 1,
          });
        } else {
          uniqueMap.get(pid).viewCount += 1;
        }
      }

      const recentViews = Array.from(uniqueMap.values()).slice(0, 6);
      const platformMeta = formatPlatformMeta(u || doc, doc);

      return {
        userId: u?._id?.toString() || '',
        deviceId: doc.deviceId || '',
        userName: u?.name || (phoneNum ? 'গ্রাহক' : 'অশনাক্তকৃত ডিভাইস'),
        userPhone: phoneNum,
        isPaid: Boolean(u?.isPaid),
        userCreatedAt: u?.createdAt || null,
        totalViews: rawViews.length,
        uniquePropertyCount: uniqueMap.size,
        summary: doc.summary || {},
        lastActiveAt: doc.lastActiveAt,
        ...platformMeta,
        recentViews,
      };
    });

    return {
      items,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  }

  /**
   * Find Matching Houses for a User / Demand Lead + Format Ready-to-Send WhatsApp List
   */
  async getDemandMatches({
    area = '',
    subArea = '',
    tenantType = '',
    isMess = '',
    maxPrice = '',
    userId = '',
    phone = '',
    deviceId = '',
    sessionId = '',
  } = {}) {
    let user = null;
    if (userId && /^[a-f\d]{24}$/i.test(String(userId).trim())) {
      user = await User.findById(String(userId).trim())
        .select('name phoneNumber role isPaid paidMonth createdAt')
        .lean();
    } else if (phone && String(phone).trim()) {
      user = await User.findOne({ phoneNumber: String(phone).trim() })
        .select('name phoneNumber role isPaid paidMonth createdAt')
        .lean();
    }

    const interestQueryOr = [];
    if (user?._id) interestQueryOr.push({ userId: user._id });
    if (deviceId && String(deviceId).trim()) interestQueryOr.push({ deviceId: String(deviceId).trim() });

    let viewedProperties = [];
    if (interestQueryOr.length > 0) {
      const interests = await UserInterest.find({ $or: interestQueryOr }).lean();
      const viewedIds = [];
      const viewedAtMap = new Map();
      interests.forEach((doc) => {
        (doc.viewedProperties || []).forEach((v) => {
          if (v.propertyId) {
            const idStr = v.propertyId.toString();
            viewedIds.push(v.propertyId);
            viewedAtMap.set(idStr, v.viewedAt);
          }
        });
      });

      if (viewedIds.length > 0) {
        const viewedDocs = await Property.find({ _id: { $in: viewedIds } })
          .select('propertyCode title area subArea rentPrice displayPrice tenantType isMess isActive')
          .lean();
        viewedProperties = viewedDocs.map((p) => ({
          ...p,
          viewedAt: viewedAtMap.get(p._id.toString()) || p.createdAt,
        }));
        viewedProperties.sort((a, b) => new Date(b.viewedAt) - new Date(a.viewedAt));
      }
    }

    const viewedIdSet = new Set(viewedProperties.map((p) => p._id.toString()));

    let chatMessages = [];
    const chatQueryOr = [];
    if (sessionId && String(sessionId).trim()) chatQueryOr.push({ sessionId: String(sessionId).trim() });
    if (user?._id) chatQueryOr.push({ userId: user._id });
    if (chatQueryOr.length > 0) {
      const sessionDoc = await ChatSession.findOne({ $or: chatQueryOr })
        .sort({ lastMessageAt: -1 })
        .select('messages state lastMessageAt')
        .lean();
      if (sessionDoc?.messages) {
        chatMessages = sessionDoc.messages.map((m) => ({
          role: m.role,
          text: m.text,
          isAutoFollowUp: Boolean(m.isAutoFollowUp),
          triggerType: m.triggerType || '',
          totalMatched: m.totalMatched || 0,
          propertyCount: Array.isArray(m.propertyIds) ? m.propertyIds.length : 0,
          createdAt: m.createdAt,
        }));
      }
    }

    const cleanArea = String(area || '').trim();
    const cleanSubArea = String(subArea || '').trim();
    const cleanTenant = String(tenantType || '').trim();
    const messBool = isMess === 'true' || isMess === true;
    const budgetNum = maxPrice && Number(maxPrice) > 0 ? Math.round(Number(maxPrice)) : 0;

    const buildPropFilter = ({ useArea = true, useSubArea = true, useTenant = true, useBudget = true } = {}) => {
      const f = { isActive: true, isCommunityPaused: { $ne: true } };
      const ands = [];
      if (useArea && cleanArea) {
        const rxA = new RegExp(cleanArea.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        ands.push({ $or: [{ area: rxA }, { subArea: rxA }, { detailedAddress: rxA }, { title: rxA }] });
      }
      if (useSubArea && cleanSubArea) {
        const rxS = new RegExp(cleanSubArea.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        ands.push({ $or: [{ subArea: rxS }, { detailedAddress: rxS }, { title: rxS }] });
      }
      if (useTenant) {
        if (messBool) {
          ands.push({ isMess: true });
        } else if (cleanTenant) {
          if (cleanTenant === 'Sublet') {
            ands.push({ $or: [{ rentType: 'single_room', isMess: false }, { tenantTypes: 'Sublet' }, { tenantType: 'Sublet' }] });
          } else {
            ands.push({ $or: [{ tenantTypes: cleanTenant }, { tenantType: cleanTenant }] });
          }
        }
      }
      if (useBudget && budgetNum > 0) {
        ands.push({ $or: [{ rentPrice: { $lte: Math.round(budgetNum * 1.25) } }, { rentPrice: 0 }, { isNegotiable: true }] });
      }
      if (ands.length > 0) f.$and = ands;
      return f;
    };

    const selectFields =
      'propertyCode title area subArea detailedAddress rentPrice displayPrice isNegotiable tenantType tenantTypes rentType isMess bedrooms bathrooms availableMonth contactPhone landlordPhone landlordName imageUrls createdAt';

    let matches = await Property.find(buildPropFilter({ useArea: true, useSubArea: Boolean(cleanSubArea), useTenant: true, useBudget: true }))
      .select(selectFields)
      .sort({ createdAt: -1 })
      .limit(12)
      .lean();
    let matchTier = 'exact';

    if (matches.length < 4 && cleanSubArea) {
      matches = await Property.find(buildPropFilter({ useArea: true, useSubArea: false, useTenant: true, useBudget: true }))
        .select(selectFields)
        .sort({ createdAt: -1 })
        .limit(12)
        .lean();
      matchTier = 'area_tenant_budget';
    }
    if (matches.length < 4 && budgetNum > 0) {
      matches = await Property.find(buildPropFilter({ useArea: true, useSubArea: false, useTenant: true, useBudget: false }))
        .select(selectFields)
        .sort({ createdAt: -1 })
        .limit(12)
        .lean();
      matchTier = 'area_tenant';
    }
    if (matches.length === 0 && cleanArea) {
      matches = await Property.find(buildPropFilter({ useArea: true, useSubArea: false, useTenant: false, useBudget: false }))
        .select(selectFields)
        .sort({ createdAt: -1 })
        .limit(12)
        .lean();
      matchTier = 'area_only';
    }

    const matchingProperties = matches.map((p) => ({
      ...p,
      alreadyViewed: viewedIdSet.has(p._id.toString()),
    }));

    return {
      user: user || {
        _id: userId || '',
        name: phone ? 'গেস্ট গ্রাহক' : 'অজানা গেস্ট',
        phoneNumber: phone || '',
        isPaid: false,
      },
      matchTier,
      viewedProperties: viewedProperties.slice(0, 15),
      matchingProperties,
      chatMessages,
    };
  }

  /**
   * Update status on a SearchDemandLog entry
   */
  async updateDemandLeadStatus(id, status) {
    const allowed = ['NEW', 'CONTACTED', 'SENT_WHATSAPP', 'CONVERTED'];
    if (!allowed.includes(status)) {
      throw new Error('অবৈধ স্ট্যাটাস');
    }
    const updated = await SearchDemandLog.findByIdAndUpdate(
      id,
      { status },
      { new: true }
    ).lean();
    if (!updated) throw new Error('ডিমান্ড রেকর্ড পাওয়া যায়নি');
    return updated;
  }

  /**
   * Win-Back & Unseen Leads: Identify users who did not open 5 auto-messages,
   * whose FCM push failed/disabled, or who went dormant, for WhatsApp recovery.
   */
  async getWinBackLeads({ category = 'all', area = '', page = 1, limit = 25 } = {}) {
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 25));
    const skip = (safePage - 1) * safeLimit;

    const now = new Date();
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const baseSearchable = {
      'state.area': { $nin: ['', null] },
      foundHouseStatus: { $ne: 'FOUND' },
    };

    const filter = {};
    if (category === 'unseen_paused') {
      Object.assign(filter, baseSearchable, {
        autoFollowUpPaused: true,
        unseenAutoMsgCount: { $gte: 5 },
      });
    } else if (category === 'push_failed') {
      Object.assign(filter, baseSearchable, {
        lastPushStatus: { $in: ['NO_TOKEN', 'TOKEN_DEAD', 'FAILED'] },
      });
    } else if (category === 'dormant_3d') {
      Object.assign(filter, baseSearchable, {
        $or: [
          { lastUserInteractionAt: { $lte: threeDaysAgo, $gt: sevenDaysAgo } },
          { lastUserInteractionAt: { $exists: false }, lastChatSeenAt: { $lte: threeDaysAgo, $gt: sevenDaysAgo } },
        ],
      });
    } else if (category === 'dormant_7d') {
      Object.assign(filter, baseSearchable, {
        $or: [
          { lastUserInteractionAt: { $lte: sevenDaysAgo } },
          { lastUserInteractionAt: { $exists: false }, lastChatSeenAt: { $lte: sevenDaysAgo } },
        ],
      });
    } else if (category === 'double_lost') {
      Object.assign(filter, baseSearchable, {
        hadUnmatchedSearch: true,
      });
    } else if (category === 'recovered') {
      filter.winBackStatus = 'RECOVERED';
    } else {
      Object.assign(filter, baseSearchable, {
        $or: [
          { autoFollowUpPaused: true },
          { unseenAutoMsgCount: { $gte: 1 } },
          { lastPushStatus: { $in: ['NO_TOKEN', 'TOKEN_DEAD', 'FAILED'] } },
          { lastUserInteractionAt: { $lte: threeDaysAgo } },
          { lastUserInteractionAt: { $exists: false }, lastChatSeenAt: { $lte: threeDaysAgo } },
          { winBackStatus: { $in: ['SENT_WHATSAPP', 'RECOVERED'] } },
        ],
      });
    }

    if (area && String(area).trim()) {
      const rx = new RegExp(String(area).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$and = (filter.$and || []).concat([
        { $or: [{ 'state.area': rx }, { 'state.subArea': rx }, { userName: rx }, { userPhone: rx }] },
      ]);
    }

    const [
      total,
      rawSessions,
      pausedUnseenCount,
      pushFailedCount,
      dormant3dCount,
      dormant7dCount,
      doubleLostCount,
      recoveredCount,
      whatsappSentCount,
    ] = await Promise.all([
      ChatSession.countDocuments(filter),
      ChatSession.find(filter)
        .sort({ autoFollowUpPaused: -1, unseenAutoMsgCount: -1, lastUserInteractionAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .populate('userId', 'name phoneNumber isPaid lastActiveAt createdAt fcmToken pushTokenDead')
        .lean(),
      ChatSession.countDocuments({ ...baseSearchable, autoFollowUpPaused: true, unseenAutoMsgCount: { $gte: 5 } }),
      ChatSession.countDocuments({ ...baseSearchable, lastPushStatus: { $in: ['NO_TOKEN', 'TOKEN_DEAD', 'FAILED'] } }),
      ChatSession.countDocuments({
        ...baseSearchable,
        $or: [
          { lastUserInteractionAt: { $lte: threeDaysAgo, $gt: sevenDaysAgo } },
          { lastUserInteractionAt: { $exists: false }, lastChatSeenAt: { $lte: threeDaysAgo, $gt: sevenDaysAgo } },
        ],
      }),
      ChatSession.countDocuments({
        ...baseSearchable,
        $or: [
          { lastUserInteractionAt: { $lte: sevenDaysAgo } },
          { lastUserInteractionAt: { $exists: false }, lastChatSeenAt: { $lte: sevenDaysAgo } },
        ],
      }),
      ChatSession.countDocuments({ ...baseSearchable, hadUnmatchedSearch: true }),
      ChatSession.countDocuments({ winBackStatus: 'RECOVERED' }),
      ChatSession.countDocuments({ winBackStatus: { $in: ['SENT_WHATSAPP', 'RECOVERED'] } }),
    ]);

    const items = rawSessions.map((s) => {
      const u = s.userId && typeof s.userId === 'object' ? s.userId : null;
      const phone = u?.phoneNumber || s.userPhone || '';
      const name = u?.name || s.userName || (phone ? 'গ্রাহক' : 'অশনাক্তকৃত ইউজার');
      const lastAct = u?.lastActiveAt || s.lastUserInteractionAt || s.lastChatSeenAt || s.lastMessageAt;
      const daysInactive = lastAct
        ? Math.max(0, Math.floor((now.getTime() - new Date(lastAct).getTime()) / (24 * 3600 * 1000)))
        : 0;
      const pushHealthy =
        !u?.pushTokenDead &&
        Boolean(u?.fcmToken) &&
        !['NO_TOKEN', 'TOKEN_DEAD', 'FAILED'].includes(s.lastPushStatus);

      return {
        sessionId: s.sessionId,
        userId: u?._id?.toString() || '',
        deviceId: s.deviceId || '',
        userName: name,
        userPhone: phone,
        isPaid: Boolean(u?.isPaid),
        state: s.state || {},
        lastUserMessage: s.lastUserMessage || '',
        unseenAutoMsgCount: s.unseenAutoMsgCount || 0,
        totalAutoMsgsSent: s.totalAutoMsgsSent || 0,
        totalSeenCount: s.totalSeenCount || 0,
        autoFollowUpPaused: Boolean(s.autoFollowUpPaused),
        lastAutoMsgSentAt: s.lastAutoMsgSentAt,
        lastChatSeenAt: s.lastChatSeenAt,
        lastActiveAt: lastAct,
        daysInactive,
        lastPushStatus: s.lastPushStatus || 'NONE',
        lastPushError: s.lastPushError || '',
        pushTokenDead: Boolean(u?.pushTokenDead),
        pushHealthy,
        hadUnmatchedSearch: Boolean(s.hadUnmatchedSearch),
        whatsappWinBackSentAt: s.whatsappWinBackSentAt,
        winBackStatus: s.winBackStatus || 'NONE',
        winBackRecoveredAt: s.winBackRecoveredAt,
      };
    });

    return {
      summary: {
        pausedUnseenCount,
        pushFailedCount,
        dormant3dCount,
        dormant7dCount,
        doubleLostCount,
        recoveredCount,
        whatsappSentCount,
      },
      items,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  }

  async markWinBackWhatsappSent({ sessionId = '', userId = '', phone = '' } = {}) {
    const now = new Date();
    const cleanSid = String(sessionId || '').trim();
    const cleanUid = String(userId || '').trim();
    const cleanPhone = String(phone || '').trim();

    const orConds = [];
    if (cleanSid) orConds.push({ sessionId: cleanSid });
    if (cleanUid && /^[a-f\d]{24}$/i.test(cleanUid)) orConds.push({ userId: cleanUid });
    if (cleanPhone) orConds.push({ userPhone: cleanPhone });

    if (orConds.length > 0) {
      await ChatSession.updateMany(
        { $or: orConds },
        { $set: { whatsappWinBackSentAt: now, winBackStatus: 'SENT_WHATSAPP' } }
      );
    }

    if (cleanUid && /^[a-f\d]{24}$/i.test(cleanUid)) {
      await User.updateOne(
        { _id: cleanUid },
        { $set: { whatsappWinBackSentAt: now, winBackRecoveredAt: null } }
      ).catch(() => {});
    } else if (cleanPhone) {
      await User.updateOne(
        { phoneNumber: cleanPhone },
        { $set: { whatsappWinBackSentAt: now, winBackRecoveredAt: null } }
      ).catch(() => {});
    }

    return { ok: true, sentAt: now };
  }

  /**
   * Full A-to-Z Chat History Inbox: list all chatbot sessions with search & filters
   */
  async getChatSessionsList({ filter = 'all', search = '', dateFilter = 'all', customDate = '', page = 1, limit = 25 } = {}) {
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 25));
    const skip = (safePage - 1) * safeLimit;

    const baseQuery = { 'messages.0': { $exists: true } };
    const query = { ...baseQuery };
    const andConds = [];

    const startToday = this.getStartOfTodayBST();
    if (filter === 'today') {
      andConds.push({ lastMessageAt: { $gte: startToday } });
    } else if (filter === 'team_interested') {
      andConds.push({ teamInterestLevel: { $in: ['WARM_PAIN', 'ASKED_DETAILS', 'READY_TO_BOOK'] } });
    } else if (filter === 'unmatched') {
      andConds.push({ hadUnmatchedSearch: true });
    } else if (filter === 'paused') {
      andConds.push({ autoFollowUpPaused: true });
    } else if (filter === 'identified') {
      andConds.push({ $or: [{ userId: { $ne: null } }, { userPhone: { $nin: ['', null] } }] });
    }

    const dateRange = this.getDateRangeBST(dateFilter, customDate);
    if (dateRange) {
      andConds.push({ lastMessageAt: dateRange });
    }

    if (search && String(search).trim()) {
      const rx = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const matchedUsers = await User.find({
        $or: [{ name: rx }, { phoneNumber: rx }],
      })
        .select('_id')
        .limit(100)
        .lean();
      const matchedUserIds = matchedUsers.map((u) => u._id);

      const searchOr = [
        { userName: rx },
        { userPhone: rx },
        { 'state.area': rx },
        { 'state.subArea': rx },
        { lastUserMessage: rx },
        { 'messages.text': rx },
      ];
      if (matchedUserIds.length > 0) {
        searchOr.push({ userId: { $in: matchedUserIds } });
      }
      andConds.push({ $or: searchOr });
    }

    if (andConds.length > 0) {
      query.$and = andConds;
    }

    const [total, rawSessions, totalAllSessions, todaySessions, unmatchedSessions, pausedSessions, teamInterestedSessions] =
      await Promise.all([
        ChatSession.countDocuments(query),
        ChatSession.find(query)
          .sort({ lastMessageAt: -1 })
          .skip(skip)
          .limit(safeLimit)
          .populate('userId', 'name phoneNumber isPaid lastActiveAt createdAt fcmToken pushTokenDead')
          .lean(),
        ChatSession.countDocuments(baseQuery),
        ChatSession.countDocuments({ ...baseQuery, lastMessageAt: { $gte: startToday } }),
        ChatSession.countDocuments({ ...baseQuery, hadUnmatchedSearch: true }),
        ChatSession.countDocuments({ ...baseQuery, autoFollowUpPaused: true }),
        ChatSession.countDocuments({ ...baseQuery, teamInterestLevel: { $in: ['WARM_PAIN', 'ASKED_DETAILS', 'READY_TO_BOOK'] } }),
      ]);

    const items = rawSessions.map((s) => {
      const u = s.userId && typeof s.userId === 'object' ? s.userId : null;
      const msgs = Array.isArray(s.messages) ? s.messages : [];
      const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
      const userMsgCount = msgs.filter((m) => m.role === 'user').length;
      const autoMsgCount = msgs.filter((m) => m.isAutoFollowUp).length;
      const phone = u?.phoneNumber || s.userPhone || '';
      const name = u?.name || s.userName || (phone ? 'গ্রাহক' : 'গেস্ট ইউজার');
      const pushHealthy =
        !u?.pushTokenDead &&
        Boolean(u?.fcmToken) &&
        !['NO_TOKEN', 'TOKEN_DEAD', 'FAILED'].includes(s.lastPushStatus);

      return {
        sessionId: s.sessionId,
        userId: u?._id?.toString() || '',
        deviceId: s.deviceId || '',
        userName: name,
        userPhone: phone,
        isPaid: Boolean(u?.isPaid),
        state: s.state || {},
        lastUserMessage: s.lastUserMessage || '',
        lastMessageText: lastMsg?.text || s.lastUserMessage || '',
        lastMessageRole: lastMsg?.role || 'user',
        lastMessageIsAuto: Boolean(lastMsg?.isAutoFollowUp),
        lastMessageAt: s.lastMessageAt || lastMsg?.createdAt || s.updatedAt,
        lastUserInteractionAt: s.lastUserInteractionAt || s.lastMessageAt,
        totalMessages: msgs.length,
        userMessageCount: userMsgCount,
        botMessageCount: msgs.length - userMsgCount,
        autoFollowUpCount: autoMsgCount,
        unseenAutoMsgCount: s.unseenAutoMsgCount || 0,
        autoFollowUpPaused: Boolean(s.autoFollowUpPaused),
        hadUnmatchedSearch: Boolean(s.hadUnmatchedSearch),
        funnelStage: s.funnelStage || 'DISCOVERY',
        teamInterestLevel: s.teamInterestLevel || 'NONE',
        teamInterestUpdatedAt: s.teamInterestUpdatedAt || null,
        lastPushStatus: s.lastPushStatus || 'NONE',
        pushHealthy,
        winBackStatus: s.winBackStatus || 'NONE',
        createdAt: s.createdAt,
      };
    });

    return {
      summary: {
        totalSessions: totalAllSessions,
        todaySessions,
        unmatchedSessions,
        pausedSessions,
        teamInterestedSessions,
      },
      items,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  }

  /**
   * Full A-to-Z Chat History Thread for a specific session (or lookup by userId/phone/deviceId)
   */
  async getChatSessionDetail(sessionIdParam, { userId = '', phone = '', deviceId = '' } = {}) {
    let session = null;
    const cleanSid = String(sessionIdParam || '').trim();

    if (cleanSid && cleanSid !== 'lookup') {
      session = await ChatSession.findOne({ sessionId: cleanSid })
        .populate('userId', 'name phoneNumber isPaid lastActiveAt createdAt fcmToken pushTokenDead')
        .lean();
    }

    if (!session) {
      const orConds = [];
      if (userId && /^[a-f\d]{24}$/i.test(String(userId).trim())) {
        orConds.push({ userId: String(userId).trim() });
      }
      if (phone && String(phone).trim()) {
        const cleanPh = String(phone).trim();
        orConds.push({ userPhone: cleanPh });
        const matchedU = await User.findOne({ phoneNumber: cleanPh }).select('_id').lean();
        if (matchedU?._id) orConds.push({ userId: matchedU._id });
      }
      if (deviceId && String(deviceId).trim()) {
        orConds.push({ deviceId: String(deviceId).trim() });
      }
      if (orConds.length > 0) {
        session = await ChatSession.findOne({ $or: orConds })
          .sort({ lastMessageAt: -1 })
          .populate('userId', 'name phoneNumber isPaid lastActiveAt createdAt fcmToken pushTokenDead')
          .lean();
      }
    }

    if (!session) {
      return { found: false, session: null, messages: [], otherSessions: [] };
    }

    const u = session.userId && typeof session.userId === 'object' ? session.userId : null;
    const resolvedPhone = u?.phoneNumber || session.userPhone || '';
    const resolvedName = u?.name || session.userName || (resolvedPhone ? 'গ্রাহক' : 'গেস্ট ইউজার');
    const resolvedUserId = u?._id?.toString() || '';

    // Batch-resolve all propertyIds shown across every bot reply
    const allPropIds = [];
    const seenPropIdStr = new Set();
    (session.messages || []).forEach((m) => {
      (m.propertyIds || []).forEach((pid) => {
        const str = pid?.toString();
        if (str && !seenPropIdStr.has(str)) {
          seenPropIdStr.add(str);
          allPropIds.push(pid);
        }
      });
    });

    const propMap = new Map();
    if (allPropIds.length > 0) {
      const propDocs = await Property.find({ _id: { $in: allPropIds } })
        .select('propertyCode title area subArea rentPrice displayPrice tenantType isMess isActive')
        .lean();
      propDocs.forEach((p) => propMap.set(p._id.toString(), p));
    }

    const seenCutoff = session.lastChatSeenAt ? new Date(session.lastChatSeenAt).getTime() : 0;
    const messages = (session.messages || []).map((m) => {
      const createdMs = m.createdAt ? new Date(m.createdAt).getTime() : 0;
      const isAuto = Boolean(m.isAutoFollowUp);
      const seenByUser = !isAuto ? true : Boolean(seenCutoff && createdMs <= seenCutoff);
      const props = (m.propertyIds || [])
        .map((pid) => propMap.get(pid?.toString()))
        .filter(Boolean)
        .map((p) => ({
          id: p._id.toString(),
          propertyCode: p.propertyCode || 'N/A',
          title: p.title,
          area: p.area || '',
          subArea: p.subArea || '',
          rentPrice: p.rentPrice || 0,
          displayPrice: p.displayPrice || '',
          isActive: p.isActive !== false,
        }));

      return {
        id: m._id?.toString() || '',
        role: m.role,
        text: m.text,
        isAutoFollowUp: isAuto,
        triggerType: m.triggerType || '',
        totalMatched: m.totalMatched || 0,
        showAlertCta: Boolean(m.showAlertCta),
        showHouseHunterCta: Boolean(m.showHouseHunterCta),
        seenByUser,
        properties: props,
        createdAt: m.createdAt,
      };
    });

    // Find other sessions by the same user/phone/device so admin can inspect every session A-to-Z
    const siblingOr = [];
    if (resolvedUserId) siblingOr.push({ userId: resolvedUserId });
    if (resolvedPhone) siblingOr.push({ userPhone: resolvedPhone });
    if (session.deviceId) siblingOr.push({ deviceId: session.deviceId });

    let otherSessions = [];
    if (siblingOr.length > 0) {
      const siblings = await ChatSession.find({
        $or: siblingOr,
        'messages.0': { $exists: true },
      })
        .sort({ lastMessageAt: -1 })
        .limit(10)
        .select('sessionId state lastMessageAt messageCount messages')
        .lean();

      otherSessions = siblings.map((sib) => ({
        sessionId: sib.sessionId,
        isCurrent: sib.sessionId === session.sessionId,
        area: sib.state?.area || '',
        totalMessages: Array.isArray(sib.messages) ? sib.messages.length : sib.messageCount || 0,
        lastMessageAt: sib.lastMessageAt,
      }));
    }

    const pushHealthy =
      !u?.pushTokenDead &&
      Boolean(u?.fcmToken) &&
      !['NO_TOKEN', 'TOKEN_DEAD', 'FAILED'].includes(session.lastPushStatus);

    return {
      found: true,
      session: {
        sessionId: session.sessionId,
        userId: resolvedUserId,
        deviceId: session.deviceId || '',
        userName: resolvedName,
        userPhone: resolvedPhone,
        isPaid: Boolean(u?.isPaid),
        userCreatedAt: u?.createdAt || null,
        lastActiveAt: u?.lastActiveAt || session.lastUserInteractionAt || session.lastMessageAt,
        state: session.state || {},
        totalMessages: messages.length,
        unseenAutoMsgCount: session.unseenAutoMsgCount || 0,
        totalAutoMsgsSent: session.totalAutoMsgsSent || 0,
        autoFollowUpPaused: Boolean(session.autoFollowUpPaused),
        hadUnmatchedSearch: Boolean(session.hadUnmatchedSearch),
        lastPushStatus: session.lastPushStatus || 'NONE',
        lastPushError: session.lastPushError || '',
        pushHealthy,
        winBackStatus: session.winBackStatus || 'NONE',
        lastChatSeenAt: session.lastChatSeenAt || null,
        createdAt: session.createdAt,
        lastMessageAt: session.lastMessageAt,
      },
      messages,
      otherSessions,
    };
  }

  /**
   * Dedicated Family House Seekers CRM (Target Audience for ৳1,000 House Hunter Package)
   * Aggregates Family signals across UserInterest, SearchDemandLog, ChatSession,
   * HouseHunterRequest, GuestDeviceTracking, User, and CrmLead.
   */
  async getFamilyLeads({
    filter = 'all',
    area = '',
    search = '',
    sort = 'hot',
    page = 1,
    limit = 30,
  } = {}) {
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(80, Math.max(1, parseInt(limit, 10) || 30));
    const startOfToday = this.getStartOfTodayBST();
    const now = new Date();
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 3600 * 1000);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
    const currentMonthYear = paymentService.getCurrentMonthYear(now);

    const FAMILY_RE = /family|ফ্যামিলি|পরিবার|couple|স্বামী|স্ত্রী/i;
    const FAMILY_QUERY_RE = /family|ফ্যামিলি|পরিবার|স্বামী|স্ত্রী|2\s*bed|3\s*bed|২\s*বেড|৩\s*বেড|ফ্ল্যাট|flat/i;

    const cleanPhone = (raw) => {
      const d = String(raw || '').replace(/\D/g, '');
      if (d.startsWith('8801') && d.length === 13) return d.slice(2);
      if (d.startsWith('01') && d.length === 11) return d;
      return '';
    };

    const [
      interestsRaw,
      demandsRaw,
      chatsRaw,
      hhRaw,
      guestDevicesRaw,
      crmLeadsRaw,
    ] = await Promise.all([
      UserInterest.find({
        $or: [
          { 'summary.primaryTenantType': FAMILY_RE },
          { 'viewedProperties.tenantType': FAMILY_RE },
        ],
      })
        .sort({ lastActiveAt: -1 })
        .limit(600)
        .populate('userId', 'name phoneNumber isPaid paidMonth lastActiveAt createdAt platformsUsed lastPlatform customContactLimit')
        .lean(),
      SearchDemandLog.find({
        $or: [
          { tenantType: FAMILY_RE },
          { bedrooms: { $gte: 2 } },
          { queryText: FAMILY_QUERY_RE },
        ],
      })
        .sort({ createdAt: -1 })
        .limit(600)
        .populate('userId', 'name phoneNumber isPaid paidMonth lastActiveAt createdAt platformsUsed lastPlatform customContactLimit')
        .lean(),
      ChatSession.find({
        $or: [
          { 'state.tenantType': FAMILY_RE },
          { lastUserMessage: FAMILY_QUERY_RE },
          { teamInterestLevel: { $in: ['WARM_PAIN', 'ASKED_DETAILS', 'READY_TO_BOOK'] } },
        ],
      })
        .sort({ lastMessageAt: -1 })
        .limit(400)
        .populate('userId', 'name phoneNumber isPaid paidMonth lastActiveAt createdAt platformsUsed lastPlatform customContactLimit')
        .lean(),
      HouseHunterRequest.find({
        $or: [
          { tenantType: FAMILY_RE },
          { bedrooms: { $gte: 2 } },
          { tenantType: { $in: ['', null] } },
        ],
      })
        .sort({ createdAt: -1 })
        .limit(250)
        .lean(),
      GuestDeviceTracking.find({ monthYear: currentMonthYear })
        .sort({ lastViewedAt: -1 })
        .limit(800)
        .lean(),
      CrmLead.find({}).limit(1500).lean(),
    ]);

    // Fast lookup maps
    const crmByPhone = new Map();
    const crmByUserId = new Map();
    for (const c of crmLeadsRaw) {
      const p = cleanPhone(c.phoneNumber);
      if (p) crmByPhone.set(p, c);
      if (c.userId) crmByUserId.set(String(c.userId), c);
    }

    const deviceByPhone = new Map();
    const deviceByUserId = new Map();
    const deviceByDeviceId = new Map();
    for (const g of guestDevicesRaw) {
      const p = cleanPhone(g.phoneNumber);
      if (p && (!deviceByPhone.has(p) || (g.count || 0) > (deviceByPhone.get(p).count || 0))) {
        deviceByPhone.set(p, g);
      }
      if (g.userId) {
        const uid = String(g.userId);
        if (!deviceByUserId.has(uid) || (g.count || 0) > (deviceByUserId.get(uid).count || 0)) {
          deviceByUserId.set(uid, g);
        }
      }
      if (g.deviceId) {
        if (!deviceByDeviceId.has(g.deviceId) || (g.count || 0) > (deviceByDeviceId.get(g.deviceId).count || 0)) {
          deviceByDeviceId.set(g.deviceId, g);
        }
      }
    }

    // Merge all Family Seekers into a single unified map (keyed by phone, fallback to userId)
    const leadMap = new Map();

    const getOrCreate = ({ phone = '', userDoc = null, fallbackName = '', deviceId = '' }) => {
      const u = userDoc && typeof userDoc === 'object' ? userDoc : null;
      const resolvedPhone = cleanPhone(u?.phoneNumber || phone);
      const resolvedUid = u?._id ? String(u._id) : (typeof userDoc === 'string' ? userDoc : '');
      const key = resolvedPhone || (resolvedUid ? `uid:${resolvedUid}` : '');
      if (!key) return null;

      if (!leadMap.has(key)) {
        const crm = (resolvedPhone && crmByPhone.get(resolvedPhone)) || (resolvedUid && crmByUserId.get(resolvedUid)) || null;
        const dev =
          (resolvedPhone && deviceByPhone.get(resolvedPhone)) ||
          (resolvedUid && deviceByUserId.get(resolvedUid)) ||
          (deviceId && deviceByDeviceId.get(deviceId)) ||
          null;
        const pm = formatPlatformMeta({
          platformsUsed: u?.platformsUsed || [],
          lastPlatform: u?.lastPlatform || 'app',
        });

        leadMap.set(key, {
          key,
          userId: resolvedUid,
          phone: resolvedPhone,
          name: u?.name || crm?.userName || fallbackName || (resolvedPhone ? 'ফ্যামিলি গ্রাহক' : 'অশনাক্তকৃত ইউজার'),
          isPaid: Boolean(u?.isPaid && (!u?.paidMonth || u.paidMonth === currentMonthYear)),
          everPaid: Boolean(u?.isPaid),
          paidMonth: u?.paidMonth || '',
          accountCreatedAt: u?.createdAt || null,
          lastActiveAt: u?.lastActiveAt || null,
          platformLabel: pm.platformLabel,
          lastPlatformLabel: pm.lastPlatformLabel,
          platformsUsed: pm.platformsUsed,
          deviceId: deviceId || dev?.deviceId || '',
          contactUnlockCount: dev?.count || 0,
          customLimit: u?.customContactLimit || dev?.customLimit || null,
          limitReached: (dev?.count || 0) >= (u?.customContactLimit || dev?.customLimit || 3),
          familyViewsCount: 0,
          totalViewsCount: 0,
          areas: new Map(),
          budgets: [],
          recentViewedPropRefs: [],
          missedSearchesCount: 0,
          totalSearchesCount: 0,
          lastSearchQuery: '',
          chatSessionsCount: 0,
          chatMessagesCount: 0,
          lastChatMessage: '',
          chatTeamInterest: 'NONE',
          houseHunterStatus: '',
          houseHunterId: '',
          houseHunterPaid: false,
          signals: new Set(),
          crmStatus: crm?.leadStatus || 'NEW',
          crmPriority: crm?.priority || 'MEDIUM',
          callCount: crm?.callCount || (Array.isArray(crm?.notes) ? crm.notes.length : 0),
          objectionTags: Array.isArray(crm?.objectionTags) ? crm.objectionTags : [],
          latestNote: crm?.latestNote || '',
          nextFollowUpDate: crm?.nextFollowUpDate || null,
          lastContactedAt: crm?.lastContactedAt || null,
        });
      }

      const entry = leadMap.get(key);
      if (u) {
        if (!entry.userId && u._id) entry.userId = String(u._id);
        if (!entry.phone && cleanPhone(u.phoneNumber)) entry.phone = cleanPhone(u.phoneNumber);
        if (u.name && (!entry.name || entry.name === 'ফ্যামিলি গ্রাহক')) entry.name = u.name;
        if (u.isPaid) {
          entry.everPaid = true;
          if (!u.paidMonth || u.paidMonth === currentMonthYear) entry.isPaid = true;
        }
        if (u.createdAt && !entry.accountCreatedAt) entry.accountCreatedAt = u.createdAt;
        if (u.lastActiveAt && (!entry.lastActiveAt || new Date(u.lastActiveAt) > new Date(entry.lastActiveAt))) {
          entry.lastActiveAt = u.lastActiveAt;
        }
        const pm = formatPlatformMeta({
          platformsUsed: u.platformsUsed || [],
          lastPlatform: u.lastPlatform || 'app',
        });
        if (pm.platformsUsed.length > 0) {
          entry.platformLabel = pm.platformLabel;
          entry.lastPlatformLabel = pm.lastPlatformLabel;
          entry.platformsUsed = pm.platformsUsed;
        }
      }
      return entry;
    };

    const bumpActivity = (entry, dt) => {
      if (!dt) return;
      const d = new Date(dt);
      if (isNaN(d.getTime())) return;
      if (!entry.lastActiveAt || d > new Date(entry.lastActiveAt)) {
        entry.lastActiveAt = d;
      }
    };

    // 1. UserInterest (Viewed Properties)
    for (const ui of interestsRaw) {
      const entry = getOrCreate({
        userDoc: ui.userId,
        deviceId: ui.deviceId || '',
      });
      if (!entry) continue;

      const vProps = Array.isArray(ui.viewedProperties) ? ui.viewedProperties : [];
      const famViews = vProps.filter(
        (v) => FAMILY_RE.test(String(v.tenantType || '')) && v.isMess !== true
      );
      entry.familyViewsCount = Math.max(entry.familyViewsCount, famViews.length);
      entry.totalViewsCount = Math.max(entry.totalViewsCount, ui.summary?.totalViews || vProps.length);
      bumpActivity(entry, ui.lastActiveAt);

      if (ui.summary?.primaryArea) {
        entry.areas.set(ui.summary.primaryArea, (entry.areas.get(ui.summary.primaryArea) || 0) + 3);
      }
      if (Number(ui.summary?.avgBudget) > 0) entry.budgets.push(Number(ui.summary.avgBudget));

      const sortedFam = [...famViews].sort(
        (a, b) => new Date(b.viewedAt || 0).getTime() - new Date(a.viewedAt || 0).getTime()
      );
      for (const v of sortedFam.slice(0, 5)) {
        if (v.area) entry.areas.set(v.area, (entry.areas.get(v.area) || 0) + 1);
        if (Number(v.rentPrice) > 0) entry.budgets.push(Number(v.rentPrice));
        if (v.propertyId) {
          entry.recentViewedPropRefs.push({
            propertyId: String(v.propertyId),
            area: v.area || '',
            rentPrice: v.rentPrice || 0,
            viewedAt: v.viewedAt || ui.lastActiveAt,
          });
        }
      }

      if (famViews.length > 0) {
        entry.signals.add(`${famViews.length}টি ফ্যামিলি বাসা দেখেছে`);
      }
      if (ui.platformsUsed?.length) {
        const pm = formatPlatformMeta({
          platformsUsed: Array.from(new Set([...(entry.platformsUsed || []), ...ui.platformsUsed])),
          lastPlatform: ui.lastPlatform || 'app',
        });
        entry.platformLabel = pm.platformLabel;
        entry.lastPlatformLabel = pm.lastPlatformLabel;
        entry.platformsUsed = pm.platformsUsed;
      }
    }

    // 2. SearchDemandLog (Searches & Missed Family Demands)
    for (const d of demandsRaw) {
      const entry = getOrCreate({
        phone: d.userPhone || '',
        userDoc: d.userId,
        fallbackName: d.userName || '',
        deviceId: d.deviceId || '',
      });
      if (!entry) continue;

      entry.totalSearchesCount += 1;
      if (d.matchedCount === 0 || d.isUnmatched) {
        entry.missedSearchesCount += 1;
        entry.signals.add('ফ্যামিলি বাসা সার্চ করে পায়নি');
      }
      if (d.area) entry.areas.set(d.area, (entry.areas.get(d.area) || 0) + 2);
      if (Number(d.budgetMax) > 0) entry.budgets.push(Number(d.budgetMax));
      if (!entry.lastSearchQuery && (d.queryText || d.area)) {
        entry.lastSearchQuery = d.queryText || `${d.area}${d.budgetMax ? ` (≤৳${d.budgetMax})` : ''}`;
      }
      bumpActivity(entry, d.createdAt);
    }

    // 3. ChatSession (AI Chatbot Family Seekers)
    for (const s of chatsRaw) {
      const entry = getOrCreate({
        phone: s.userPhone || '',
        userDoc: s.userId,
        fallbackName: s.userName || '',
        deviceId: s.deviceId || '',
      });
      if (!entry) continue;

      entry.chatSessionsCount += 1;
      entry.chatMessagesCount += Array.isArray(s.messages) ? s.messages.length : s.messageCount || 0;
      if (!entry.lastChatMessage && s.lastUserMessage) {
        entry.lastChatMessage = String(s.lastUserMessage).slice(0, 140);
      }
      if (s.state?.area) entry.areas.set(s.state.area, (entry.areas.get(s.state.area) || 0) + 2);
      if (Number(s.state?.budgetMax) > 0) entry.budgets.push(Number(s.state.budgetMax));
      const tRank = { NONE: 0, WARM_PAIN: 1, ASKED_DETAILS: 2, READY_TO_BOOK: 3 };
      if ((tRank[s.teamInterestLevel] || 0) > (tRank[entry.chatTeamInterest] || 0)) {
        entry.chatTeamInterest = s.teamInterestLevel;
      }
      if (s.teamInterestLevel === 'READY_TO_BOOK') {
        entry.signals.add('চ্যাটে ১,০০০৳ বুকিং রেডি');
      } else if (s.teamInterestLevel === 'ASKED_DETAILS') {
        entry.signals.add('চ্যাটে ১,০০০৳ বিস্তারিত জেনেছে');
      } else if (s.teamInterestLevel === 'WARM_PAIN') {
        entry.signals.add('চ্যাটে ব্যস্ত/খুঁজতে কষ্ট বলেছে');
      } else {
        entry.signals.add('চ্যাটে ফ্যামিলি বাসা খুঁজেছে');
      }
      bumpActivity(entry, s.lastUserInteractionAt || s.lastMessageAt);
    }

    // 4. HouseHunterRequest (1,000৳ Package Requests)
    for (const h of hhRaw) {
      const entry = getOrCreate({
        phone: h.phone || h.phoneNumber || '',
        userDoc: h.user || h.userId || null,
        fallbackName: h.name || h.userName || '',
      });
      if (!entry) continue;

      if (!entry.houseHunterStatus) {
        entry.houseHunterStatus = h.status || 'PENDING';
        entry.houseHunterId = String(h._id);
      }
      if (['PAID_ACTIVE', 'HOUSES_SHOWN', 'CLIENT_APPROVED', 'COMPLETED'].includes(h.status)) {
        entry.houseHunterPaid = true;
        entry.signals.add('১,০০০৳ প্যাকেজ অ্যাক্টিভ');
      } else if (['PENDING', 'CONTACTED'].includes(h.status)) {
        entry.signals.add('১,০০০৳ রিকোয়েস্ট দিয়েছে (পেমেন্ট বাকি)');
      }
      const hArea = h.targetArea || (Array.isArray(h.targetAreas) && h.targetAreas[0]) || h.area || '';
      if (hArea) entry.areas.set(hArea, (entry.areas.get(hArea) || 0) + 3);
      if (Number(h.budgetMax) > 0) entry.budgets.push(Number(h.budgetMax));
      bumpActivity(entry, h.updatedAt || h.createdAt);
    }

    // Batch-resolve recent viewed property titles & codes for fast UI preview chips
    const previewPropIds = new Set();
    for (const entry of leadMap.values()) {
      for (const ref of entry.recentViewedPropRefs.slice(0, 4)) {
        if (/^[a-f\d]{24}$/i.test(ref.propertyId)) previewPropIds.add(ref.propertyId);
      }
    }
    const propLookup = new Map();
    if (previewPropIds.size > 0) {
      const props = await Property.find({ _id: { $in: Array.from(previewPropIds) } })
        .select('propertyCode title area subArea rentPrice bedrooms tenantTypes')
        .lean();
      for (const p of props) {
        propLookup.set(String(p._id), p);
      }
    }

    // Finalize lead objects with Heat Score for ৳1,000 Package Conversion
    const allLeads = [];
    const areaFreq = new Map();

    for (const entry of leadMap.values()) {
      // Only show identifiable leads (with phone number or userId)
      if (!entry.phone && !entry.userId) continue;

      const sortedAreas = Array.from(entry.areas.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([ar]) => ar);
      const primaryArea = sortedAreas[0] || '';
      if (primaryArea) areaFreq.set(primaryArea, (areaFreq.get(primaryArea) || 0) + 1);

      const avgBudget = entry.budgets.length
        ? Math.round(entry.budgets.reduce((a, b) => a + b, 0) / entry.budgets.length)
        : 0;
      const maxBudget = entry.budgets.length ? Math.max(...entry.budgets) : 0;

      const lastActDate = entry.lastActiveAt ? new Date(entry.lastActiveAt) : null;
      const isActiveToday = Boolean(lastActDate && lastActDate >= startOfToday);
      const isActive3d = Boolean(lastActDate && lastActDate >= threeDaysAgo);
      const isActive7d = Boolean(lastActDate && lastActDate >= sevenDaysAgo);

      if (entry.limitReached) entry.signals.add(`লিমিট শেষ (${entry.contactUnlockCount}টি নম্বর দেখেছে)`);
      else if (entry.contactUnlockCount > 0) entry.signals.add(`${entry.contactUnlockCount}টি নম্বর আনলক`);
      if (entry.isPaid && !entry.houseHunterPaid) entry.signals.add('১০০৳ পেইড ইউজার (১০০০৳ আপসেল)');

      let heatScore = 10;
      if (isActiveToday) heatScore += 30;
      else if (isActive3d) heatScore += 16;
      else if (isActive7d) heatScore += 8;

      heatScore += Math.min(32, entry.familyViewsCount * 5);
      if (entry.limitReached) heatScore += 28;
      else if (entry.contactUnlockCount > 0) heatScore += 12;

      if (entry.missedSearchesCount > 0) heatScore += 24;
      if (entry.isPaid && !entry.houseHunterPaid) heatScore += 22;
      if (entry.houseHunterStatus && !entry.houseHunterPaid) heatScore += 42;
      if (entry.chatTeamInterest === 'READY_TO_BOOK') heatScore += 48;
      else if (entry.chatTeamInterest === 'ASKED_DETAILS') heatScore += 36;
      else if (entry.chatTeamInterest === 'WARM_PAIN') heatScore += 20;
      if (maxBudget >= 12000) heatScore += 12;
      if (entry.chatSessionsCount > 0) heatScore += 10;
      if (entry.phone) heatScore += 15;

      if (entry.crmStatus === 'PAYMENT_PENDING') heatScore += 30;
      else if (entry.crmStatus === 'INTERESTED') heatScore += 25;
      else if (entry.crmStatus === 'NEW') heatScore += 8;
      else if (entry.crmStatus === 'CLOSED_RENTED' || entry.crmStatus === 'LOST_NOT_INTERESTED') {
        heatScore = Math.max(0, heatScore - 150);
      }

      const seenPids = new Set();
      const recentViewedProperties = [];
      for (const ref of entry.recentViewedPropRefs) {
        if (seenPids.has(ref.propertyId)) continue;
        seenPids.add(ref.propertyId);
        const doc = propLookup.get(ref.propertyId);
        if (doc) {
          recentViewedProperties.push({
            id: ref.propertyId,
            propertyCode: doc.propertyCode || '',
            title: doc.title || '',
            area: doc.area || ref.area || '',
            rentPrice: doc.rentPrice || ref.rentPrice || 0,
            bedrooms: doc.bedrooms || 0,
            viewedAt: ref.viewedAt,
          });
        }
        if (recentViewedProperties.length >= 4) break;
      }

      allLeads.push({
        userId: entry.userId,
        phone: entry.phone,
        name: entry.name,
        isPaid: entry.isPaid,
        everPaid: entry.everPaid,
        paidMonth: entry.paidMonth,
        accountCreatedAt: entry.accountCreatedAt,
        lastActiveAt: entry.lastActiveAt,
        isActiveToday,
        platformLabel: entry.platformLabel,
        lastPlatformLabel: entry.lastPlatformLabel,
        contactUnlockCount: entry.contactUnlockCount,
        limitReached: entry.limitReached,
        familyViewsCount: entry.familyViewsCount,
        totalViewsCount: entry.totalViewsCount,
        primaryArea,
        areas: sortedAreas.slice(0, 3),
        avgBudget,
        maxBudget,
        missedSearchesCount: entry.missedSearchesCount,
        totalSearchesCount: entry.totalSearchesCount,
        lastSearchQuery: entry.lastSearchQuery,
        chatSessionsCount: entry.chatSessionsCount,
        chatMessagesCount: entry.chatMessagesCount,
        lastChatMessage: entry.lastChatMessage,
        chatTeamInterest: entry.chatTeamInterest,
        houseHunterStatus: entry.houseHunterStatus,
        houseHunterPaid: entry.houseHunterPaid,
        signals: Array.from(entry.signals).slice(0, 5),
        recentViewedProperties,
        crmStatus: entry.crmStatus,
        crmPriority: entry.crmPriority,
        callCount: entry.callCount,
        objectionTags: entry.objectionTags,
        latestNote: entry.latestNote,
        nextFollowUpDate: entry.nextFollowUpDate,
        lastContactedAt: entry.lastContactedAt,
        heatScore,
      });
    }

    // Summary counters across all callable Family leads
    const callableLeads = allLeads.filter((l) => Boolean(l.phone));
    const summary = {
      totalFamilyLeads: callableLeads.length,
      totalAllWithGuests: allLeads.length,
      activeTodayCount: callableLeads.filter((l) => l.isActiveToday).length,
      uncalledCount: callableLeads.filter((l) => l.crmStatus === 'NEW' && l.callCount === 0).length,
      limitOrHotCount: callableLeads.filter((l) => l.limitReached || l.familyViewsCount >= 3).length,
      missedDemandCount: callableLeads.filter((l) => l.missedSearchesCount > 0).length,
      paid100UpsellCount: callableLeads.filter((l) => l.isPaid && !l.houseHunterPaid).length,
      interestedFollowUpCount: callableLeads.filter(
        (l) =>
          ['INTERESTED', 'PAYMENT_PENDING'].includes(l.crmStatus) ||
          (l.objectionTags || []).includes('১০০০৳ আগ্রহী') ||
          (l.chatTeamInterest && l.chatTeamInterest !== 'NONE') ||
          (l.houseHunterStatus && !l.houseHunterPaid)
      ).length,
      houseHunterActiveCount: callableLeads.filter((l) => l.houseHunterPaid).length,
      topAreas: Array.from(areaFreq.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([ar, count]) => ({ area: ar, count })),
    };

    // Apply filters
    let filtered = callableLeads;
    if (filter === 'today') {
      filtered = filtered.filter((l) => l.isActiveToday);
    } else if (filter === 'uncalled') {
      filtered = filtered.filter((l) => l.crmStatus === 'NEW' && l.callCount === 0);
    } else if (filter === 'hot_views') {
      filtered = filtered.filter((l) => l.limitReached || l.familyViewsCount >= 3);
    } else if (filter === 'missed') {
      filtered = filtered.filter((l) => l.missedSearchesCount > 0);
    } else if (filter === 'paid_upsell') {
      filtered = filtered.filter((l) => l.isPaid && !l.houseHunterPaid);
    } else if (filter === 'interested') {
      filtered = filtered.filter(
        (l) =>
          ['INTERESTED', 'PAYMENT_PENDING'].includes(l.crmStatus) ||
          (l.objectionTags || []).includes('১০০০৳ আগ্রহী') ||
          (l.chatTeamInterest && l.chatTeamInterest !== 'NONE') ||
          (l.houseHunterStatus && !l.houseHunterPaid)
      );
    } else if (filter === 'called') {
      filtered = filtered.filter((l) => l.callCount > 0 || l.crmStatus !== 'NEW');
    }

    if (area && String(area).trim()) {
      const aRe = new RegExp(String(area).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filtered = filtered.filter(
        (l) => aRe.test(l.primaryArea) || (l.areas || []).some((ar) => aRe.test(ar))
      );
    }

    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      filtered = filtered.filter(
        (l) =>
          (l.name || '').toLowerCase().includes(q) ||
          (l.phone || '').includes(q) ||
          (l.primaryArea || '').toLowerCase().includes(q) ||
          (l.latestNote || '').toLowerCase().includes(q) ||
          (l.lastSearchQuery || '').toLowerCase().includes(q)
      );
    }

    // Sort
    if (sort === 'recent') {
      filtered.sort(
        (a, b) => new Date(b.lastActiveAt || 0).getTime() - new Date(a.lastActiveAt || 0).getTime()
      );
    } else if (sort === 'views') {
      filtered.sort((a, b) => (b.familyViewsCount || 0) - (a.familyViewsCount || 0) || b.heatScore - a.heatScore);
    } else if (sort === 'newest') {
      filtered.sort(
        (a, b) => new Date(b.accountCreatedAt || 0).getTime() - new Date(a.accountCreatedAt || 0).getTime()
      );
    } else {
      filtered.sort(
        (a, b) =>
          b.heatScore - a.heatScore ||
          new Date(b.lastActiveAt || 0).getTime() - new Date(a.lastActiveAt || 0).getTime()
      );
    }

    const total = filtered.length;
    const paged = filtered.slice((safePage - 1) * safeLimit, safePage * safeLimit);

    return {
      summary,
      leads: paged,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  }

  /**
   * Complete A-to-Z App & Website Activity Timeline for a Family Seeker
   * Pulls profile, viewed properties, unlocked contacts, searches, AI chats,
   * payments, House Hunter/Home Service orders, and CRM call notes.
   */
  async getFamilyLeadActivity({ phone = '', userId = '' } = {}) {
    const cleanPhone = String(phone || '').replace(/\D/g, '');
    const normalizedPhone =
      cleanPhone.startsWith('8801') && cleanPhone.length === 13
        ? cleanPhone.slice(2)
        : cleanPhone;
    const validUid = userId && /^[a-f\d]{24}$/i.test(String(userId)) ? String(userId) : '';

    let user = null;
    if (validUid) {
      user = await User.findById(validUid).lean();
    }
    if (!user && normalizedPhone) {
      user = await User.findOne({ phoneNumber: normalizedPhone }).lean();
    }

    const resolvedUid = user?._id ? String(user._id) : validUid;
    const resolvedPhone = user?.phoneNumber || normalizedPhone;

    const orUserPhone = [];
    if (resolvedUid) orUserPhone.push({ userId: resolvedUid });
    if (resolvedPhone) orUserPhone.push({ phoneNumber: resolvedPhone });

    const orDemandPhone = [];
    if (resolvedUid) orDemandPhone.push({ userId: resolvedUid });
    if (resolvedPhone) orDemandPhone.push({ userPhone: resolvedPhone });

    const orHhPhone = [];
    if (resolvedPhone) orHhPhone.push({ phone: resolvedPhone });

    const orHsPhone = [];
    if (resolvedUid) orHsPhone.push({ user: resolvedUid });
    if (resolvedPhone) orHsPhone.push({ phone: resolvedPhone });

    const [
      interestDoc,
      deviceDocs,
      searchLogs,
      chatSessions,
      hhOrders,
      hsBookings,
      crmLead,
      smsLogs,
      pendingVerifs,
    ] = await Promise.all([
      resolvedUid ? UserInterest.findOne({ userId: resolvedUid }).lean() : Promise.resolve(null),
      orUserPhone.length
        ? GuestDeviceTracking.find({ $or: orUserPhone }).sort({ lastViewedAt: -1 }).limit(12).lean()
        : Promise.resolve([]),
      orDemandPhone.length
        ? SearchDemandLog.find({ $or: orDemandPhone }).sort({ createdAt: -1 }).limit(50).lean()
        : Promise.resolve([]),
      orDemandPhone.length
        ? ChatSession.find({ $or: orDemandPhone }).sort({ lastMessageAt: -1 }).limit(10).lean()
        : Promise.resolve([]),
      orHhPhone.length
        ? HouseHunterRequest.find({ $or: orHhPhone }).sort({ createdAt: -1 }).limit(10).lean()
        : Promise.resolve([]),
      orHsPhone.length
        ? HomeServiceBooking.find({ $or: orHsPhone }).sort({ createdAt: -1 }).limit(10).lean()
        : Promise.resolve([]),
      orUserPhone.length
        ? CrmLead.findOne({ $or: orUserPhone }).lean()
        : Promise.resolve(null),
      resolvedPhone
        ? IncomingSms.find({
            $or: [{ senderPhone: resolvedPhone }, { claimedByPhone: resolvedPhone }],
          })
            .sort({ createdAt: -1 })
            .limit(15)
            .lean()
        : Promise.resolve([]),
      orUserPhone.length
        ? PendingVerification.find({ $or: orUserPhone }).sort({ createdAt: -1 }).limit(10).lean()
        : Promise.resolve([]),
    ]);

    // Collect all referenced property IDs (viewed + unlocked) in a single query
    const allPropIds = new Set();
    const rawViewed = Array.isArray(interestDoc?.viewedProperties) ? interestDoc.viewedProperties : [];
    for (const v of rawViewed) {
      if (v.propertyId) allPropIds.add(String(v.propertyId));
    }
    for (const dev of deviceDocs) {
      for (const pid of dev.viewedPropertyIds || []) {
        if (pid) allPropIds.add(String(pid));
      }
    }

    const propMap = new Map();
    if (allPropIds.size > 0) {
      const props = await Property.find({ _id: { $in: Array.from(allPropIds) } })
        .select('propertyCode title area subArea rentPrice rentType bedrooms bathrooms tenantTypes contactPhone landlordName isActive')
        .lean();
      for (const p of props) propMap.set(String(p._id), p);
    }

    const viewedProperties = rawViewed
      .slice()
      .sort((a, b) => new Date(b.viewedAt || 0).getTime() - new Date(a.viewedAt || 0).getTime())
      .map((v) => {
        const doc = propMap.get(String(v.propertyId));
        return {
          propertyId: String(v.propertyId),
          propertyCode: doc?.propertyCode || '',
          title: doc?.title || 'বাসা (মুছে ফেলা হয়েছে)',
          area: doc?.area || v.area || '',
          subArea: doc?.subArea || v.subArea || '',
          rentPrice: doc?.rentPrice || v.rentPrice || 0,
          bedrooms: doc?.bedrooms || 0,
          tenantType: v.tenantType || (doc?.tenantTypes || []).join(', '),
          platform: v.platform || 'app',
          viewedAt: v.viewedAt,
        };
      });

    const unlockedSeen = new Set();
    const unlockedContacts = [];
    for (const dev of deviceDocs) {
      for (const pid of dev.viewedPropertyIds || []) {
        const idStr = String(pid);
        if (unlockedSeen.has(idStr)) continue;
        unlockedSeen.add(idStr);
        const doc = propMap.get(idStr);
        unlockedContacts.push({
          propertyId: idStr,
          propertyCode: doc?.propertyCode || '',
          title: doc?.title || 'বাসা',
          area: doc?.area || '',
          rentPrice: doc?.rentPrice || 0,
          landlordPhone: doc?.contactPhone || '',
          monthYear: dev.monthYear || '',
          unlockedAt: dev.lastViewedAt || dev.updatedAt,
        });
      }
    }

    const currentMonthYear = paymentService.getCurrentMonthYear(new Date());
    const currentMonthDevice = deviceDocs.find((d) => d.monthYear === currentMonthYear) || deviceDocs[0] || null;
    const pm = formatPlatformMeta({
      platformsUsed: Array.from(
        new Set([...(user?.platformsUsed || []), ...(interestDoc?.platformsUsed || [])])
      ),
      lastPlatform: user?.lastPlatform || interestDoc?.lastPlatform || 'app',
    });

    // Build unified reverse-chronological A-to-Z Timeline
    const timeline = [];
    if (user?.createdAt) {
      timeline.push({
        type: 'account_joined',
        title: 'অ্যাকাউন্ট তৈরি করেছে',
        detail: `${pm.platformLabel} ব্যবহার করে রেজিস্ট্রেশন করেছে`,
        at: user.createdAt,
      });
    }
    for (const v of viewedProperties.slice(0, 35)) {
      timeline.push({
        type: 'property_view',
        title: `বাসা দেখেছে: #${v.propertyCode || 'N/A'} (${v.area || 'ঢাকা'})`,
        detail: `${v.title} • ${v.rentPrice ? `৳${Number(v.rentPrice).toLocaleString('en-US')}` : 'আলোচনা সাপেক্ষে'} • ${v.platform === 'web' ? 'ওয়েবসাইট' : 'অ্যাপ'}`,
        at: v.viewedAt,
      });
    }
    for (const u of unlockedContacts) {
      timeline.push({
        type: 'contact_unlock',
        title: `বাড়িওয়ালার নম্বর আনলক: #${u.propertyCode || 'N/A'}`,
        detail: `${u.title} (${u.area || 'ঢাকা'})${u.landlordPhone ? ` • বাড়িওয়ালা: ${u.landlordPhone}` : ''}`,
        at: u.unlockedAt,
      });
    }
    for (const s of searchLogs.slice(0, 30)) {
      timeline.push({
        type: s.matchedCount === 0 || s.isUnmatched ? 'search_missed' : 'search',
        title: s.matchedCount === 0 || s.isUnmatched ? 'সার্চ করে বাসা পায়নি (০ রেজাল্ট)' : `বাসা সার্চ করেছে (${s.matchedCount}টি পাওয়া গেছে)`,
        detail: [
          s.area ? `এলাকা: ${s.area}` : '',
          s.tenantType ? `ধরন: ${s.tenantType}` : '',
          s.budgetMax ? `বাজেট: ≤৳${Number(s.budgetMax).toLocaleString('en-US')}` : '',
          s.queryText ? `"${s.queryText}"` : '',
        ]
          .filter(Boolean)
          .join(' • '),
        at: s.createdAt,
      });
    }
    for (const sess of chatSessions) {
      for (const m of (sess.messages || []).filter((x) => x.role === 'user').slice(-10)) {
        timeline.push({
          type: 'ai_chat',
          title: 'AI চ্যাটবটে মেসেজ করেছে',
          detail: m.text,
          at: m.createdAt || sess.lastMessageAt,
        });
      }
    }
    for (const h of hhOrders) {
      const hArea = h.targetArea || (Array.isArray(h.targetAreas) && h.targetAreas.join(', ')) || 'ঢাকা';
      timeline.push({
        type: 'house_hunter',
        title: `১,০০০৳ হোম হান্টার অর্ডার (${h.status})`,
        detail: `${hArea} • ${h.tenantType || 'Family'}${h.budgetMax ? ` • বাজেট ≤৳${h.budgetMax}` : ''}`,
        at: h.createdAt,
      });
    }
    for (const p of smsLogs) {
      timeline.push({
        type: 'payment',
        title: `পেমেন্ট SMS (৳${p.amount || 0})`,
        detail: `TrxID: ${p.trxId || 'N/A'} • ${p.isClaimed ? 'ভেরিফায়েড' : 'আনক্লেইমড'}`,
        at: p.createdAt,
      });
    }
    for (const pv of pendingVerifs) {
      timeline.push({
        type: 'payment_attempt',
        title: `পেমেন্ট ভেরিফাই চেষ্টা (${pv.status})`,
        detail: `TrxID: ${pv.trxId || 'N/A'} • ৳${pv.expectedAmount || 0}`,
        at: pv.createdAt,
      });
    }
    for (const n of crmLead?.notes || []) {
      timeline.push({
        type: 'admin_call_note',
        title: `এডমিন কল নোট (${n.adminName || 'Admin'})`,
        detail: n.text,
        at: n.createdAt,
      });
    }

    timeline.sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime());

    return {
      profile: {
        userId: resolvedUid,
        name: user?.name || crmLead?.userName || 'ফ্যামিলি গ্রাহক',
        phone: resolvedPhone,
        role: user?.role || 'seeker',
        isPaid: Boolean(user?.isPaid && (!user?.paidMonth || user.paidMonth === currentMonthYear)),
        everPaid: Boolean(user?.isPaid),
        paidMonth: user?.paidMonth || '',
        accountCreatedAt: user?.createdAt || null,
        lastActiveAt: user?.lastActiveAt || interestDoc?.lastActiveAt || null,
        platformLabel: pm.platformLabel,
        lastPlatformLabel: pm.lastPlatformLabel,
        contactUnlockCount: currentMonthDevice?.count || 0,
        customLimit: user?.customContactLimit || currentMonthDevice?.customLimit || 3,
        interestSummary: interestDoc?.summary || {},
      },
      crmLead: crmLead
        ? {
            leadStatus: crmLead.leadStatus,
            priority: crmLead.priority,
            callCount: crmLead.callCount || (crmLead.notes || []).length,
            objectionTags: crmLead.objectionTags || [],
            latestNote: crmLead.latestNote || '',
            nextFollowUpDate: crmLead.nextFollowUpDate || null,
            lastContactedAt: crmLead.lastContactedAt || null,
            notes: (crmLead.notes || []).slice().reverse(),
          }
        : null,
      viewedProperties,
      unlockedContacts,
      searchLogs: searchLogs.map((s) => ({
        id: String(s._id),
        source: s.source,
        queryText: s.queryText || '',
        area: s.area || '',
        subArea: s.subArea || '',
        tenantType: s.tenantType || '',
        budgetMax: s.budgetMax || 0,
        bedrooms: s.bedrooms || 0,
        matchedCount: s.matchedCount || 0,
        isUnmatched: Boolean(s.isUnmatched || s.matchedCount === 0),
        createdAt: s.createdAt,
      })),
      chatSessions: chatSessions.map((sess) => ({
        sessionId: sess.sessionId,
        state: sess.state || {},
        lastMessageAt: sess.lastMessageAt,
        messages: (sess.messages || []).slice(-30).map((m) => ({
          role: m.role,
          text: m.text,
          totalMatched: m.totalMatched || 0,
          createdAt: m.createdAt,
        })),
      })),
      houseHunterRequests: hhOrders,
      homeServiceBookings: hsBookings,
      payments: { smsLogs, pendingVerifs },
      timeline: timeline.slice(0, 80),
    };
  }
}

module.exports = new AdminService();
