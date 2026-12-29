const Notification = require('./notification.model');
const UserInterest = require('./userInterest.model');
const Property = require('../property/property.model');
const User = require('../auth/user.model');
const SearchDemandLog = require('../chat/searchDemandLog.model');
const ChatSession = require('../chat/chatSession.model');
const { sendFcmPushNotification } = require('../../config/firebase');
const {
  sendNotificationToUser,
  sendUnreadCountUpdate,
  sendNotificationReadUpdate,
} = require('../../config/socket');

class NotificationService {
  /**
   * Format Notification object
   */
  formatNotification(doc) {
    if (!doc) return null;
    const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
    obj.id = (obj.id || obj._id || '').toString();
    obj._id = obj._id || obj.id;
    if (obj.userId) obj.userId = obj.userId.toString();
    return obj;
  }

  /**
   * Get paginated notifications for user
   */
  async getNotifications(userId, query = {}) {
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter = { userId };
    if (query.unreadOnly === 'true' || query.unreadOnly === true) {
      filter.isRead = false;
    }

    const [notifications, total, unreadCount] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('data.propertyId', 'title rentPrice area subArea imageUrls tenantType isMess')
        .lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments({ userId, isRead: false }),
    ]);

    return {
      notifications: notifications.map((n) => this.formatNotification(n)),
      unreadCount,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  /**
   * Mark single notification as read
   */
  async markAsRead(userId, notificationId) {
    const notification = await Notification.findOneAndUpdate(
      { _id: notificationId, userId },
      { isRead: true, readAt: new Date() },
      { new: true }
    );
    if (!notification) {
      const error = new Error('নোটিফিকেশন পাওয়া যায়নি (Notification not found)');
      error.statusCode = 404;
      throw error;
    }

    // Real-Time Socket.IO emission
    try {
      const unreadCount = await Notification.countDocuments({ userId, isRead: false });
      sendNotificationReadUpdate(userId, notificationId);
      sendUnreadCountUpdate(userId, unreadCount);
    } catch (sockErr) {
      console.error('[Socket.IO Emit Error]:', sockErr.message);
    }

    // 3. Real-Time Socket.IO emission
    const formatted = this.formatNotification(notification);
    try {
      const unreadCount = await Notification.countDocuments({ userId, isRead: false });
      sendNotificationToUser(userId, formatted);
      sendUnreadCountUpdate(userId, unreadCount);
    } catch (sockErr) {
      console.error('[Socket.IO Emit Error]:', sockErr.message);
    }

    return formatted;
  }

  /**
   * Mark all user notifications as read
   */
  async markAllAsRead(userId) {
    const result = await Notification.updateMany(
      { userId, isRead: false },
      { isRead: true, readAt: new Date() }
    );

    // Real-Time Socket.IO emission
    try {
      sendUnreadCountUpdate(userId, 0);
    } catch (sockErr) {
      console.error('[Socket.IO Emit Error]:', sockErr.message);
    }

    return { markedCount: result.modifiedCount || 0 };
  }

  _computeSummary(views = [], fallbackProp = {}) {
    const typeCount = {};
    const areaCount = {};
    const subAreaCount = {};
    let totalBudget = 0;
    let budgetItems = 0;
    let minBudget = Infinity;
    let maxBudget = 0;

    for (const v of views) {
      const t = v.tenantType || 'Family';
      typeCount[t] = (typeCount[t] || 0) + 1;
      if (v.area) areaCount[v.area] = (areaCount[v.area] || 0) + 1;
      if (v.subArea) subAreaCount[v.subArea] = (subAreaCount[v.subArea] || 0) + 1;
      if (v.rentPrice > 0) {
        totalBudget += v.rentPrice;
        budgetItems++;
        if (v.rentPrice < minBudget) minBudget = v.rentPrice;
        if (v.rentPrice > maxBudget) maxBudget = v.rentPrice;
      }
    }

    const pickTop = (counts, fallback = '') => {
      let best = fallback;
      let bestFreq = 0;
      for (const [k, freq] of Object.entries(counts)) {
        if (freq > bestFreq) {
          bestFreq = freq;
          best = k;
        }
      }
      return best;
    };

    return {
      primaryTenantType: pickTop(typeCount, fallbackProp.tenantType || 'Family'),
      primaryArea: pickTop(areaCount, fallbackProp.area || ''),
      primarySubArea: pickTop(subAreaCount, fallbackProp.subArea || ''),
      avgBudget: budgetItems > 0 ? Math.round(totalBudget / budgetItems) : 0,
      minBudget: minBudget === Infinity ? 0 : minBudget,
      maxBudget,
      totalViews: views.length,
    };
  }

  /**
   * Merge any anonymous/device-only UserInterest & SearchDemandLog records into authenticated userId
   */
  async mergeDeviceHistoryToUser({ userId, deviceId, fcmToken = null } = {}) {
    if (!userId || !deviceId) return;
    try {
      const orphan = await UserInterest.findOne({
        deviceId,
        $or: [{ userId: null }, { userId: { $exists: false } }],
      });

      if (orphan) {
        const userInterest = await UserInterest.findOne({ userId });
        if (userInterest) {
          const seen = new Set(
            userInterest.viewedProperties.map(
              (v) => `${v.propertyId}_${new Date(v.viewedAt).getTime()}`
            )
          );
          for (const v of orphan.viewedProperties || []) {
            const key = `${v.propertyId}_${new Date(v.viewedAt).getTime()}`;
            if (!seen.has(key)) {
              seen.add(key);
              userInterest.viewedProperties.push(v);
            }
          }
          userInterest.viewedProperties.sort(
            (a, b) => new Date(a.viewedAt) - new Date(b.viewedAt)
          );
          if (userInterest.viewedProperties.length > 50) {
            userInterest.viewedProperties = userInterest.viewedProperties.slice(-50);
          }
          userInterest.deviceId = userInterest.deviceId || deviceId;
          if (fcmToken) userInterest.fcmToken = fcmToken;
          if (Array.isArray(orphan.platformsUsed) && orphan.platformsUsed.length > 0) {
            const mergedPlatforms = new Set([
              ...(userInterest.platformsUsed || []),
              ...orphan.platformsUsed,
            ]);
            userInterest.platformsUsed = Array.from(mergedPlatforms);
          }
          userInterest.summary = this._computeSummary(userInterest.viewedProperties);
          userInterest.lastActiveAt = new Date();
          await userInterest.save();
          await UserInterest.deleteOne({ _id: orphan._id });
        } else {
          orphan.userId = userId;
          if (fcmToken) orphan.fcmToken = fcmToken;
          await orphan.save();
        }
      }

      const u = await User.findById(userId).select('name phoneNumber').lean();
      if (u) {
        await Promise.all([
          SearchDemandLog.updateMany(
            { deviceId, $or: [{ userId: null }, { userId: { $exists: false } }] },
            { $set: { userId, userName: u.name || '', userPhone: u.phoneNumber || '' } }
          ),
          ChatSession.updateMany(
            { sessionId: deviceId, $or: [{ userId: null }, { userId: { $exists: false } }] },
            { $set: { userId, userName: u.name || '', userPhone: u.phoneNumber || '' } }
          ),
        ]);
      }
    } catch (err) {
      console.warn('[MergeDeviceHistory Error]:', err.message);
    }
  }

  /**
   * Save user's FCM device push token
   */
  async saveFcmToken(userId, fcmToken, deviceId = null) {
    if (!fcmToken || typeof fcmToken !== 'string') {
      const error = new Error('বৈধ FCM টোকেন প্রদান করুন (Valid fcmToken is required)');
      error.statusCode = 400;
      throw error;
    }

    const cleanToken = fcmToken.trim();

    if (userId) {
      await User.findByIdAndUpdate(userId, {
        fcmToken: cleanToken,
        pushTokenDead: false,
        lastActiveAt: new Date(),
      });
      await ChatSession.updateMany(
        { userId, lastPushStatus: { $in: ['NO_TOKEN', 'TOKEN_DEAD', 'FAILED'] } },
        { $set: { lastPushStatus: 'NONE', lastPushError: '' } }
      ).catch(() => {});
      if (deviceId) {
        await this.mergeDeviceHistoryToUser({ userId, deviceId, fcmToken: cleanToken });
      }
      await UserInterest.findOneAndUpdate(
        { userId },
        { fcmToken: cleanToken, ...(deviceId ? { deviceId } : {}) },
        { upsert: true }
      );
    } else if (deviceId) {
      await UserInterest.findOneAndUpdate(
        { deviceId },
        { fcmToken: cleanToken },
        { upsert: true }
      );
    }

    return { success: true, message: 'FCM টোকেন সফলভাবে সংরক্ষিত হয়েছে' };
  }

  /**
   * Record a property view event to track user implicit interest
   */
  async recordPropertyView({ userId, deviceId, propertyId, platform = 'app' }) {
    if (!propertyId) return null;
    const safePlatform = platform === 'web' ? 'web' : 'app';

    const property = await Property.findById(propertyId).lean();
    if (!property) return null;

    if (userId && deviceId) {
      await this.mergeDeviceHistoryToUser({ userId, deviceId });
    }

    const query = userId ? { userId } : { deviceId };
    if (!userId && !deviceId) return null;

    let interest = await UserInterest.findOne(query);
    if (!interest && !userId && deviceId) {
      // Check if this deviceId is already linked to a user
      const linked = await UserInterest.findOne({ deviceId }).lean();
      if (linked) interest = await UserInterest.findById(linked._id);
    }
    if (!interest) {
      interest = new UserInterest({
        ...(userId ? { userId } : {}),
        ...(deviceId ? { deviceId } : {}),
        viewedProperties: [],
        platformsUsed: [safePlatform],
        lastPlatform: safePlatform,
        summary: {},
      });
    } else {
      if (deviceId && !interest.deviceId) {
        interest.deviceId = deviceId;
      }
      const pSet = new Set(Array.isArray(interest.platformsUsed) ? interest.platformsUsed : []);
      pSet.add(safePlatform);
      interest.platformsUsed = Array.from(pSet);
      interest.lastPlatform = safePlatform;
    }

    // Check if viewed very recently (within 30 seconds) to avoid rapid spam clicks
    const lastView = interest.viewedProperties[interest.viewedProperties.length - 1];
    const isRecentDuplicate =
      lastView &&
      lastView.propertyId.toString() === property._id.toString() &&
      Date.now() - new Date(lastView.viewedAt).getTime() < 30 * 1000;

    if (!isRecentDuplicate) {
      interest.viewedProperties.push({
        propertyId: property._id,
        tenantType: property.isMess ? 'Mess' : property.tenantType || 'Family',
        area: property.area || '',
        subArea: property.subArea || '',
        rentPrice: Number(property.rentPrice) || 0,
        isMess: Boolean(property.isMess),
        platform: safePlatform,
        viewedAt: new Date(),
      });

      // Keep only last 50 viewed properties
      if (interest.viewedProperties.length > 50) {
        interest.viewedProperties = interest.viewedProperties.slice(-50);
      }
    }

    interest.summary = this._computeSummary(interest.viewedProperties, property);

    interest.lastActiveAt = new Date();
    await interest.save();

    if (userId) {
      const now = new Date();
      const platformSet = {
        lastActiveAt: now,
        lastPlatform: safePlatform,
        ...(safePlatform === 'web' ? { lastWebActiveAt: now } : { lastAppActiveAt: now }),
      };
      await User.findByIdAndUpdate(userId, {
        $addToSet: { platformsUsed: safePlatform },
        $set: platformSet,
      });
      await User.updateOne(
        { _id: userId, whatsappWinBackSentAt: { $ne: null }, winBackRecoveredAt: null },
        { $set: { winBackRecoveredAt: now } }
      ).catch(() => {});
      await ChatSession.updateMany(
        { userId, winBackStatus: 'SENT_WHATSAPP' },
        { $set: { winBackStatus: 'RECOVERED', winBackRecoveredAt: now } }
      ).catch(() => {});
    }

    return interest;
  }

  /**
   * Dispatch notification to user (In-app + FCM Push)
   */
  async createAndSendNotification({ userId, title, body, type = 'RECOMMENDATION', data = {} }) {
    if (!userId) return null;

    // 1. Create In-App Notification Record
    const notification = await Notification.create({
      userId,
      title,
      body,
      type,
      data,
    });

    // 2. Fetch User to check FCM Token & dispatch real push notification
    try {
      const user = await User.findById(userId).select('fcmToken').lean();
      if (user && user.fcmToken) {
        console.log(`[FCM PUSH] Dispatching push notification to user ${userId} (Token: ${user.fcmToken.slice(0, 10)}...): "${title}"`);
        sendFcmPushNotification({
          token: user.fcmToken,
          title,
          body,
          data: {
            propertyId: data.propertyId ? data.propertyId.toString() : '',
            action: data.action || 'VIEW_PROPERTY',
            type,
          },
        })
          .then((res) => {
            if (res && res.isTokenDead) {
              console.log(`[FCM Auto-Clean] Clearing expired/invalid token for user ${userId}`);
              User.findByIdAndUpdate(userId, { fcmToken: null }).catch(() => {});
            }
          })
          .catch((fcmErr) => console.error('[FCM Send Error]:', fcmErr.message));
      }
    } catch (pushErr) {
      console.error('[NotificationService] Push delivery error:', pushErr.message);
    }

    // 3. Real-Time Socket.IO emission
    const formatted = this.formatNotification(notification);
    try {
      const unreadCount = await Notification.countDocuments({ userId, isRead: false });
      sendNotificationToUser(userId, formatted);
      sendUnreadCountUpdate(userId, unreadCount);
    } catch (sockErr) {
      console.error('[Socket.IO Emit Error]:', sockErr.message);
    }

    return formatted;
  }

  /**
   * Get user interest profile (for debugging/admin/recommendation)
   */
  async getUserInterest(userId) {
    return UserInterest.findOne({ userId })
      .populate('viewedProperties.propertyId', 'title rentPrice area imageUrls')
      .lean();
  }

  /**
   * Reactivate a community-paused property directly from a notification
   */
  async reactivateFromNotification(userId, notificationId) {
    const notification = await Notification.findOne({ _id: notificationId, userId });
    if (!notification) {
      const error = new Error('নোটিফিকেশন পাওয়া যায়নি (Notification not found)');
      error.statusCode = 404;
      throw error;
    }

    const propertyId = notification.data ? notification.data.propertyId : null;
    if (!propertyId) {
      const error = new Error('এই নোটিফিকেশনে কোনো প্রপার্টি সংযুক্ত নেই');
      error.statusCode = 400;
      throw error;
    }

    // Call PropertyService reactivate method
    const propertyService = require('../property/property.service');
    const property = await propertyService.reactivateCommunityPausedProperty(propertyId, userId);

    // Update notification record
    notification.isRead = true;
    notification.readAt = new Date();
    if (!notification.data.metadata) {
      notification.data.metadata = {};
    }
    notification.data.metadata.isReactivated = true;
    notification.data.metadata.reactivatedAt = new Date();
    notification.markModified('data');
    await notification.save();

    // Real-Time Socket.IO emission
    try {
      const unreadCount = await Notification.countDocuments({ userId, isRead: false });
      sendNotificationReadUpdate(userId, notificationId);
      sendUnreadCountUpdate(userId, unreadCount);
    } catch (sockErr) {
      console.error('[Socket.IO Emit Error]:', sockErr.message);
    }

    return {
      success: true,
      message: 'বিজ্ঞাপনটি সফলভাবে পুনরায় চালু (Active) করা হয়েছে',
      property,
      notification: this.formatNotification(notification),
    };
  }
}

module.exports = new NotificationService();

