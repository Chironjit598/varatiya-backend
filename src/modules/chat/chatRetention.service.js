const ChatSession = require('./chatSession.model');
const Property = require('../property/property.model');
const propertyService = require('../property/property.service');
const User = require('../auth/user.model');
const UserInterest = require('../notification/userInterest.model');
const Notification = require('../notification/notification.model');
const locationHelper = require('../../utils/locationHelper');
const { sendFcmPushNotification } = require('../../config/firebase');
const {
  sendNotificationToUser,
  sendUnreadCountUpdate,
} = require('../../config/socket');

const AREA_BANGLA_NAMES = {
  Mirpur: 'মিরপুর',
  Dhanmondi: 'ধানমন্ডি',
  Mohammadpur: 'মোহাম্মদপুর',
  Adabor: 'আদাবর',
  Uttara: 'উত্তরা',
  Badda: 'বাড্ডা',
  Banasree: 'বনশ্রী',
  Rampura: 'রামপুরা',
  Khilgaon: 'খিলগাঁও',
  Mohakhali: 'মহাখালী',
  'Bashundhara R/A': 'বসুন্ধরা',
  Gulshan: 'গুলশান',
  Banani: 'বনানী',
  Farmgate: 'ফার্মগেট',
  Shahbagh: 'শাহবাগ',
  Jatrabari: 'যাত্রাবাড়ী',
  Motijheel: 'মতিঝিল',
  Moghbazar: 'মগবাজার',
  Malibagh: 'মালিবাগ',
  Shyamoli: 'শ্যামলী',
  Agargaon: 'আগারগাঁও',
  Cantonment: 'ক্যান্টনমেন্ট / কাফরুল',
  Bhatara: 'ভাটারা',
  Khilkhet: 'খিলক্ষেত',
  'Old Dhaka': 'পুরান ঢাকা',
  Aftabnagar: 'আফতাবনগর',
  Savar: 'সাভার',
  Gazipur: 'গাজীপুর',
  Narayanganj: 'নারায়ণগঞ্জ',
};

const TENANT_BN = {
  Family: 'ফ্যামিলি',
  'Bachelor (Male)': 'ব্যাচেলর (ছেলে)',
  'Bachelor (Female)': 'ব্যাচেলর (মেয়ে)',
  Sublet: 'সাবলেট',
  'Hindu Mess': 'হিন্দু মেস',
  Mess: 'মেস সিট',
};

class ChatRetentionService {
  /**
   * Allowed Bangladesh hours: 07:00 AM to 10:59 PM (7 <= bdHour < 23)
   */
  isWithinChatFollowUpHours() {
    const now = new Date();
    const bdHour = (now.getUTCHours() + 6) % 24;
    return bdHour >= 7 && bdHour < 23;
  }

  _getTodayDateStringBD() {
    const now = new Date();
    const bdTime = new Date(now.getTime() + 6 * 60 * 60 * 1000);
    return bdTime.toISOString().slice(0, 10);
  }

  _escapeRegex(str = '') {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  _getAreaLabelBn(area) {
    if (!area) return 'আপনার পছন্দের এলাকা';
    return AREA_BANGLA_NAMES[area] || area;
  }

  /**
   * Find closest neighboring areas using BD_AREAS Haversine coordinates
   */
  getNearbyAreaNames(areaName, maxCount = 4) {
    if (!areaName || typeof areaName !== 'string') return [];
    const targetCoords = locationHelper.getCoordinatesForArea(areaName);
    if (!Array.isArray(targetCoords) || targetCoords.length < 2) return [];

    const [tLng, tLat] = targetCoords;
    const targetLower = areaName.trim().toLowerCase();
    const isDhaka = locationHelper.isDhakaArea(areaName);
    const maxRadiusKm = isDhaka ? 11 : 35;

    const scored = [];
    for (const areaObj of locationHelper.BD_AREAS || []) {
      if (!areaObj || !areaObj.name || !Array.isArray(areaObj.coordinates)) continue;
      if (areaObj.name.toLowerCase() === targetLower) continue;
      const [aLng, aLat] = areaObj.coordinates;
      const distKm = locationHelper.getHaversineDistanceKm(tLat, tLng, aLat, aLng);
      if (distKm > 0.2 && distKm <= maxRadiusKm) {
        scored.push({ name: areaObj.name, distKm });
      }
    }

    scored.sort((a, b) => a.distKm - b.distKm);
    return scored.slice(0, maxCount).map((s) => s.name);
  }

  async _getExcludedPropertyIds(session) {
    const excluded = new Set();
    if (Array.isArray(session.sentPropertyIds)) {
      session.sentPropertyIds.forEach((id) => {
        if (id) excluded.add(id.toString());
      });
    }

    const interestQueryOr = [];
    if (session.userId) interestQueryOr.push({ userId: session.userId });
    if (session.deviceId) interestQueryOr.push({ deviceId: session.deviceId });

    if (interestQueryOr.length > 0) {
      const interests = await UserInterest.find({ $or: interestQueryOr })
        .select('viewedProperties.propertyId')
        .lean();
      interests.forEach((doc) => {
        (doc.viewedProperties || []).forEach((v) => {
          if (v.propertyId) excluded.add(v.propertyId.toString());
        });
      });
    }

    return Array.from(excluded);
  }

  _buildTenantAndBudgetAnds(state = {}, { budgetMultiplier = 1.0 } = {}) {
    const ands = [];
    if (state.isMess === true) {
      ands.push({ isMess: true });
    } else if (state.tenantType) {
      if (state.tenantType === 'Sublet') {
        ands.push({
          $or: [
            { rentType: 'single_room', isMess: false },
            { tenantTypes: 'Sublet' },
            { tenantType: 'Sublet' },
          ],
        });
      } else {
        const rxT = new RegExp(this._escapeRegex(state.tenantType), 'i');
        ands.push({
          $or: [
            { tenantTypes: { $in: [state.tenantType, 'Any'] } },
            { tenantType: rxT },
            { tenantType: 'Any' },
          ],
        });
      }
    }

    if (state.budgetMax && Number(state.budgetMax) > 0) {
      const cap = Math.round(Number(state.budgetMax) * budgetMultiplier);
      ands.push({
        $or: [
          { rentPrice: { $gt: 0, $lte: cap } },
          { rentPrice: 0 },
          { isNegotiable: true },
        ],
      });
    }
    return ands;
  }

  /**
   * Find unseen & unsent matching properties for a ChatSession.
   * Priority: Exact area/subArea -> Exact area relaxed -> Nearby areas (fallback).
   */
  async findFreshPropertiesForSession(session, { includeNearby = true, limit = 4 } = {}) {
    const state = session.state || {};
    if (!state.area) return { properties: [], sourceType: 'none', matchedArea: '' };

    const excludedIds = await this._getExcludedPropertyIds(session);
    const baseFilter = {
      isActive: true,
      isCommunityPaused: { $ne: true },
      ...(excludedIds.length > 0 ? { _id: { $nin: excludedIds } } : {}),
    };

    const areaPattern = locationHelper.buildAreaRegexPattern(state.area) || this._escapeRegex(state.area);
    const rxArea = new RegExp(areaPattern, 'i');

    const queryTier = async (areaRegex, { useSubArea = false, budgetMult = 1.15, useTenant = true } = {}) => {
      const ands = [
        { $or: [{ area: areaRegex }, { subArea: areaRegex }, { detailedAddress: areaRegex }, { title: areaRegex }] },
      ];
      if (useSubArea && state.subArea) {
        const subPat = locationHelper.buildSubAreaRegexPattern(state.subArea) || this._escapeRegex(state.subArea);
        const rxSub = new RegExp(subPat, 'i');
        ands.push({ $or: [{ subArea: rxSub }, { detailedAddress: rxSub }, { title: rxSub }] });
      }
      if (useTenant) {
        ands.push(...this._buildTenantAndBudgetAnds(state, { budgetMultiplier: budgetMult }));
      } else if (state.budgetMax && Number(state.budgetMax) > 0) {
        ands.push(...this._buildTenantAndBudgetAnds({ budgetMax: state.budgetMax }, { budgetMultiplier: budgetMult }));
      }

      return Property.find({ ...baseFilter, $and: ands })
        .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();
    };

    // Tier 1: Exact area + subArea + tenant + budget
    if (state.subArea) {
      const exactSub = await queryTier(rxArea, { useSubArea: true, budgetMult: 1.15, useTenant: true });
      if (exactSub.length > 0) {
        return { properties: exactSub, sourceType: 'exact_area', matchedArea: state.area };
      }
    }

    // Tier 2: Same area + tenant + slightly flexible budget
    const sameAreaMatches = await queryTier(rxArea, { useSubArea: false, budgetMult: 1.25, useTenant: true });
    if (sameAreaMatches.length > 0) {
      return { properties: sameAreaMatches, sourceType: 'exact_area', matchedArea: state.area };
    }

    // Tier 3: Nearby areas fallback
    if (includeNearby) {
      const nearbyNames = this.getNearbyAreaNames(state.area, 4);
      for (const nearName of nearbyNames) {
        const nearPat = locationHelper.buildAreaRegexPattern(nearName) || this._escapeRegex(nearName);
        const rxNear = new RegExp(nearPat, 'i');
        const nearMatches = await queryTier(rxNear, { useSubArea: false, budgetMult: 1.25, useTenant: true });
        if (nearMatches.length > 0) {
          return { properties: nearMatches, sourceType: 'nearby_area', matchedArea: nearName };
        }
      }
    }

    return { properties: [], sourceType: 'none', matchedArea: '' };
  }

  /**
   * Append follow-up message to ChatSession, track unseen count/pause, and dispatch FCM + In-App Push
   */
  async dispatchFollowUp({ session, properties, replyText, pushTitle, pushBody, triggerType = 'PERIODIC_3H' }) {
    if (!session || !Array.isArray(properties) || properties.length === 0) return null;

    const now = new Date();
    const propIds = properties.map((p) => p._id || p.id).filter(Boolean);
    const nextUnseenCount = (session.unseenAutoMsgCount || 0) + 1;
    const shouldPause = nextUnseenCount >= 5;

    const msgItem = {
      role: 'assistant',
      text: replyText,
      propertyIds: propIds,
      totalMatched: properties.length,
      showAlertCta: false,
      showHouseHunterCta: (session.totalAutoMsgsSent || 0) >= 2,
      stateSnapshot: session.state || {},
      isAutoFollowUp: true,
      triggerType,
      createdAt: now,
    };

    // Resolve FCM token from User or UserInterest
    let targetUser = null;
    if (session.userId) {
      targetUser = await User.findById(session.userId).select('fcmToken pushTokenDead name').lean();
    }
    let fcmToken = targetUser?.fcmToken || null;
    if (!fcmToken && session.deviceId) {
      const devInt = await UserInterest.findOne({ deviceId: session.deviceId }).select('fcmToken').lean();
      if (devInt?.fcmToken) fcmToken = devInt.fcmToken;
    }

    let lastPushStatus = 'NO_TOKEN';
    let lastPushError = '';

    if (fcmToken) {
      try {
        const pushRes = await sendFcmPushNotification({
          token: fcmToken,
          title: pushTitle,
          body: pushBody,
          data: {
            type: 'CHAT_FOLLOWUP',
            action: 'OPEN_CHAT',
            sessionId: session.sessionId,
            triggerType,
            propertyId: propIds[0] ? propIds[0].toString() : '',
          },
        });

        if (pushRes && pushRes.success) {
          lastPushStatus = 'SENT';
        } else if (pushRes && pushRes.isTokenDead) {
          lastPushStatus = 'TOKEN_DEAD';
          lastPushError = pushRes.error || 'Token expired or uninstalled';
          if (session.userId) {
            await User.findByIdAndUpdate(session.userId, { fcmToken: null, pushTokenDead: true }).catch(() => {});
          }
        } else {
          lastPushStatus = 'FAILED';
          lastPushError = (pushRes && pushRes.error) || 'Push delivery failed';
        }
      } catch (err) {
        lastPushStatus = 'FAILED';
        lastPushError = err.message || 'FCM exception';
      }
    }

    const todayStr = this._getTodayDateStringBD();
    const prevTodayCount = session.lastAutoMsgDate === todayStr ? (session.autoMsgCountToday || 0) : 0;

    await ChatSession.updateOne(
      { _id: session._id },
      {
        $push: {
          messages: {
            $each: [msgItem],
            $slice: -60,
          },
        },
        $addToSet: {
          sentPropertyIds: { $each: propIds },
        },
        $set: {
          lastAutoMsgSentAt: now,
          lastAutoMsgDate: todayStr,
          autoMsgCountToday: prevTodayCount + 1,
          lastMessageAt: now,
          unseenAutoMsgCount: nextUnseenCount,
          autoFollowUpPaused: shouldPause,
          lastPushStatus,
          lastPushError,
          lastPushSentAt: now,
        },
        $inc: {
          messageCount: 1,
          totalAutoMsgsSent: 1,
        },
      }
    );

    // Also store in-app notification + emit real-time socket if logged in user
    if (session.userId) {
      try {
        const notif = await Notification.create({
          userId: session.userId,
          title: pushTitle,
          body: pushBody,
          type: 'CHAT_FOLLOWUP',
          data: {
            propertyId: propIds[0] || null,
            sessionId: session.sessionId,
            action: 'OPEN_CHAT',
            metadata: { triggerType, count: properties.length },
          },
        });
        const unreadCount = await Notification.countDocuments({ userId: session.userId, isRead: false });
        sendNotificationToUser(session.userId, notif.toJSON ? notif.toJSON() : notif);
        sendUnreadCountUpdate(session.userId, unreadCount);
      } catch (notifErr) {
        console.warn('[ChatRetention] In-app notif error:', notifErr.message);
      }
    }

    return {
      sessionId: session.sessionId,
      lastPushStatus,
      unseenAutoMsgCount: nextUnseenCount,
      autoFollowUpPaused: shouldPause,
    };
  }

  /**
   * 3-Hour Fixed-Slot Intelligent Follow-Up Sweep (7 AM, 10 AM, 1 PM, 4 PM, 7 PM, 10 PM BST)
   */
  async processThreeHourFollowUps() {
    if (!this.isWithinChatFollowUpHours()) return { skipped: 'quiet_hours', sent: 0 };

    const now = new Date();
    const todayStr = this._getTodayDateStringBD();
    // 2h 45m grace window so someone who chatted slightly after the previous slot joins the next 3h batch
    const slotEligibilityCutoff = new Date(now.getTime() - 165 * 60 * 1000);
    const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

    const sessions = await ChatSession.find({
      'state.area': { $nin: ['', null] },
      foundHouseStatus: { $ne: 'FOUND' },
      autoFollowUpPaused: { $ne: true },
      unseenAutoMsgCount: { $lt: 5 },
      $and: [
        {
          $or: [
            { lastUserInteractionAt: { $lte: slotEligibilityCutoff, $gte: fourteenDaysAgo } },
            { lastUserInteractionAt: { $exists: false }, lastChatSeenAt: { $lte: slotEligibilityCutoff, $gte: fourteenDaysAgo } },
          ],
        },
        {
          $or: [
            { lastAutoMsgSentAt: null },
            { lastAutoMsgSentAt: { $lte: slotEligibilityCutoff } },
          ],
        },
        {
          $or: [
            { lastAutoMsgDate: { $ne: todayStr } },
            { autoMsgCountToday: { $lt: 3 } },
          ],
        },
      ],
    })
      .sort({ lastAutoMsgSentAt: 1, lastUserInteractionAt: -1 })
      .limit(40)
      .lean();

    let sentCount = 0;
    for (const session of sessions) {
      try {
        const result = await this.findFreshPropertiesForSession(session, {
          includeNearby: true,
          limit: 4,
        });

        if (!result.properties || result.properties.length === 0) {
          // Bump lastAutoMsgSentAt so this session waits until next slot/new listing
          await ChatSession.updateOne({ _id: session._id }, { $set: { lastAutoMsgSentAt: now } });
          continue;
        }

        const origAreaBn = this._getAreaLabelBn(session.state?.area);
        const matchAreaBn = this._getAreaLabelBn(result.matchedArea);
        const tLabel = session.state?.isMess
          ? 'মেস/সিট'
          : (TENANT_BN[session.state?.tenantType] || 'বাসা');
        const firstProp = result.properties[0];
        const firstPrice = firstProp.rentPrice ? `৳${Number(firstProp.rentPrice).toLocaleString('en-US')}` : 'আলোচনা সাপেক্ষে';
        const autoNum = (session.totalAutoMsgsSent || 0) + 1;

        let replyText = '';
        let pushTitle = '';
        let pushBody = '';

        if (result.sourceType === 'nearby_area') {
          replyText = `আসসালামু আলাইকুম। আপনি ${origAreaBn} এলাকায় ${tLabel} খুঁজছিলেন। সেখানে এই মুহূর্তে আপনার না-দেখা নতুন কোনো বাসা যুক্ত হয়নি, তবে একদম পাশের ${matchAreaBn} এলাকায় আপনার চাহিদার সাথে সামঞ্জস্যপূর্ণ ${result.properties.length}টি বাসা পাওয়া গেছে। চাইলে নিচে দেখতে পারেন:`;
          pushTitle = `${origAreaBn}-এর পাশে ${matchAreaBn}-এ ${result.properties.length}টি ${tLabel}`;
          pushBody = `${firstProp.title} (ভাড়া: ${firstPrice}) — বিস্তারিত দেখতে ট্যাপ করুন।`;
        } else if (autoNum === 1) {
          replyText = `আসসালামু আলাইকুম। আপনি ${origAreaBn} এলাকায় ${tLabel} খুঁজছিলেন—আপনি আগে দেখেননি এমন আরও ${result.properties.length}টি উপযুক্ত বাসার তালিকা নিচে দেওয়া হলো:`;
          pushTitle = `${origAreaBn}-এ আপনার জন্য ${result.properties.length}টি নতুন ${tLabel}`;
          pushBody = `${firstProp.title} (ভাড়া: ${firstPrice}) — বাসাগুলো দেখতে ট্যাপ করুন।`;
        } else {
          replyText = `আসসালামু আলাইকুম। ${origAreaBn} এলাকায় এখনো কি ${tLabel} খুঁজছেন? আপনার পছন্দের সাথে মিলিয়ে আরও ${result.properties.length}টি না-দেখা অপশন পাওয়া গেছে। সময় পেলে দেখে নিতে পারেন:`;
          pushTitle = `${origAreaBn}-এ আরও ${result.properties.length}টি ${tLabel} আপডেট`;
          pushBody = `${firstProp.title} (ভাড়া: ${firstPrice}) — বিস্তারিত দেখতে ট্যাপ করুন।`;
        }

        await this.dispatchFollowUp({
          session,
          properties: result.properties,
          replyText,
          pushTitle,
          pushBody,
          triggerType: result.sourceType === 'nearby_area' ? 'PERIODIC_3H_NEARBY' : 'PERIODIC_3H',
        });
        sentCount++;
      } catch (err) {
        console.error(`[ChatRetention] 3h sweep error (${session.sessionId}):`, err.message);
      }
    }

    return { skipped: null, checked: sessions.length, sent: sentCount };
  }

  /**
   * Real-time notification whenever a brand-new property is posted matching a seeker's last chat location
   */
  async onNewPropertyCreated(propertyDoc) {
    if (!propertyDoc || !propertyDoc._id || !propertyDoc.area) return { sent: 0 };
    if (!this.isWithinChatFollowUpHours()) return { skipped: 'quiet_hours', sent: 0 };

    const property = typeof propertyDoc.toObject === 'function' ? propertyDoc.toObject() : propertyDoc;
    const todayStr = this._getTodayDateStringBD();
    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const areaPattern = locationHelper.buildAreaRegexPattern(property.area) || this._escapeRegex(property.area);
    const rxArea = new RegExp(areaPattern, 'i');

    const candidateSessions = await ChatSession.find({
      'state.area': rxArea,
      foundHouseStatus: { $ne: 'FOUND' },
      sentPropertyIds: { $ne: property._id },
      $and: [
        {
          $or: [
            { lastUserInteractionAt: { $gte: fourteenDaysAgo } },
            { lastUserInteractionAt: { $exists: false }, lastChatSeenAt: { $gte: fourteenDaysAgo } },
          ],
        },
        {
          $or: [
            { autoFollowUpPaused: { $ne: true } },
            {
              autoFollowUpPaused: true,
              lastAutoMsgSentAt: { $lte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
            },
          ],
        },
        {
          $or: [
            { lastAutoMsgDate: { $ne: todayStr } },
            { autoMsgCountToday: { $lt: 4 } },
          ],
        },
      ],
    })
      .limit(50)
      .lean();

    let sent = 0;
    const propTenants = Array.isArray(property.tenantTypes) && property.tenantTypes.length > 0
      ? property.tenantTypes
      : [property.tenantType || 'Any'];

    for (const session of candidateSessions) {
      try {
        const st = session.state || {};
        // Check tenantType compatibility
        if (st.isMess === true && !property.isMess) continue;
        if (st.tenantType && st.tenantType !== 'Any') {
          if (st.tenantType === 'Sublet') {
            const isSub = !property.isMess && (property.rentType === 'single_room' || propTenants.includes('Sublet'));
            if (!isSub) continue;
          } else if (!propTenants.includes(st.tenantType) && !propTenants.includes('Any')) {
            continue;
          }
        }
        // Check budget compatibility (within 25% flexibility)
        if (st.budgetMax && Number(st.budgetMax) > 0 && property.rentPrice > 0) {
          if (property.rentPrice > Math.round(Number(st.budgetMax) * 1.25)) continue;
        }

        const areaBn = this._getAreaLabelBn(property.area);
        const priceLabel = property.rentPrice ? `৳${Number(property.rentPrice).toLocaleString('en-US')}` : 'আলোচনা সাপেক্ষে';
        const formatted = propertyService.formatProperty(property);

        const isReactivation = session.autoFollowUpPaused === true;
        const replyText = isReactivation
          ? `আসসালামু আলাইকুম। আপনি পূর্বে ${areaBn} এলাকায় বাসা খুঁজছিলেন—এইমাত্র আপনার চাহিদা অনুযায়ী নতুন একটি বাসা যুক্ত হয়েছে। বিস্তারিত নিচে দেখুন:`
          : `নতুন বাসার আপডেট! আপনি ${areaBn} এলাকায় বাসা খুঁজছিলেন—এইমাত্র সেখানে আপনার চাহিদা অনুযায়ী নতুন একটি বাসা যুক্ত হয়েছে। নিচে দেখুন:`;

        await this.dispatchFollowUp({
          session,
          properties: [formatted],
          replyText,
          pushTitle: `${areaBn}-এ নতুন বাসা যুক্ত হয়েছে`,
          pushBody: `${property.title} (ভাড়া: ${priceLabel}) — বিস্তারিত দেখতে ট্যাপ করুন।`,
          triggerType: 'NEW_PROPERTY_INSTANT',
        });
        sent++;
      } catch (err) {
        console.error(`[ChatRetention] Instant new property error (${session.sessionId}):`, err.message);
      }
    }

    return { sent };
  }

  /**
   * Mark chat as seen when user opens the chat sheet or taps the push notification
   */
  async markChatSeen({ sessionId = null, user = null } = {}) {
    const clean = typeof sessionId === 'string' ? sessionId.trim().slice(0, 120) : '';
    const conditions = [];
    if (clean) conditions.push({ sessionId: clean });
    if (user && user._id) conditions.push({ userId: user._id });
    if (conditions.length === 0) return { ok: true };

    const now = new Date();
    await ChatSession.updateMany(
      { $or: conditions },
      {
        $set: {
          unseenAutoMsgCount: 0,
          autoFollowUpPaused: false,
          lastChatSeenAt: now,
          lastUserInteractionAt: now,
        },
        $inc: { totalSeenCount: 1 },
      }
    );

    await ChatSession.updateMany(
      { $or: conditions, winBackStatus: 'SENT_WHATSAPP' },
      { $set: { winBackStatus: 'RECOVERED', winBackRecoveredAt: now } }
    );

    if (user && user._id) {
      await User.updateOne(
        { _id: user._id, whatsappWinBackSentAt: { $ne: null }, winBackRecoveredAt: null },
        { $set: { winBackRecoveredAt: now } }
      ).catch(() => {});
      await User.updateOne({ _id: user._id }, { $set: { lastActiveAt: now } }).catch(() => {});
    }

    return { ok: true, seenAt: now };
  }

  /**
   * Mark whether user already found a house or wants to continue searching
   */
  async markFoundHouse({ sessionId = null, user = null, status = 'FOUND' } = {}) {
    const clean = typeof sessionId === 'string' ? sessionId.trim().slice(0, 120) : '';
    const resolvedStatus = status === 'SEARCHING' ? 'SEARCHING' : 'FOUND';
    const conditions = [];
    if (clean) conditions.push({ sessionId: clean });
    if (user && user._id) conditions.push({ userId: user._id });
    if (conditions.length === 0) return { status: resolvedStatus };

    const now = new Date();
    const isFound = resolvedStatus === 'FOUND';
    const replyText = isFound
      ? 'অভিনন্দন! 🎉 আপনি বাসা পেয়ে গেছেন জেনে খুব ভালো লাগল। এখন থেকে আর অটো-মেসেজ পাঠিয়ে বিরক্ত করব না। ভবিষ্যতে বাসা বদল বা হোম সার্ভিস লাগলে "আমাদের সেবাসমূহ" থেকে সাহায্য নিতে পারেন!'
      : 'দারুণ! আমরা আবার আপনার পছন্দের এলাকার নতুন বাসাগুলোর আপডেট পাঠানো চালু রাখলাম। 🔍';

    await ChatSession.updateMany(
      { $or: conditions },
      {
        $set: {
          foundHouseStatus: resolvedStatus,
          autoFollowUpPaused: isFound,
          unseenAutoMsgCount: 0,
          lastChatSeenAt: now,
          ...(isFound ? { winBackStatus: 'FOUND_HOUSE' } : { winBackStatus: 'NONE' }),
        },
        $push: {
          messages: {
            $each: [
              {
                role: 'assistant',
                text: replyText,
                propertyIds: [],
                totalMatched: 0,
                isAutoFollowUp: false,
                createdAt: now,
              },
            ],
            $slice: -60,
          },
        },
      }
    );

    return { status: resolvedStatus, replyText };
  }
}

module.exports = new ChatRetentionService();
