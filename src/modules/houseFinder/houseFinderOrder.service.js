const HouseFinderApplication = require('./houseFinderApplication.model');
const HouseFinderSubmission = require('./houseFinderSubmission.model');
const OrderChatMessage = require('./orderChatMessage.model');
const HouseHunterRequest = require('../houseHunter/houseHunter.model');
const User = require('../auth/user.model');
const Notification = require('../notification/notification.model');
const { sendFcmPushNotification } = require('../../config/firebase');
const { checkMessageCompliance, evaluateChatMessageSmart } = require('./chatGuard.util');

async function notifyUserByPhone(phone, { title, body, data = {} }) {
  try {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length < 10) return;
    const l10 = digits.slice(-10);
    const user = await User.findOne({ phoneNumber: new RegExp(`${l10}$`) })
      .select('_id fcmToken')
      .lean();
    if (!user || !user.fcmToken) return;
    await sendFcmPushNotification({
      token: user.fcmToken,
      title,
      body,
      data,
    });
  } catch (err) {
    console.warn('[HouseFinder Push] Skipped:', err.message);
  }
}

function last10Digits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function isSamePhone(a, b) {
  const la = last10Digits(a);
  const lb = last10Digits(b);
  return la.length === 10 && la === lb;
}

const CLAIM_LOCK_HOURS = 48;
const MAX_ACTIVE_CLAIMS_PER_FINDER = 3;
const NO_RESPONSE_ALERT_HOURS = 6;
const ADMIN_ALERT_PHONES = Array.from(
  new Set(
    ['01306070598', ...(process.env.ADMIN_ALERT_PHONES || '').split(',')]
      .map((p) => last10Digits(p))
      .filter((p) => p.length === 10)
  )
);

async function notifyAdmins({ title, body, data = {} }) {
  for (const l10 of ADMIN_ALERT_PHONES) {
    try {
      const adminUser = await User.findOne({ phoneNumber: new RegExp(`${l10}$`) })
        .select('_id fcmToken')
        .lean();
      if (!adminUser) continue;

      Notification.create({
        userId: adminUser._id,
        title,
        body,
        type: 'SYSTEM',
        data: {
          action: 'ADMIN_FINDER_NO_RESPONSE',
          metadata: data,
        },
      }).catch(() => {});

      if (adminUser.fcmToken) {
        await sendFcmPushNotification({
          token: adminUser.fcmToken,
          title,
          body,
          data,
        });
      }
    } catch (err) {
      console.warn('[Admin Alert] Skipped:', err.message);
    }
  }
}

class HouseFinderOrderService {
  /**
   * Auto-handle expired 48h/96h Finder locks on PAID_ACTIVE orders (with NO active SUBMITTED video):
   * - If Finder already used 2 self-extensions (4 days total = 48h + 24h + 24h):
   *     DO NOT auto-unlock! Flag `needsAdminTimeDecision = true` so Admin calls Finder & decides.
   * - If Finder used < 2 extensions and let timer expire:
   *     Auto-unlock cleanly so another Finder can pick up the order.
   */
  async releaseExpiredOrderLocks() {
    const now = new Date();
    const expiredOrders = await HouseHunterRequest.find({
      status: 'PAID_ACTIVE',
      claimedByFinder: { $ne: null },
      claimExpiresAt: { $lte: now },
      needsAdminTimeDecision: { $ne: true },
    })
      .select('_id finderExtensionCount')
      .lean();

    if (!expiredOrders.length) return 0;

    const candidateIds = expiredOrders.map((o) => o._id);
    const ordersWithActiveSub = await HouseFinderSubmission.distinct('orderRequest', {
      orderRequest: { $in: candidateIds },
      status: { $in: ['SUBMITTED', 'CLIENT_APPROVED', 'DEAL_CONFIRMED'] },
    });
    const protectedSet = new Set(ordersWithActiveSub.map((id) => String(id)));

    const unlockIds = [];
    const adminReviewIds = [];
    for (const o of expiredOrders) {
      if (protectedSet.has(String(o._id))) continue;
      if ((o.finderExtensionCount || 0) >= 2) {
        adminReviewIds.push(o._id);
      } else {
        unlockIds.push(o._id);
      }
    }

    if (adminReviewIds.length) {
      await HouseHunterRequest.updateMany(
        { _id: { $in: adminReviewIds } },
        { $set: { needsAdminTimeDecision: true } }
      );
    }

    if (unlockIds.length) {
      await HouseHunterRequest.updateMany(
        { _id: { $in: unlockIds } },
        {
          $set: {
            claimedByFinder: null,
            claimedByName: '',
            claimedByPhone: '',
            claimedAt: null,
            claimExpiresAt: null,
            finderFirstResponseAt: null,
            finderSixHourReminderSentAt: null,
            noResponseAlertSentAt: null,
            finderExtensionCount: 0,
            finderExpiryWarn12hSentAt: null,
            finderExpiryWarn3hSentAt: null,
            needsAdminTimeDecision: false,
            finderFourDayReviewAlertSentAt: null,
            assignedAgent: '',
            status: 'PAID_ACTIVE',
          },
        }
      );
    }

    return unlockIds.length;
  }

  /**
   * Verify phone belongs to an APPROVED Home Finder
   */
  async requireApprovedFinder(phone) {
    const l10 = last10Digits(phone);
    if (l10.length !== 10) {
      const err = new Error('সঠিক মোবাইল নম্বর প্রদান করুন');
      err.statusCode = 400;
      throw err;
    }

    const finder = await HouseFinderApplication.findOne({
      phoneNumber: new RegExp(`${l10}$`),
      status: 'approved',
    }).sort({ createdAt: -1 });

    if (!finder) {
      const err = new Error('শুধুমাত্র অনুমোদিত (Approved) Home Finder-রা এই অ্যাক্সেস পাবেন');
      err.statusCode = 403;
      throw err;
    }

    return finder;
  }

  /**
   * Approved Home Finder: List active Client 1,000 TK orders with 48h Exclusive Lock states
   */
  async getActiveOrdersForFinder(phone) {
    const finder = await this.requireApprovedFinder(phone);
    await this.releaseExpiredOrderLocks();

    const now = new Date();
    const activeOrders = await HouseHunterRequest.find({
      status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN', 'CLIENT_APPROVED'] },
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    const orderIds = activeOrders.map((o) => o._id);
    const activeSubs = await HouseFinderSubmission.find({
      orderRequest: { $in: orderIds },
      status: { $in: ['SUBMITTED', 'CLIENT_APPROVED', 'DEAL_CONFIRMED'] },
    })
      .select('orderRequest finderPhone finderName status createdAt')
      .sort({ createdAt: -1 })
      .lean();

    const rejectedSubs = await HouseFinderSubmission.find({
      orderRequest: { $in: orderIds },
      finderPhone: new RegExp(`${last10Digits(finder.phoneNumber)}$`),
      status: 'CLIENT_REJECTED',
    })
      .select('orderRequest clientRejectReason clientRejectedAt')
      .sort({ clientRejectedAt: -1 })
      .lean();

    const lastRejectReasonByOrder = {};
    for (const rs of rejectedSubs) {
      const k = String(rs.orderRequest);
      if (!lastRejectReasonByOrder[k]) {
        lastRejectReasonByOrder[k] = rs.clientRejectReason || 'ক্লায়েন্ট আগের বাসাটি পছন্দ করেননি';
      }
    }

    const mySubCountByOrder = {};
    const totalCountByOrder = {};
    const activeSubOwnerByOrder = {};
    const activeSubStatusByOrder = {};

    for (const s of activeSubs) {
      const key = String(s.orderRequest);
      totalCountByOrder[key] = (totalCountByOrder[key] || 0) + 1;
      if (isSamePhone(s.finderPhone, finder.phoneNumber)) {
        mySubCountByOrder[key] = (mySubCountByOrder[key] || 0) + 1;
      }
      if (!activeSubOwnerByOrder[key]) {
        activeSubOwnerByOrder[key] = {
          finderPhone: s.finderPhone,
          finderName: s.finderName || 'এজেন্ট',
        };
        activeSubStatusByOrder[key] = s.status;
      }
    }

    const sanitizedOrders = activeOrders.map((o) => {
      const key = String(o._id);
      const totalActiveSubs = totalCountByOrder[key] || 0;
      const myActiveSubs = mySubCountByOrder[key] || 0;
      const activeSubOwner = activeSubOwnerByOrder[key] || null;
      const activeSubStatus = activeSubStatusByOrder[key] || null;
      const isUnderClientReview = totalActiveSubs > 0;
      const isClientApproved = o.status === 'CLIENT_APPROVED' || activeSubStatus === 'CLIENT_APPROVED';
      const needsAdminTimeDecision = o.needsAdminTimeDecision === true;

      const hasValidLock =
        Boolean(o.claimedByFinder) &&
        (isUnderClientReview ||
          needsAdminTimeDecision ||
          !o.claimExpiresAt ||
          new Date(o.claimExpiresAt).getTime() > now.getTime());

      let assignmentState = 'AVAILABLE';
      let ownerPhone = hasValidLock ? o.claimedByPhone : '';
      let ownerName = hasValidLock ? (o.claimedByName || 'এজেন্ট') : '';

      if (!ownerPhone && activeSubOwner) {
        ownerPhone = activeSubOwner.finderPhone;
        ownerName = activeSubOwner.finderName;
      }

      if (ownerPhone) {
        assignmentState = isSamePhone(ownerPhone, finder.phoneNumber)
          ? 'ASSIGNED_TO_ME'
          : 'ASSIGNED_TO_OTHER';
      }

      const remainingMs =
        hasValidLock && !isUnderClientReview && o.claimExpiresAt
          ? Math.max(0, new Date(o.claimExpiresAt).getTime() - now.getTime())
          : 0;
      const remainingHours = Math.ceil(remainingMs / (60 * 60 * 1000));
      const extensionCount = Number(o.finderExtensionCount || 0);
      const canSelfExtend =
        assignmentState === 'ASSIGNED_TO_ME' &&
        !isUnderClientReview &&
        !needsAdminTimeDecision &&
        extensionCount < 2;
      const wasRejectedByClient = Array.isArray(o.rejectedFinderPhones)
        ? o.rejectedFinderPhones.some((p) => isSamePhone(p, finder.phoneNumber))
        : false;

      return {
        _id: o._id,
        orderCode: String(o._id).slice(-6).toUpperCase(),
        clientFirstName: (o.name || 'ক্লায়েন্ট').split(' ')[0],
        targetArea: o.targetArea || (o.targetAreas && o.targetAreas.join(', ')) || 'ঢাকা',
        customLocationNote: o.customLocationNote || '',
        budgetMin: o.budgetMin || 0,
        budgetMax: o.budgetMax || 0,
        tenantType: o.tenantType || 'Family',
        bedrooms: o.bedrooms || 2,
        bathrooms: o.bathrooms || 2,
        occupantsCount: o.occupantsCount || 1,
        desiredMoveDate: o.desiredMoveDate || 'চলতি মাস',
        moveInDate: o.desiredMoveDate || 'চলতি মাস',
        specialRequirements: o.specialRequirements || '',
        status: o.status,
        rewardAmount: 500,
        totalSubmissions: totalActiveSubs,
        totalSubmissionsCount: totalActiveSubs,
        mySubmissionsCount: myActiveSubs,
        mySubmissionCount: myActiveSubs,
        isUnderClientReview,
        isClientApproved,
        hasSubmittedVideo: myActiveSubs > 0,
        assignmentState,
        assignedFinderFirstName: ownerName ? ownerName.split(' ')[0] : null,
        claimedAt: hasValidLock ? o.claimedAt : null,
        claimExpiresAt: hasValidLock && !isUnderClientReview ? o.claimExpiresAt : null,
        remainingHours,
        finderExtensionCount: extensionCount,
        maxSelfExtensions: 2,
        canSelfExtend,
        needsAdminTimeDecision,
        rejectedHousesCount: Number(o.rejectedHousesCount || 0),
        lastRejectReason: lastRejectReasonByOrder[key] || '',
        wasRejectedByClient,
        createdAt: o.createdAt,
      };
    });

    // Hide orders locked by other Finders so once claimed, nobody else sees them
    const visibleOrders = sanitizedOrders.filter(
      (o) => o.assignmentState !== 'ASSIGNED_TO_OTHER'
    );

    const orderRank = { ASSIGNED_TO_ME: 0, AVAILABLE: 1 };
    visibleOrders.sort((a, b) => {
      const ra = orderRank[a.assignmentState] ?? 1;
      const rb = orderRank[b.assignmentState] ?? 1;
      if (ra !== rb) return ra - rb;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    const myActiveClaimsCount = visibleOrders.filter(
      (o) => o.assignmentState === 'ASSIGNED_TO_ME'
    ).length;

    return {
      needsNidResubmission: Boolean(finder.needsNidResubmission),
      finder: {
        _id: finder._id,
        fullName: finder.fullName,
        phoneNumber: finder.phoneNumber,
        currentArea: finder.currentArea,
        preferredWorkingAreas: finder.preferredWorkingAreas,
        myActiveClaimsCount,
        maxActiveClaims: MAX_ACTIVE_CLAIMS_PER_FINDER,
        needsNidResubmission: Boolean(finder.needsNidResubmission),
      },
      orders: visibleOrders,
    };
  }

  /**
   * Exclusive 48-Hour Lock: Finder claims an available order (atomic race-free lock!)
   */
  async claimOrderForFinder(orderId, finderPhone) {
    const finder = await this.requireApprovedFinder(finderPhone);
    if (finder.needsNidResubmission) {
      const err = new Error(
        'কাজ গ্রহণ করার আগে অনুগ্রহ করে ওয়েবসাইটে ফর্ম পূরণের সময় জমা দেওয়া একই NID কার্ডটি পুনরায় সাবমিট করুন।'
      );
      err.statusCode = 403;
      err.code = 'NID_RESUBMISSION_REQUIRED';
      throw err;
    }
    await this.releaseExpiredOrderLocks();

    const now = new Date();
    const existing = await HouseHunterRequest.findById(orderId).lean();
    if (!existing) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (!['PAID_ACTIVE', 'HOUSES_SHOWN'].includes(existing.status)) {
      const err = new Error('এই অর্ডারটি বর্তমানে গ্রহণ করার জন্য উন্মুক্ত নয়');
      err.statusCode = 400;
      throw err;
    }

    if (
      Array.isArray(existing.rejectedFinderPhones) &&
      existing.rejectedFinderPhones.some((p) => isSamePhone(p, finder.phoneNumber))
    ) {
      const err = new Error('ক্লায়েন্ট এই অর্ডারে অন্য ফাইন্ডার চেয়েছেন, তাই এটি পুনরায় গ্রহণ করা যাবে না');
      err.statusCode = 403;
      throw err;
    }

    // Prevent claiming an order that ALREADY has an active SUBMITTED house under client review!
    const existingActiveSub = await HouseFinderSubmission.findOne({
      orderRequest: existing._id,
      status: 'SUBMITTED',
    }).lean();
    if (existingActiveSub) {
      if (isSamePhone(existingActiveSub.finderPhone, finder.phoneNumber)) {
        // Sync lock ownership to this Finder & return idempotently
        await HouseHunterRequest.updateOne(
          { _id: existing._id },
          {
            $set: {
              claimedByFinder: finder._id,
              claimedByName: finder.fullName,
              claimedByPhone: finder.phoneNumber,
              assignedAgent: finder.fullName,
              claimExpiresAt: null,
            },
          }
        );
        return {
          orderId: existing._id,
          claimedByName: finder.fullName,
          claimExpiresAt: null,
          lockHours: CLAIM_LOCK_HOURS,
        };
      }
      const err = new Error('এই অর্ডারে ইতিমধ্যে একজন Home Finder বাসা জমা দিয়েছেন এবং ক্লায়েন্ট রিভিউ করছেন।');
      err.statusCode = 409;
      throw err;
    }

    // Already claimed by this exact finder -> return success idempotently
    if (
      existing.claimedByFinder &&
      isSamePhone(existing.claimedByPhone, finder.phoneNumber) &&
      (!existing.claimExpiresAt || new Date(existing.claimExpiresAt).getTime() > now.getTime())
    ) {
      return {
        orderId: existing._id,
        claimedByName: existing.claimedByName,
        claimExpiresAt: existing.claimExpiresAt,
        lockHours: CLAIM_LOCK_HOURS,
      };
    }

    // Prevent one finder from hoarding all orders simultaneously
    const myActiveClaims = await HouseHunterRequest.countDocuments({
      status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] },
      claimedByFinder: finder._id,
      claimExpiresAt: { $gt: now },
    });
    if (myActiveClaims >= MAX_ACTIVE_CLAIMS_PER_FINDER) {
      const err = new Error(
        `আপনি একসাথে সর্বোচ্চ ${MAX_ACTIVE_CLAIMS_PER_FINDER}টি অর্ডার লক করে কাজ করতে পারবেন। আগের অর্ডার সম্পন্ন বা ছেড়ে দিয়ে নতুন অর্ডার নিন।`
      );
      err.statusCode = 400;
      throw err;
    }

    const expiresAt = new Date(now.getTime() + CLAIM_LOCK_HOURS * 60 * 60 * 1000);

    // Atomic MongoDB lock so two finders clicking at the exact same millisecond cannot both win
    const locked = await HouseHunterRequest.findOneAndUpdate(
      {
        _id: orderId,
        status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] },
        $or: [
          { claimedByFinder: null },
          { claimedByFinder: { $exists: false } },
          { claimExpiresAt: { $lte: now } },
        ],
      },
      {
        $set: {
          claimedByFinder: finder._id,
          claimedByName: finder.fullName,
          claimedByPhone: finder.phoneNumber,
          assignedAgent: finder.fullName,
          claimedAt: now,
          claimExpiresAt: expiresAt,
          finderFirstResponseAt: null,
          noResponseAlertSentAt: null,
        },
      },
      { new: true }
    ).lean();

    if (!locked) {
      const err = new Error('দুঃখিত! এই অর্ডারটি ইতিমধ্যে অন্য একজন Home Finder গ্রহণ করেছেন।');
      err.statusCode = 409;
      throw err;
    }

    // Ensure initial system welcome message exists in direct order chat for this Finder
    const finderFirst = (locked.claimedByName || 'Home Finder').split(' ')[0];
    const existingWelcome = await OrderChatMessage.findOne({
      orderRequest: locked._id,
      submission: null,
      finderPhone: new RegExp(`${last10Digits(finder.phoneNumber)}$`),
    }).lean();
    if (!existingWelcome) {
      await OrderChatMessage.create({
        submission: null,
        orderRequest: locked._id,
        finderPhone: finder.phoneNumber,
        senderRole: 'ADMIN',
        senderName: 'BasaBondhu সিস্টেম',
        text: `এজেন্ট ${finderFirst} অর্ডারটি গ্রহণ করেছেন! বাসার পছন্দ, ফ্লোর, রাস্তা বা বিশেষ কোনো চাহিদা নিয়ে আপনারা এখানে সরাসরি চ্যাট করতে পারবেন। (নিরাপত্তার স্বার্থে মোবাইল নম্বর, WhatsApp বা সুনির্দিষ্ট বাসা/হোল্ডিং নম্বর শেয়ার করা নিষিদ্ধ)`,
        isBlocked: false,
      });
    }

    // Notify client via Push Notification (non-blocking)
    notifyUserByPhone(locked.phone, {
      title: '🏠 আপনার বাসা খোঁজার এজেন্ট যুক্ত হয়েছেন!',
      body: `এজেন্ট ${finderFirst} আপনার ${locked.targetArea || 'নির্ধারিত এলাকার'} বাসা খুঁজতে কাজ শুরু করেছেন। এখনই অ্যাপে ঢুকে এজেন্টের সাথে চ্যাট করতে পারবেন!`,
      data: { type: 'HOUSE_HUNTER_CLAIMED', orderId: String(locked._id) },
    });

    return {
      orderId: locked._id,
      claimedByName: locked.claimedByName,
      claimExpiresAt: locked.claimExpiresAt,
      lockHours: CLAIM_LOCK_HOURS,
    };
  }

  /**
   * Voluntary Release: Assigned Finder releases the order early so another Finder can take it
   */
  async releaseOrderByFinder(orderId, finderPhone) {
    const finder = await this.requireApprovedFinder(finderPhone);
    const order = await HouseHunterRequest.findById(orderId);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (order.status === 'COMPLETED') {
      const err = new Error('সম্পন্ন হওয়া অর্ডার ছাড়া যাবে না');
      err.statusCode = 400;
      throw err;
    }

    if (!order.claimedByFinder || !isSamePhone(order.claimedByPhone, finder.phoneNumber)) {
      const err = new Error('এই অর্ডারটি আপনার নামে লক করা নেই');
      err.statusCode = 403;
      throw err;
    }

    // Prevent accidental release after the Finder has already submitted a house video!
    const existingActiveSub = await HouseFinderSubmission.findOne({
      orderRequest: order._id,
      finderPhone: new RegExp(`${last10Digits(finder.phoneNumber)}$`),
      status: 'SUBMITTED',
    }).lean();
    if (existingActiveSub) {
      const err = new Error(
        'আপনি ইতিমধ্যে এই অর্ডারে বাসার ভিডিও জমা দিয়েছেন — এখন এটি ক্লায়েন্টের রিভিউতে আছে, অর্ডার ছাড়ার প্রয়োজন নেই।'
      );
      err.statusCode = 400;
      throw err;
    }

    order.claimedByFinder = null;
    order.claimedByName = '';
    order.claimedByPhone = '';
    order.claimedAt = null;
    order.claimExpiresAt = null;
    order.finderFirstResponseAt = null;
    order.finderSixHourReminderSentAt = null;
    order.noResponseAlertSentAt = null;
    order.finderExtensionCount = 0;
    order.finderExpiryWarn12hSentAt = null;
    order.finderExpiryWarn3hSentAt = null;
    order.needsAdminTimeDecision = false;
    order.finderFourDayReviewAlertSentAt = null;
    order.assignedAgent = '';
    order.status = 'PAID_ACTIVE';
    await order.save();

    return { orderId: order._id, released: true };
  }

  /**
   * Finder Self-Extension: +24 hours, up to 2 times (48h + 24h + 24h = 4 days total).
   * Requires BOTH:
   *   1) reasonForAdmin (why Finder needs more time — visible in Admin Dashboard)
   *   2) clientMessage (work progress update — checked by Anti-Bypass Guard & posted into Client Chat!)
   */
  async extendOrderLockByFinder(orderId, { finderPhone, reasonForAdmin, clientMessage }) {
    const finder = await this.requireApprovedFinder(finderPhone);
    const cleanReason = String(reasonForAdmin || '').trim();
    const cleanClientMsg = String(clientMessage || '').trim();

    if (cleanReason.length < 5) {
      const err = new Error('সময় বাড়ানোর কারণটি স্পষ্টভাবে লিখুন (কমপক্ষে ৫ অক্ষর)');
      err.statusCode = 400;
      throw err;
    }
    if (cleanClientMsg.length < 5) {
      const err = new Error('ক্লায়েন্টের জন্য কাজের আপডেট মেসেজটি স্পষ্টভাবে লিখুন');
      err.statusCode = 400;
      throw err;
    }

    // Anti-bypass check on clientMessage before posting to client chat!
    const compliance = checkMessageCompliance(cleanClientMsg);
    if (!compliance.allowed) {
      const err = new Error(`ক্লায়েন্ট মেসেজে নিয়ম ভঙ্গ: ${compliance.reason}`);
      err.statusCode = 422;
      err.violationType = compliance.violationType;
      err.ruleTitle = compliance.ruleTitle;
      throw err;
    }

    const order = await HouseHunterRequest.findById(orderId);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (order.status !== 'PAID_ACTIVE') {
      const err = new Error('এই অর্ডারে বর্তমানে সময় বাড়ানোর প্রয়োজন নেই');
      err.statusCode = 400;
      throw err;
    }

    if (!order.claimedByFinder || !isSamePhone(order.claimedByPhone, finder.phoneNumber)) {
      const err = new Error('এই অর্ডারটি আপনার নামে লক করা নেই');
      err.statusCode = 403;
      throw err;
    }

    const activeSub = await HouseFinderSubmission.findOne({
      orderRequest: order._id,
      status: { $in: ['SUBMITTED', 'CLIENT_APPROVED', 'DEAL_CONFIRMED'] },
    }).lean();
    if (activeSub) {
      const err = new Error('আপনি ইতিমধ্যে বাসা জমা দিয়েছেন — এখন সময় বাড়ানোর প্রয়োজন নেই');
      err.statusCode = 400;
      throw err;
    }

    const currentExtCount = Number(order.finderExtensionCount || 0);
    if (currentExtCount >= 2) {
      order.needsAdminTimeDecision = true;
      await order.save();
      const err = new Error(
        'আপনি ইতিমধ্যে সর্বোচ্চ ২ বার (+৪৮ ঘণ্টা, মোট ৪ দিন) সময় বাড়িয়ে নিয়েছেন। বাড়তি সময়ের জন্য এডমিন টিম আপনার সাথে যোগাযোগ করে সিদ্ধান্ত নেবে।'
      );
      err.statusCode = 400;
      throw err;
    }

    const now = new Date();
    const baseTime =
      order.claimExpiresAt && new Date(order.claimExpiresAt).getTime() > now.getTime()
        ? new Date(order.claimExpiresAt).getTime()
        : now.getTime();
    const newExpiry = new Date(baseTime + 24 * 60 * 60 * 1000);

    order.claimExpiresAt = newExpiry;
    order.finderExtensionCount = currentExtCount + 1;
    order.finderExpiryWarn12hSentAt = null;
    order.finderExpiryWarn3hSentAt = null;
    order.needsAdminTimeDecision = false;
    if (!order.finderFirstResponseAt) {
      order.finderFirstResponseAt = now;
    }
    order.finderExtensionHistory = [
      ...(order.finderExtensionHistory || []),
      {
        requestedAt: now,
        hoursAdded: 24,
        reasonForAdmin: cleanReason,
        clientMessage: cleanClientMsg,
        grantedBy: 'FINDER_SELF',
      },
    ];
    await order.save();

    // Post the Finder's progress update cleanly into the unified chat so Client stays updated!
    const finderFirst = (finder.fullName || 'Home Finder').split(' ')[0];
    await OrderChatMessage.create({
      submission: null,
      orderRequest: order._id,
      finderPhone: finder.phoneNumber,
      senderRole: 'FINDER',
      senderName: `${finderFirst} (Finder)`,
      senderPhone: finder.phoneNumber,
      text: `📋 কাজের আপডেট: ${cleanClientMsg}`,
      isBlocked: false,
    });

    notifyUserByPhone(order.phone, {
      title: '📋 আপনার বাসা খোঁজার কাজের নতুন আপডেট এসেছে',
      body: cleanClientMsg.slice(0, 120),
      data: { type: 'HOUSE_HUNTER_ORDER_CHAT', orderId: String(order._id) },
    });

    return {
      orderId: order._id,
      finderExtensionCount: order.finderExtensionCount,
      remainingSelfExtensions: Math.max(0, 2 - order.finderExtensionCount),
      claimExpiresAt: order.claimExpiresAt,
    };
  }

  /**
   * Approved Home Finder: Submit ONE matching house + video at a time for an active order.
   * Enforces Exclusive Lock AND 1-House-At-A-Time rule!
   */
  async submitHouseForOrder({
    orderId,
    finderPhone,
    publicArea,
    publicRoadInfo,
    rentPrice,
    serviceCharge,
    floorLevel,
    bedrooms,
    bathrooms,
    highlights,
    videoUrl,
    photoUrls = [],
    privateExactAddress,
    landlordName,
    landlordPhone,
  }) {
    const finder = await this.requireApprovedFinder(finderPhone);
    await this.releaseExpiredOrderLocks();

    const order = await HouseHunterRequest.findById(orderId);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (!['PAID_ACTIVE', 'HOUSES_SHOWN'].includes(order.status)) {
      const err = new Error('এই অর্ডারটি বর্তমানে নতুন বাসা গ্রহণের জন্য উন্মুক্ত নয়');
      err.statusCode = 400;
      throw err;
    }

    // Enforce Exclusive Lock
    const now = new Date();
    const lockActive =
      Boolean(order.claimedByFinder) &&
      (order.needsAdminTimeDecision === true ||
        !order.claimExpiresAt ||
        new Date(order.claimExpiresAt).getTime() > now.getTime());

    if (!lockActive) {
      const err = new Error('ভিডিও জমা দেওয়ার আগে অনুগ্রহ করে “অর্ডার গ্রহণ করুন” বাটনে ক্লিক করে অর্ডারটি লক করুন');
      err.statusCode = 400;
      throw err;
    }

    if (!isSamePhone(order.claimedByPhone, finder.phoneNumber)) {
      const err = new Error('এই অর্ডারটি বর্তমানে অন্য একজন Home Finder-এর নামে অ্যাসাইন করা আছে');
      err.statusCode = 403;
      throw err;
    }

    // ENFORCE 1 HOUSE AT A TIME: Finder cannot send a 2nd house until Client rejects the current one!
    const existingPendingHouse = await HouseFinderSubmission.findOne({
      orderRequest: order._id,
      status: { $in: ['SUBMITTED', 'CLIENT_APPROVED', 'DEAL_CONFIRMED'] },
    }).lean();
    if (existingPendingHouse) {
      const err = new Error(
        'এই অর্ডারে ইতিমধ্যে ১টি বাসা ক্লায়েন্টের রিভিউতে আছে। একই সময়ে ২টি বাসা দেওয়া যাবে না — ক্লায়েন্ট এটি রিজেক্ট করলে তবেই নতুন বাসা জমা দিতে পারবেন।'
      );
      err.statusCode = 400;
      throw err;
    }

    // Anti-Bypass Check on all PUBLIC fields visible to the client
    for (const [label, val] of [
      ['এলাকার নাম', publicArea],
      ['রাস্তা/লোকেশন', publicRoadInfo],
      ['বাসার বিবরণ', highlights],
    ]) {
      if (val && String(val).trim()) {
        const check = checkMessageCompliance(val);
        if (!check.allowed) {
          const err = new Error(`${label} অংশে নিয়ম ভঙ্গ: ${check.reason}`);
          err.statusCode = 422;
          err.violationType = check.violationType;
          err.ruleTitle = check.ruleTitle;
          throw err;
        }
      }
    }

    if (!videoUrl) {
      const err = new Error('বাসার পরিষ্কার বাস্তব ভিডিও আপলোড করা আবশ্যক');
      err.statusCode = 400;
      throw err;
    }

    const submission = await HouseFinderSubmission.create({
      orderRequest: order._id,
      finderApplication: finder._id,
      finderName: finder.fullName,
      finderPhone: finder.phoneNumber,
      publicArea: String(publicArea || order.targetArea || 'ঢাকা').trim(),
      publicRoadInfo: String(publicRoadInfo || '').trim(),
      rentPrice: Number(rentPrice) || 0,
      serviceCharge: Number(serviceCharge) || 0,
      floorLevel: String(floorLevel || '').trim(),
      bedrooms: Number(bedrooms) || order.bedrooms || 2,
      bathrooms: Number(bathrooms) || order.bathrooms || 2,
      highlights: String(highlights || '').trim(),
      videoUrl,
      photoUrls,
      privateExactAddress: String(privateExactAddress || '').trim(),
      landlordName: String(landlordName || '').trim(),
      landlordPhone: String(landlordPhone || '').trim(),
      status: 'SUBMITTED',
      finderRewardAmount: 500,
      payoutStatus: 'LOCKED',
    });

    // Automated workflow transition: PAID_ACTIVE -> HOUSES_SHOWN
    // Clear claimExpiresAt so once a video is submitted, the lock NEVER auto-expires during client review!
    order.status = 'HOUSES_SHOWN';
    order.claimedByFinder = finder._id;
    order.claimedByName = finder.fullName;
    order.claimedByPhone = finder.phoneNumber;
    order.assignedAgent = finder.fullName;
    order.claimExpiresAt = null;
    order.needsAdminTimeDecision = false;
    order.shownHousesCount = Number(order.shownHousesCount || 0) + 1;
    if (!order.finderFirstResponseAt) {
      order.finderFirstResponseAt = now;
    }
    await order.save();

    // Auto-create a helpful system notice in the UNIFIED guarded chat thread (with finderPhone!)
    await OrderChatMessage.create({
      submission: submission._id,
      orderRequest: order._id,
      finderPhone: finder.phoneNumber,
      senderRole: 'ADMIN',
      senderName: 'BasaBondhu সিস্টেম',
      text: `🏠 নতুন বাসার ভিডিও জমা হয়েছে (${submission.publicArea} • ভাড়া ৳${submission.rentPrice})! আপনারা এখানেই বাসার বিস্তারিত নিয়ে কথা বলতে পারবেন। নিরাপত্তার স্বার্থে মোবাইল নম্বর, WhatsApp বা সুনির্দিষ্ট বাসা নম্বর শেয়ার করা সম্পূর্ণ নিষিদ্ধ।`,
      isBlocked: false,
    });

    // Notify client via Push Notification that a new matching house is found!
    notifyUserByPhone(order.phone, {
      title: '🏠 আপনার জন্য একটি নতুন বাসা পাওয়া গেছে!',
      body: `${submission.publicArea} (${submission.publicRoadInfo}) — ভাড়া ৳${submission.rentPrice}। অ্যাপে ঢুকে এখনই বাসার বিস্তারিত দেখুন ও চ্যাট করুন।`,
      data: {
        type: 'HOUSE_HUNTER_NEW_VIDEO',
        orderId: String(order._id),
        submissionId: String(submission._id),
      },
    });

    return submission;
  }

  /**
   * Approved Home Finder: View own submissions + 500 TK earnings summary
   */
  async getFinderSubmissionsAndEarnings(phone) {
    const finder = await this.requireApprovedFinder(phone);

    const submissions = await HouseFinderSubmission.find({
      finderPhone: finder.phoneNumber,
    })
      .populate('orderRequest', 'targetArea budgetMax tenantType status createdAt')
      .sort({ createdAt: -1 })
      .lean();

    let completedDeals = 0;
    let totalEarned = 0;
    let pendingPayout = 0;
    let paidAmount = 0;

    for (const s of submissions) {
      const isEffectivelyConfirmed =
        s.status === 'DEAL_CONFIRMED' ||
        ((s.status === 'CLIENT_APPROVED' || s.orderRequest?.status === 'COMPLETED') &&
          ['PENDING_PAYOUT', 'PAID'].includes(s.payoutStatus));

      if (isEffectivelyConfirmed) {
        completedDeals += 1;
        const amt = Number(s.finderRewardAmount) || 500;
        totalEarned += amt;
        if (s.payoutStatus === 'PAID') {
          paidAmount += amt;
        } else if (s.payoutStatus === 'PENDING_PAYOUT') {
          pendingPayout += amt;
        }
      }
    }

    return {
      earnings: {
        totalSubmitted: submissions.length,
        completedDeals,
        totalEarned,
        totalEarnedAmount: totalEarned,
        pendingPayout,
        pendingPayoutAmount: pendingPayout,
        paidAmount,
        perOrderReward: 500,
        paymentMethod: finder.paymentMethod,
        paymentNumber: finder.paymentNumber,
      },
      submissions: submissions.map((s) => ({
        _id: s._id,
        orderId: s.orderRequest?._id || s.orderRequest,
        orderArea: s.orderRequest?.targetArea || s.publicArea,
        orderBudgetMax: s.orderRequest?.budgetMax || 0,
        orderStatus: s.orderRequest?.status || '',
        publicArea: s.publicArea,
        publicRoadInfo: s.publicRoadInfo,
        rentPrice: s.rentPrice,
        serviceCharge: s.serviceCharge,
        floorLevel: s.floorLevel,
        bedrooms: s.bedrooms,
        bathrooms: s.bathrooms,
        highlights: s.highlights,
        videoUrl: s.videoUrl,
        photoUrls: s.photoUrls || [],
        status: s.status,
        clientRejectReason: s.clientRejectReason || '',
        clientApprovedAt: s.clientApprovedAt || null,
        adminVerifiedAt: s.adminVerifiedAt || null,
        adminVerificationNote: s.adminVerificationNote || '',
        finderRewardAmount: s.finderRewardAmount || 500,
        payoutStatus: s.payoutStatus,
        payoutTrxId: s.payoutTrxId || '',
        adminNotes: s.adminNotes || '',
        createdAt: s.createdAt,
        dealConfirmedAt: s.dealConfirmedAt,
      })),
    };
  }

  /**
   * Client: View active house(s) for their 1,000 TK order (1 house at a time; CLIENT_REJECTED houses are PERMANENTLY hidden!)
   * Vault (exact house no & landlord phone) unlocks on CLIENT_APPROVED or DEAL_CONFIRMED.
   * Finder's internal 48h/96h timer is NEVER exposed to Client!
   */
  async getClientOffersForOrder(orderId, clientPhone) {
    await this.releaseExpiredOrderLocks();
    const order = await HouseHunterRequest.findById(orderId).lean();
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (clientPhone && !isSamePhone(order.phone, clientPhone)) {
      const err = new Error('এই অর্ডারটি দেখার অনুমতি আপনার নেই');
      err.statusCode = 403;
      throw err;
    }

    const submissions = await HouseFinderSubmission.find({
      orderRequest: order._id,
      status: { $in: ['SUBMITTED', 'CLIENT_APPROVED', 'DEAL_CONFIRMED'] },
    })
      .sort({ createdAt: -1 })
      .lean();

    const offers = submissions.map((s) => {
      const unlocked = s.status === 'CLIENT_APPROVED' || s.status === 'DEAL_CONFIRMED';
      return {
        _id: s._id,
        orderId: order._id,
        finderFirstName: (s.finderName || 'আমাদের টিম').split(' ')[0],
        publicArea: s.publicArea,
        publicRoadInfo: s.publicRoadInfo,
        rentPrice: s.rentPrice,
        serviceCharge: s.serviceCharge,
        floorLevel: s.floorLevel,
        bedrooms: s.bedrooms,
        bathrooms: s.bathrooms,
        highlights: s.highlights,
        videoUrl: s.videoUrl,
        photoUrls: s.photoUrls || [],
        status: s.status,
        isUnlocked: unlocked,
        isAdminVerified: s.status === 'DEAL_CONFIRMED',
        // Vault fields ONLY unlocked after Client Approval / Deal Confirmation!
        privateExactAddress: unlocked ? s.privateExactAddress : null,
        landlordName: unlocked ? s.landlordName : null,
        landlordPhone: unlocked ? s.landlordPhone : null,
        createdAt: s.createdAt,
        supportReviewStatus: s.supportReviewStatus || 'NONE',
        supportReviewReason: s.supportReviewReason || '',
        supportReviewRequestedAt: s.supportReviewRequestedAt || null,
        clientApprovedAt: s.clientApprovedAt || null,
        dealConfirmedAt: s.dealConfirmedAt || null,
      };
    });

    const now = new Date();
    const hasAssignedFinder =
      Boolean(order.claimedByFinder) &&
      (order.needsAdminTimeDecision === true ||
        !order.claimExpiresAt ||
        new Date(order.claimExpiresAt).getTime() > now.getTime());

    return {
      order: {
        _id: order._id,
        targetArea: order.targetArea,
        budgetMax: order.budgetMax,
        status: order.status,
        hasAssignedFinder,
        assignedFinderFirstName: hasAssignedFinder
          ? (order.claimedByName || order.assignedAgent || 'আমাদের টিম').split(' ')[0]
          : null,
        shownHousesCount: Number(order.shownHousesCount || 0),
        rejectedHousesCount: Number(order.rejectedHousesCount || 0),
      },
      offers,
    };
  }

  /**
   * Client: Request Support Review instead of self-rejecting a shown house.
   * House stays SUBMITTED while Support Team contacts the client within 24 hours.
   */
  async requestHouseReviewByClient(submissionId, { phone, reason = '' } = {}) {
    const submission = await HouseFinderSubmission.findById(submissionId);
    if (!submission) {
      const err = new Error('বাসার তথ্যটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const order = await HouseHunterRequest.findById(submission.orderRequest);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (phone && !isSamePhone(order.phone, phone)) {
      const err = new Error('এই অনুরোধ পাঠানোর অনুমতি আপনার নেই');
      err.statusCode = 403;
      throw err;
    }

    if (submission.status !== 'SUBMITTED') {
      const err = new Error('এই বাসাটির জন্য রিভিউ অনুরোধ পাঠানো যাবে না');
      err.statusCode = 400;
      throw err;
    }

    const cleanReason = String(reason || '').trim() || 'সাপোর্ট টিমের সাথে কথা বলতে চান';
    submission.supportReviewStatus = 'PENDING';
    submission.supportReviewReason = cleanReason;
    submission.supportReviewRequestedAt = new Date();
    await submission.save();

    await notifyAdmins({
      title: '📞 ক্লায়েন্ট সাপোর্ট রিভিউ অনুরোধ পাঠিয়েছেন!',
      body: `ক্লায়েন্ট ${order.name || 'ক্লায়েন্ট'} (${order.phone}) — ${submission.publicArea} (৳${submission.rentPrice}) নিয়ে কথা বলতে চান: "${cleanReason}"। ২৪ ঘণ্টার মধ্যে কল করুন।`,
      data: {
        type: 'ADMIN_SUPPORT_REVIEW_REQUEST',
        submissionId: String(submission._id),
        orderId: String(order._id),
        clientPhone: order.phone,
      },
    });

    return {
      submissionId: submission._id,
      supportReviewStatus: submission.supportReviewStatus,
      supportReviewRequestedAt: submission.supportReviewRequestedAt,
    };
  }

  /**
   * Admin: Resolve client support review request after speaking with the client
   */
  async adminResolveSupportReview(submissionId, action = 'DISMISS') {
    const submission = await HouseFinderSubmission.findById(submissionId);
    if (!submission) {
      const err = new Error('সাবমিশনটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (action === 'APPROVE_CHANGE') {
      const res = await this.rejectHouseByClient(submissionId, {
        reason: submission.supportReviewReason || 'সাপোর্ট টিমের সাথে কথা বলে পরিবর্তন অনুমোদিত',
      });
      await HouseFinderSubmission.updateOne(
        { _id: submissionId },
        { $set: { supportReviewStatus: 'APPROVED_CHANGE' } }
      );
      return { ...res, supportReviewStatus: 'APPROVED_CHANGE' };
    }

    submission.supportReviewStatus = 'DISMISSED';
    await submission.save();
    return { submissionId: submission._id, supportReviewStatus: 'DISMISSED' };
  }

  /**
   * Client: Reject the currently shown house (PERMANENTLY hidden from Client!).
   * The SAME locked Finder stays assigned and immediately gets notified to find another matching house!
   */
  async rejectHouseByClient(submissionId, { phone, reason = '' } = {}) {
    const submission = await HouseFinderSubmission.findById(submissionId);
    if (!submission) {
      const err = new Error('বাসার তথ্যটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const order = await HouseHunterRequest.findById(submission.orderRequest);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (phone && !isSamePhone(order.phone, phone)) {
      const err = new Error('এই বাসাটি বাতিল করার অনুমতি আপনার নেই');
      err.statusCode = 403;
      throw err;
    }

    if (submission.status !== 'SUBMITTED') {
      const err = new Error('এই বাসাটি বর্তমানে রিজেক্ট করার অবস্থায় নেই');
      err.statusCode = 400;
      throw err;
    }

    const cleanReason = String(reason || '').trim() || 'ক্লায়েন্টের পছন্দ হয়নি';
    const now = new Date();

    submission.status = 'CLIENT_REJECTED';
    submission.payoutStatus = 'CANCELLED';
    submission.clientRejectReason = cleanReason;
    submission.clientRejectedAt = now;
    await submission.save();

    // Keep the SAME Finder locked on this order so they search for the next house!
    order.status = 'PAID_ACTIVE';
    order.rejectedHousesCount = Number(order.rejectedHousesCount || 0) + 1;
    const minNextSearchExpiry = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    if (!order.claimExpiresAt || new Date(order.claimExpiresAt).getTime() < minNextSearchExpiry.getTime()) {
      order.claimExpiresAt = minNextSearchExpiry;
    }
    order.finderExpiryWarn12hSentAt = null;
    order.finderExpiryWarn3hSentAt = null;
    await order.save();

    await OrderChatMessage.create({
      submission: submission._id,
      orderRequest: order._id,
      finderPhone: submission.finderPhone,
      senderRole: 'ADMIN',
      senderName: 'BasaBondhu সিস্টেম',
      text: `❌ ক্লায়েন্ট দেখানো বাসাটি (${submission.publicArea}) পছন্দ করেননি (কারণ: ${cleanReason})। আমাদের টিম এখন আপনার চাহিদামতো নতুন আরেকটি বাসা খুঁজে দেবে।`,
      isBlocked: false,
    });

    notifyUserByPhone(submission.finderPhone, {
      title: '🔄 ক্লায়েন্ট বাসাটি পছন্দ করেননি — নতুন বাসা খুঁজুন',
      body: `${submission.publicArea} (${cleanReason})। অনুগ্রহ করে ক্লায়েন্টের চাহিদা অনুযায়ী নতুন একটি বাসার ভিডিও জমা দিন।`,
      data: { type: 'HOUSE_FINDER_HOUSE_REJECTED', orderId: String(order._id) },
    });

    return {
      submissionId: submission._id,
      status: submission.status,
      orderStatus: order.status,
    };
  }

  /**
   * Client: Approve a shown house (Stage 1 of 2):
   *  - Immediately unlocks Private Vault (exact address & landlord phone) for Client
   *  - Marks status = CLIENT_APPROVED (NOT COMPLETED yet — Admin will call Client to verify real info!)
   *  - Finder's 500 TK stays LOCKED until Admin completes call verification!
   */
  async confirmDealByClient(submissionId, clientPhone) {
    const submission = await HouseFinderSubmission.findById(submissionId);
    if (!submission) {
      const err = new Error('সাবমিশনটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const order = await HouseHunterRequest.findById(submission.orderRequest);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (clientPhone && !isSamePhone(order.phone, clientPhone)) {
      const err = new Error('এই ডিল অ্যাপ্রুভ করার অনুমতি আপনার নেই');
      err.statusCode = 403;
      throw err;
    }

    if (['ADMIN_HIDDEN', 'REJECTED', 'CLIENT_REJECTED'].includes(submission.status)) {
      const err = new Error('এই বাসাটি বর্তমানে অ্যাপ্রুভ করার জন্য উপলব্ধ নয়');
      err.statusCode = 400;
      throw err;
    }

    if (
      ['CLIENT_APPROVED', 'COMPLETED'].includes(order.status) &&
      !['CLIENT_APPROVED', 'DEAL_CONFIRMED'].includes(submission.status)
    ) {
      const err = new Error('এই অর্ডারের জন্য ইতিমধ্যে অন্য একটি বাসা অ্যাপ্রুভ করা হয়েছে');
      err.statusCode = 400;
      throw err;
    }

    if (submission.status === 'SUBMITTED') {
      const now = new Date();
      submission.status = 'CLIENT_APPROVED';
      submission.clientApprovedAt = now;
      submission.payoutStatus = 'LOCKED'; // Unlocked to PENDING_PAYOUT only after Admin verifies real!
      submission.finderRewardAmount = 500;
      await submission.save();

      order.status = 'CLIENT_APPROVED';
      order.assignedAgent = submission.finderName;
      order.claimExpiresAt = null;
      order.needsAdminTimeDecision = false;
      await order.save();

      await OrderChatMessage.create({
        submission: submission._id,
        orderRequest: order._id,
        finderPhone: submission.finderPhone,
        senderRole: 'ADMIN',
        senderName: 'BasaBondhu সিস্টেম',
        text: '✅ ক্লায়েন্ট বাসাটি পছন্দ করে অ্যাপ্রুভ করেছেন! বাসার পূর্ণ ঠিকানা ও বাড়ির মালিকের নম্বর আনলক করা হয়েছে। আমাদের এডমিন টিম শীঘ্রই কল দিয়ে তথ্য ভেরিফাই করে অর্ডারটি চূড়ান্ত সম্পন্ন করবে।',
        isBlocked: false,
      });

      // Notify Finder that Client approved — waiting for Admin verification
      notifyUserByPhone(submission.finderPhone, {
        title: '🎉 ক্লায়েন্ট আপনার বাসা পছন্দ করেছেন!',
        body: `${submission.publicArea} বাসাটি ক্লায়েন্ট অ্যাপ্রুভ করেছেন। এডমিন কল ভেরিফিকেশন শেষ হলেই আপনার ৫০০ ৳ পারিশ্রমিক যুক্ত হবে।`,
        data: {
          type: 'HOUSE_FINDER_CLIENT_APPROVED',
          submissionId: String(submission._id),
        },
      });

      // Alert Admin to call Client and verify real info!
      const orderCode = String(order._id).slice(-6).toUpperCase();
      notifyAdmins({
        title: '📞 ক্লায়েন্ট বাসা অ্যাপ্রুভ করেছেন — কল ভেরিফাই করুন!',
        body: `অর্ডার #${orderCode} (${submission.publicArea}) • ক্লায়েন্ট: ${order.name} (${order.phone}) • ফাইন্ডার: ${submission.finderName}। কল দিয়ে তথ্য যাচাই করে Dashboard থেকে চূড়ান্ত সম্পন্ন করুন।`,
        data: {
          type: 'ADMIN_VERIFY_APPROVED_DEAL',
          orderId: String(order._id),
          submissionId: String(submission._id),
        },
      });
    }

    return {
      submissionId: submission._id,
      status: submission.status,
      privateExactAddress: submission.privateExactAddress,
      landlordName: submission.landlordName,
      landlordPhone: submission.landlordPhone,
      orderStatus: order.status,
    };
  }

  /**
   * Helper: Build a UNIFIED chat query for (orderRequest + finderPhone) so pre-video Order Chat
   * and post-video Submission Chat are ALWAYS one single continuous conversation!
   */
  async _buildUnifiedChatQuery(orderId, finderPhone) {
    const l10 = last10Digits(finderPhone);
    const finderRegex = l10 ? new RegExp(`${l10}$`) : null;
    const finderSubs = finderRegex
      ? await HouseFinderSubmission.find({
          orderRequest: orderId,
          finderPhone: finderRegex,
        })
          .select('_id')
          .lean()
      : [];
    const subIds = finderSubs.map((s) => s._id);

    const orClauses = [];
    if (finderRegex) orClauses.push({ finderPhone: finderRegex });
    if (subIds.length > 0) orClauses.push({ submission: { $in: subIds } });

    return orClauses.length > 0
      ? { orderRequest: orderId, $or: orClauses }
      : { orderRequest: orderId };
  }

  /**
   * Helper: Resolve active locked Finder on an order (or active submission / confirmed Finder)
   */
  async _resolveActiveOrderChatContext(orderId) {
    await this.releaseExpiredOrderLocks();
    const order = await HouseHunterRequest.findById(orderId).lean();
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const now = new Date();
    const hasValidLock =
      Boolean(order.claimedByFinder) &&
      Boolean(order.claimedByPhone) &&
      (!order.claimExpiresAt || new Date(order.claimExpiresAt).getTime() > now.getTime());

    let activeFinderPhone = hasValidLock ? order.claimedByPhone : '';
    let activeFinderName = hasValidLock ? (order.claimedByName || order.assignedAgent || 'Home Finder') : '';

    if (!activeFinderPhone) {
      const activeOrConfirmedSub = await HouseFinderSubmission.findOne({
        orderRequest: order._id,
        status: { $in: ['DEAL_CONFIRMED', 'SUBMITTED'] },
      })
        .sort({ createdAt: -1 })
        .lean();
      if (activeOrConfirmedSub) {
        activeFinderPhone = activeOrConfirmedSub.finderPhone;
        activeFinderName = activeOrConfirmedSub.finderName || 'Home Finder';
      }
    }

    if (!activeFinderPhone) {
      const err = new Error('বর্তমানে কোনো Home Finder এই অর্ডারটি লক করেননি। এজেন্ট লক করলেই চ্যাট চালু হবে।');
      err.statusCode = 400;
      throw err;
    }

    return { order, activeFinderPhone, activeFinderName };
  }

  /**
   * Unified Order-Level Guarded Chat (pre-video & post-video messages all in ONE room!)
   */
  async getOrderGuardedChatMessages(orderId, { role, phone }) {
    const { order, activeFinderPhone, activeFinderName } = await this._resolveActiveOrderChatContext(orderId);

    const normalizedRole = String(role || '').toUpperCase();
    if (normalizedRole === 'FINDER') {
      if (!isSamePhone(activeFinderPhone, phone)) {
        const err = new Error('এই চ্যাটে প্রবেশের অনুমতি আপনার নেই');
        err.statusCode = 403;
        throw err;
      }
    } else if (normalizedRole === 'CLIENT') {
      if (phone && !isSamePhone(order.phone, phone)) {
        const err = new Error('এই চ্যাটে প্রবেশের অনুমতি আপনার নেই');
        err.statusCode = 403;
        throw err;
      }
    } else {
      const err = new Error('অবৈধ ইউজার রোল');
      err.statusCode = 400;
      throw err;
    }

    const unifiedFilter = await this._buildUnifiedChatQuery(order._id, activeFinderPhone);
    const messages = await OrderChatMessage.find({
      ...unifiedFilter,
      isBlocked: false,
    })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();

    return {
      submissionSummary: {
        _id: order._id,
        publicArea: order.targetArea,
        publicRoadInfo: `বাজেট ৳${order.budgetMax}`,
        rentPrice: order.budgetMax,
        status: order.status,
        finderFirstName: (activeFinderName || 'Home Finder').split(' ')[0],
        clientFirstName: (order.name || 'ক্লায়েন্ট').split(' ')[0],
      },
      messages: messages.map((m) => ({
        _id: m._id,
        senderRole: m.senderRole,
        senderName: m.senderName,
        text: m.text,
        createdAt: m.createdAt,
      })),
    };
  }

  /**
   * Unified Order-Level Guarded Chat: Send message with strict 3-Tier Anti-Bypass compliance check!
   */
  async sendOrderGuardedChatMessage(orderId, { role, phone, text }) {
    const { order, activeFinderPhone, activeFinderName } = await this._resolveActiveOrderChatContext(orderId);

    const normalizedRole = String(role || '').toUpperCase();
    let senderName = '';
    let senderPhone = '';

    if (normalizedRole === 'FINDER') {
      if (!isSamePhone(activeFinderPhone, phone)) {
        const err = new Error('এই চ্যাটে মেসেজ পাঠানোর অনুমতি আপনার নেই');
        err.statusCode = 403;
        throw err;
      }
      senderName = `${(activeFinderName || 'Home Finder').split(' ')[0]} (Finder)`;
      senderPhone = activeFinderPhone;
    } else if (normalizedRole === 'CLIENT') {
      if (phone && !isSamePhone(order.phone, phone)) {
        const err = new Error('এই চ্যাটে মেসেজ পাঠানোর অনুমতি আপনার নেই');
        err.statusCode = 403;
        throw err;
      }
      senderName = `${(order.name || 'ক্লায়েন্ট').split(' ')[0]} (ক্লায়েন্ট)`;
      senderPhone = order.phone;
    } else {
      const err = new Error('অবৈধ ইউজার রোল');
      err.statusCode = 400;
      throw err;
    }

    const unifiedFilter = await this._buildUnifiedChatQuery(order._id, activeFinderPhone);
    const recentRaw = await OrderChatMessage.find(unifiedFilter)
      .sort({ createdAt: -1 })
      .limit(5)
      .select('senderRole text isBlocked createdAt')
      .lean();
    const recentMessages = recentRaw.reverse();

    const compliance = await evaluateChatMessageSmart(text, {
      recentMessages,
      senderRole: normalizedRole,
    });
    if (!compliance.allowed) {
      if (compliance.violationType !== 'EMPTY') {
        await OrderChatMessage.create({
          submission: null,
          orderRequest: order._id,
          finderPhone: activeFinderPhone,
          senderRole: normalizedRole,
          senderName,
          senderPhone,
          text: String(text || '').trim(),
          isBlocked: true,
          violationType: compliance.violationType,
          blockReason:
            compliance.checkedBy === 'OPENAI'
              ? `[AI Guard] ${compliance.reason}`
              : compliance.reason,
        });
      }

      return {
        blocked: true,
        violationType: compliance.violationType,
        ruleTitle: compliance.ruleTitle,
        reason: compliance.reason,
      };
    }

    const saved = await OrderChatMessage.create({
      submission: null,
      orderRequest: order._id,
      finderPhone: activeFinderPhone,
      senderRole: normalizedRole,
      senderName,
      senderPhone,
      text: String(text).trim(),
      isBlocked: false,
    });

    if (normalizedRole === 'FINDER' && !order.finderFirstResponseAt) {
      await HouseHunterRequest.updateOne(
        { _id: order._id, finderFirstResponseAt: null },
        { $set: { finderFirstResponseAt: new Date() } }
      ).catch(() => {});
    }

    const recipientPhone = normalizedRole === 'FINDER' ? order.phone : activeFinderPhone;
    notifyUserByPhone(recipientPhone, {
      title: `💬 ${senderName} নতুন মেসেজ পাঠিয়েছেন`,
      body: String(text).trim().slice(0, 120),
      data: {
        type: 'HOUSE_HUNTER_ORDER_CHAT',
        orderId: String(order._id),
      },
    });

    return {
      blocked: false,
      message: {
        _id: saved._id,
        senderRole: saved.senderRole,
        senderName: saved.senderName,
        text: saved.text,
        createdAt: saved.createdAt,
      },
    };
  }

  /**
   * Submission Chat Endpoint — unified with Order Chat so older & newer app clients share ONE thread!
   */
  async getGuardedChatMessages(submissionId, { role, phone }) {
    const submission = await HouseFinderSubmission.findById(submissionId).lean();
    if (!submission) {
      const err = new Error('সাবমিশনটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const order = await HouseHunterRequest.findById(submission.orderRequest).lean();
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const normalizedRole = String(role || '').toUpperCase();
    if (normalizedRole === 'FINDER') {
      if (!isSamePhone(submission.finderPhone, phone)) {
        const err = new Error('এই চ্যাটে প্রবেশের অনুমতি আপনার নেই');
        err.statusCode = 403;
        throw err;
      }
    } else if (normalizedRole === 'CLIENT') {
      if (phone && !isSamePhone(order.phone, phone)) {
        const err = new Error('এই চ্যাটে প্রবেশের অনুমতি আপনার নেই');
        err.statusCode = 403;
        throw err;
      }
    } else {
      const err = new Error('অবৈধ ইউজার রোল');
      err.statusCode = 400;
      throw err;
    }

    const unifiedFilter = await this._buildUnifiedChatQuery(order._id, submission.finderPhone);
    const messages = await OrderChatMessage.find({
      ...unifiedFilter,
      isBlocked: false,
    })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();

    return {
      submissionSummary: {
        _id: submission._id,
        publicArea: submission.publicArea,
        publicRoadInfo: submission.publicRoadInfo,
        rentPrice: submission.rentPrice,
        status: submission.status,
        finderFirstName: (submission.finderName || 'Home Finder').split(' ')[0],
        clientFirstName: (order.name || 'ক্লায়েন্ট').split(' ')[0],
      },
      messages: messages.map((m) => ({
        _id: m._id,
        senderRole: m.senderRole,
        senderName: m.senderName,
        text: m.text,
        createdAt: m.createdAt,
      })),
    };
  }

  /**
   * Submission Chat Send — unified with Order Chat (stores finderPhone so both endpoints see every message!)
   */
  async sendGuardedChatMessage(submissionId, { role, phone, text }) {
    const submission = await HouseFinderSubmission.findById(submissionId).lean();
    if (!submission) {
      const err = new Error('সাবমিশনটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const order = await HouseHunterRequest.findById(submission.orderRequest).lean();
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const normalizedRole = String(role || '').toUpperCase();
    let senderName = '';
    let senderPhone = '';

    if (normalizedRole === 'FINDER') {
      if (!isSamePhone(submission.finderPhone, phone)) {
        const err = new Error('এই চ্যাটে মেসেজ পাঠানোর অনুমতি আপনার নেই');
        err.statusCode = 403;
        throw err;
      }
      senderName = `${(submission.finderName || 'Home Finder').split(' ')[0]} (Finder)`;
      senderPhone = submission.finderPhone;
    } else if (normalizedRole === 'CLIENT') {
      if (phone && !isSamePhone(order.phone, phone)) {
        const err = new Error('এই চ্যাটে মেসেজ পাঠানোর অনুমতি আপনার নেই');
        err.statusCode = 403;
        throw err;
      }
      senderName = `${(order.name || 'ক্লায়েন্ট').split(' ')[0]} (ক্লায়েন্ট)`;
      senderPhone = order.phone;
    } else {
      const err = new Error('অবৈধ ইউজার রোল');
      err.statusCode = 400;
      throw err;
    }

    const unifiedFilter = await this._buildUnifiedChatQuery(order._id, submission.finderPhone);
    const recentRaw = await OrderChatMessage.find(unifiedFilter)
      .sort({ createdAt: -1 })
      .limit(5)
      .select('senderRole text isBlocked createdAt')
      .lean();
    const recentMessages = recentRaw.reverse();

    const compliance = await evaluateChatMessageSmart(text, {
      recentMessages,
      senderRole: normalizedRole,
    });
    if (!compliance.allowed) {
      if (compliance.violationType !== 'EMPTY') {
        await OrderChatMessage.create({
          submission: submission._id,
          orderRequest: order._id,
          finderPhone: submission.finderPhone,
          senderRole: normalizedRole,
          senderName,
          senderPhone,
          text: String(text || '').trim(),
          isBlocked: true,
          violationType: compliance.violationType,
          blockReason:
            compliance.checkedBy === 'OPENAI'
              ? `[AI Guard] ${compliance.reason}`
              : compliance.reason,
        });
      }

      return {
        blocked: true,
        violationType: compliance.violationType,
        ruleTitle: compliance.ruleTitle,
        reason: compliance.reason,
      };
    }

    const saved = await OrderChatMessage.create({
      submission: submission._id,
      orderRequest: order._id,
      finderPhone: submission.finderPhone,
      senderRole: normalizedRole,
      senderName,
      senderPhone,
      text: String(text).trim(),
      isBlocked: false,
    });

    if (normalizedRole === 'FINDER' && !order.finderFirstResponseAt) {
      await HouseHunterRequest.updateOne(
        { _id: order._id, finderFirstResponseAt: null },
        { $set: { finderFirstResponseAt: new Date() } }
      ).catch(() => {});
    }

    const recipientPhone = normalizedRole === 'FINDER' ? order.phone : submission.finderPhone;
    notifyUserByPhone(recipientPhone, {
      title: `💬 ${senderName} নতুন মেসেজ পাঠিয়েছেন`,
      body: String(text).trim().slice(0, 120),
      data: {
        type: 'HOUSE_HUNTER_CHAT',
        submissionId: String(submission._id),
        orderId: String(order._id),
      },
    });

    return {
      blocked: false,
      message: {
        _id: saved._id,
        senderRole: saved.senderRole,
        senderName: saved.senderName,
        text: saved.text,
        createdAt: saved.createdAt,
      },
    };
  }

  // ===========================================================================
  // ADMIN FULL CONTROL & OVERSIGHT METHODS
  // ===========================================================================

  async adminGetAllSubmissions({ status, payoutStatus, supportReviewStatus } = {}) {
    const filter = {};
    if (status && status !== 'all') filter.status = status;
    if (payoutStatus && payoutStatus !== 'all') filter.payoutStatus = payoutStatus;
    if (supportReviewStatus && supportReviewStatus !== 'all') {
      filter.supportReviewStatus = supportReviewStatus;
    }

    const submissions = await HouseFinderSubmission.find(filter)
      .populate('orderRequest', 'name phone targetArea budgetMax status')
      .populate('finderApplication', 'fullName phoneNumber paymentMethod paymentNumber status')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const subIds = submissions.map((s) => s._id);
    const violationCounts = await OrderChatMessage.aggregate([
      { $match: { submission: { $in: subIds }, isBlocked: true } },
      { $group: { _id: '$submission', count: { $sum: 1 } } },
    ]);
    const vMap = {};
    for (const row of violationCounts) {
      vMap[String(row._id)] = row.count;
    }

    const totalViolations = await OrderChatMessage.countDocuments({ isBlocked: true });
    const pendingPayoutCount = await HouseFinderSubmission.countDocuments({
      status: 'DEAL_CONFIRMED',
      payoutStatus: 'PENDING_PAYOUT',
    });
    const clientApprovedCount = await HouseFinderSubmission.countDocuments({
      status: 'CLIENT_APPROVED',
    });
    const pendingSupportReviewCount = await HouseFinderSubmission.countDocuments({
      status: 'SUBMITTED',
      supportReviewStatus: 'PENDING',
    });

    return {
      stats: {
        totalSubmissions: submissions.length,
        clientApprovedCount,
        pendingSupportReviewCount,
        confirmedDeals: submissions.filter((s) => s.status === 'DEAL_CONFIRMED').length,
        pendingPayoutCount,
        totalViolations,
      },
      submissions: submissions.map((s) => ({
        ...s,
        violationCount: vMap[String(s._id)] || 0,
      })),
    };
  }

  /**
   * Stage 2 of 2: Admin Call Verification after Client Approves a House!
   * - verified = true  -> Submission DEAL_CONFIRMED, Order COMPLETED, Finder credited 500 TK (PENDING_PAYOUT)!
   * - verified = false -> Info found FAKE! Submission REJECTED, payout CANCELLED, Order unlocked back to PAID_ACTIVE!
   */
  async adminVerifyApprovedDeal(submissionId, { verified = true, note = '' } = {}) {
    const submission = await HouseFinderSubmission.findById(submissionId);
    if (!submission) {
      const err = new Error('সাবমিশনটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const order = await HouseHunterRequest.findById(submission.orderRequest);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const now = new Date();
    const cleanNote = String(note || '').trim();

    if (verified) {
      submission.status = 'DEAL_CONFIRMED';
      submission.adminVerifiedAt = now;
      submission.dealConfirmedAt = submission.dealConfirmedAt || now;
      submission.adminVerificationNote = cleanNote || 'এডমিন কল ভেরিফিকেশন সম্পন্ন';
      if (submission.payoutStatus !== 'PAID') {
        submission.payoutStatus = 'PENDING_PAYOUT';
      }
      submission.finderRewardAmount = 500;
      await submission.save();

      order.status = 'COMPLETED';
      order.assignedAgent = submission.finderName;
      await order.save();

      await OrderChatMessage.create({
        submission: submission._id,
        orderRequest: order._id,
        finderPhone: submission.finderPhone,
        senderRole: 'ADMIN',
        senderName: 'BasaBondhu এডমিন',
        text: '🎉 এডমিন কল ভেরিফিকেশন সফলভাবে সম্পন্ন হয়েছে! অর্ডারটি চূড়ান্ত সম্পন্ন এবং Home Finder-এর ৫০০ ৳ পারিশ্রমিক অনুমোদিত হয়েছে।',
        isBlocked: false,
      });

      notifyUserByPhone(submission.finderPhone, {
        title: '✅ এডমিন ভেরিফিকেশন সম্পন্ন — ৫০০ ৳ আয় যুক্ত হয়েছে!',
        body: `${submission.publicArea} অর্ডারটি এডমিন ভেরিফাই করে চূড়ান্ত সম্পন্ন করেছেন। আপনার ৫০০ ৳ পারিশ্রমিক পেমেন্ট তালিকায় যুক্ত হয়েছে।`,
        data: { type: 'HOUSE_FINDER_DEAL_CONFIRMED', submissionId: String(submission._id) },
      });

      return { submission, orderStatus: order.status, verified: true };
    }

    // Fake info reported during Admin call verification!
    submission.status = 'REJECTED';
    submission.payoutStatus = 'CANCELLED';
    submission.adminVerificationNote = cleanNote || 'ভুয়া তথ্য প্রমাণিত হওয়ায় এডমিন বাতিল করেছেন';
    await submission.save();

    order.status = 'PAID_ACTIVE';
    order.claimedByFinder = null;
    order.claimedByName = '';
    order.claimedByPhone = '';
    order.claimedAt = null;
    order.claimExpiresAt = null;
    order.finderExtensionCount = 0;
    order.needsAdminTimeDecision = false;
    order.assignedAgent = '';
    await order.save();

    await OrderChatMessage.create({
      submission: submission._id,
      orderRequest: order._id,
      finderPhone: submission.finderPhone,
      senderRole: 'ADMIN',
      senderName: 'BasaBondhu এডমিন',
      text: `⚠️ এডমিন যাচাইয়ে তথ্য অসঙ্গতি/ভুয়া প্রমাণিত হওয়ায় এই সাবমিশনটি বাতিল করা হয়েছে (${submission.adminVerificationNote})। ক্লায়েন্টের জন্য নতুন করে বাসা খোঁজা হবে।`,
      isBlocked: false,
    });

    return { submission, orderStatus: order.status, verified: false };
  }

  /**
   * Admin: Grant extra hours (+24h / +48h) to the locked Finder after calling for update (post-4 days or anytime)
   */
  async adminExtendFinderTime(orderId, { hours = 24, note = '' } = {}) {
    const order = await HouseHunterRequest.findById(orderId);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }
    if (!order.claimedByFinder) {
      const err = new Error('এই অর্ডারে বর্তমানে কোনো ফাইন্ডার লক নেই');
      err.statusCode = 400;
      throw err;
    }

    const addHours = Math.min(168, Math.max(6, Number(hours) || 24));
    const now = new Date();
    const baseMs =
      order.claimExpiresAt && new Date(order.claimExpiresAt).getTime() > now.getTime()
        ? new Date(order.claimExpiresAt).getTime()
        : now.getTime();
    const newExpiry = new Date(baseMs + addHours * 60 * 60 * 1000);

    order.claimExpiresAt = newExpiry;
    order.needsAdminTimeDecision = false;
    order.finderExpiryWarn12hSentAt = null;
    order.finderExpiryWarn3hSentAt = null;
    order.finderFourDayReviewAlertSentAt = null;
    order.finderExtensionHistory = [
      ...(order.finderExtensionHistory || []),
      {
        requestedAt: now,
        hoursAdded: addHours,
        reasonForAdmin: String(note || '').trim() || `এডমিন কল করে +${addHours} ঘণ্টা বাড়িয়েছেন`,
        clientMessage: '',
        grantedBy: 'ADMIN',
      },
    ];
    await order.save();

    notifyUserByPhone(order.claimedByPhone, {
      title: `⏱ এডমিন আপনার জন্য +${addHours} ঘণ্টা সময় বাড়িয়েছেন`,
      body: `${order.targetArea || 'আপনার লক করা'} অর্ডারে আরও ${addHours} ঘণ্টা সময় দেওয়া হয়েছে। দ্রুত উপযুক্ত বাসার ভিডিও জমা দিন।`,
      data: { type: 'HOUSE_FINDER_ADMIN_EXTENDED', orderId: String(order._id) },
    });

    return { orderId: order._id, hoursAdded: addHours, claimExpiresAt: order.claimExpiresAt };
  }

  /**
   * Admin: Extend Client's 7-day service deadline (+3 / +5 / +7 days) after calling Client!
   */
  async adminExtendClientDeadline(orderId, { days = 3, note = '' } = {}) {
    const order = await HouseHunterRequest.findById(orderId);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const addDays = Math.min(30, Math.max(1, Number(days) || 3));
    const now = new Date();
    const currentDeadline = order.serviceDeadlineAt
      ? new Date(order.serviceDeadlineAt)
      : order.paidAt
        ? new Date(new Date(order.paidAt).getTime() + 7 * 24 * 60 * 60 * 1000)
        : now;
    const baseMs = Math.max(now.getTime(), currentDeadline.getTime());
    const newDeadline = new Date(baseMs + addDays * 24 * 60 * 60 * 1000);

    order.serviceDeadlineAt = newDeadline;
    order.clientDeadlineAlertSentAt = null;
    order.clientExtensionHistory = [
      ...(order.clientExtensionHistory || []),
      {
        extendedAt: now,
        daysAdded: addDays,
        note: String(note || '').trim() || `ক্লায়েন্টের সম্মতিতে +${addDays} দিন বাড়ানো হয়েছে`,
        newDeadlineAt: newDeadline,
      },
    ];
    await order.save();

    return { orderId: order._id, daysAdded: addDays, serviceDeadlineAt: newDeadline };
  }

  /**
   * Admin: Cancel & Record Refund under BasaBondhu Policy:
   *  - PARTIAL_800 (৳800): Requirement-matching house(s) were shown, but Client did not like them
   *  - FULL_1000 (৳1,000 / 100%): Team could not fulfill Client's requirements within SLA
   */
  async adminRefundCancelOrder(orderId, { refundType = 'FULL_1000', reason = '' } = {}) {
    const order = await HouseHunterRequest.findById(orderId);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const validType = refundType === 'PARTIAL_800' ? 'PARTIAL_800' : 'FULL_1000';
    const refundAmount = validType === 'PARTIAL_800' ? 800 : 1000;
    const now = new Date();

    await HouseFinderSubmission.updateMany(
      { orderRequest: order._id, status: { $in: ['SUBMITTED', 'CLIENT_APPROVED'] } },
      { $set: { status: 'REJECTED', payoutStatus: 'CANCELLED' } }
    );

    order.status = 'REFUNDED';
    order.refundType = validType;
    order.refundAmount = refundAmount;
    order.refundReason =
      String(reason || '').trim() ||
      (validType === 'PARTIAL_800'
        ? 'রিকোয়ারমেন্ট অনুযায়ী বাসা দেখানো হয়েছে তবে ক্লায়েন্ট পছন্দ করেননি (৮০০ ৳ রিফান্ড)'
        : 'নির্ধারিত শর্ত অনুযায়ী বাসা দিতে না পারায় ১০০% (১,০০০ ৳) রিফান্ড');
    order.refundedAt = now;
    order.claimedByFinder = null;
    order.claimedByName = '';
    order.claimedByPhone = '';
    order.claimedAt = null;
    order.claimExpiresAt = null;
    order.needsAdminTimeDecision = false;
    order.assignedAgent = '';
    await order.save();

    notifyUserByPhone(order.phone, {
      title: `💸 আপনার অর্ডার রিফান্ড প্রসেস করা হয়েছে (৳${refundAmount})`,
      body: order.refundReason,
      data: { type: 'HOUSE_HUNTER_REFUNDED', orderId: String(order._id) },
    });

    return {
      orderId: order._id,
      status: order.status,
      refundType: order.refundType,
      refundAmount: order.refundAmount,
    };
  }

  async adminUpdateSubmission(id, { status, payoutStatus, payoutTrxId, adminNotes }) {
    const submission = await HouseFinderSubmission.findById(id);
    if (!submission) {
      const err = new Error('সাবমিশনটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (status) {
      submission.status = status;
      if (status === 'DEAL_CONFIRMED' && !submission.dealConfirmedAt) {
        submission.dealConfirmedAt = new Date();
        if (submission.payoutStatus === 'LOCKED') {
          submission.payoutStatus = 'PENDING_PAYOUT';
        }
        await HouseHunterRequest.findByIdAndUpdate(submission.orderRequest, {
          status: 'COMPLETED',
          assignedAgent: submission.finderName,
        });
      }
      if (status === 'REJECTED' || status === 'ADMIN_HIDDEN') {
        if (submission.payoutStatus !== 'PAID') {
          submission.payoutStatus = 'CANCELLED';
        }
      }
    }

    if (payoutStatus) {
      submission.payoutStatus = payoutStatus;
      if (payoutStatus === 'PAID') {
        submission.paidAt = new Date();
      }
      // Keep status & order synced if Admin moves a CLIENT_APPROVED/SUBMITTED deal straight to PENDING_PAYOUT/PAID
      if (
        ['PENDING_PAYOUT', 'PAID'].includes(payoutStatus) &&
        ['CLIENT_APPROVED', 'SUBMITTED'].includes(submission.status)
      ) {
        submission.status = 'DEAL_CONFIRMED';
        submission.dealConfirmedAt = submission.dealConfirmedAt || new Date();
        submission.adminVerifiedAt = submission.adminVerifiedAt || new Date();
        await HouseHunterRequest.findByIdAndUpdate(submission.orderRequest, {
          status: 'COMPLETED',
          assignedAgent: submission.finderName,
        });
      }
    }

    if (payoutTrxId !== undefined) submission.payoutTrxId = String(payoutTrxId).trim();
    if (adminNotes !== undefined) submission.adminNotes = String(adminNotes).trim();

    await submission.save();
    return submission;
  }

  async adminGetSubmissionChat(submissionId) {
    const submission = await HouseFinderSubmission.findById(submissionId)
      .populate('orderRequest', 'name phone targetArea budgetMax status')
      .lean();
    if (!submission) {
      const err = new Error('সাবমিশনটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    // Admin sees BOTH pre-video order chat AND post-video submission chat + blocked attempts!
    const unifiedFilter = await this._buildUnifiedChatQuery(
      submission.orderRequest?._id || submission.orderRequest,
      submission.finderPhone
    );
    const messages = await OrderChatMessage.find(unifiedFilter)
      .sort({ createdAt: 1 })
      .limit(300)
      .lean();

    return { submission, messages };
  }

  async adminSendChatMessage(submissionId, text) {
    const submission = await HouseFinderSubmission.findById(submissionId).lean();
    if (!submission) {
      const err = new Error('সাবমিশনটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const msg = await OrderChatMessage.create({
      submission: submission._id,
      orderRequest: submission.orderRequest,
      finderPhone: submission.finderPhone,
      senderRole: 'ADMIN',
      senderName: 'BasaBondhu এডমিন',
      text: String(text || '').trim(),
      isBlocked: false,
    });
    return msg;
  }

  async adminGetOrderChat(orderId) {
    const order = await HouseHunterRequest.findById(orderId).lean();
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const messages = await OrderChatMessage.find({ orderRequest: order._id })
      .sort({ createdAt: 1 })
      .limit(300)
      .lean();

    return {
      submission: {
        _id: order._id,
        publicArea: order.targetArea,
        finderName: order.claimedByName || order.assignedAgent || 'Home Finder',
        finderPhone: order.claimedByPhone || '',
        orderRequest: {
          name: order.name,
          phone: order.phone,
          targetArea: order.targetArea,
          budgetMax: order.budgetMax,
          status: order.status,
        },
      },
      messages,
    };
  }

  async adminSendOrderChatMessage(orderId, text) {
    const order = await HouseHunterRequest.findById(orderId).lean();
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const msg = await OrderChatMessage.create({
      submission: null,
      orderRequest: order._id,
      finderPhone: order.claimedByPhone || '',
      senderRole: 'ADMIN',
      senderName: 'BasaBondhu এডমিন',
      text: String(text || '').trim(),
      isBlocked: false,
    });
    return msg;
  }

  async adminUnlockOrder(orderId) {
    const order = await HouseHunterRequest.findById(orderId);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }
    // Cancel any open SUBMITTED offers on this order so no orphan video stays unowned
    await HouseFinderSubmission.updateMany(
      { orderRequest: order._id, status: 'SUBMITTED' },
      { $set: { status: 'REJECTED', payoutStatus: 'CANCELLED' } }
    );
    order.claimedByFinder = null;
    order.claimedByName = '';
    order.claimedByPhone = '';
    order.claimedAt = null;
    order.claimExpiresAt = null;
    order.finderFirstResponseAt = null;
    order.finderSixHourReminderSentAt = null;
    order.noResponseAlertSentAt = null;
    order.finderExtensionCount = 0;
    order.finderExpiryWarn12hSentAt = null;
    order.finderExpiryWarn3hSentAt = null;
    order.needsAdminTimeDecision = false;
    order.finderFourDayReviewAlertSentAt = null;
    order.assignedAgent = '';
    if (order.status === 'HOUSES_SHOWN' || order.status === 'CLIENT_APPROVED') {
      order.status = 'PAID_ACTIVE';
    }
    await order.save();
    return { orderId: order._id, unlocked: true };
  }

  /**
   * Master Background SLA & Reminder Monitor (runs periodically via reEngagement.worker.js):
   * 1) Releases expired <4d locks & flags 4-day expired locks for Admin decision
   * 2) 4h friendly reminder to Finder before 6h deadline
   * 3) 6h no-response alert to Admin
   * 4) 12h & 3h expiry reminders to Finder prompting to use "সময় বাড়ান (+২৪ ঘণ্টা)" if needed
   * 5) 4-day expired Finder review alert to Admin (call & extend or unlock)
   * 6) Client 7-day SLA approaching/expired alert to Admin (call & extend or 800/1000 refund)
   */
  async checkFinderTimersAndAlerts() {
    await this.releaseExpiredOrderLocks();
    await this.checkStaleNoResponseFinderLocks();

    const now = new Date();
    const fourHoursAgo = new Date(now.getTime() - 4 * 60 * 60 * 1000);
    const in12Hours = new Date(now.getTime() + 12 * 60 * 60 * 1000);
    const in3Hours = new Date(now.getTime() + 3 * 60 * 60 * 1000);
    const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    // A) 4-hour friendly reminder to Finder (to send 6h update message!)
    const fourHourCandidates = await HouseHunterRequest.find({
      status: 'PAID_ACTIVE',
      claimedByFinder: { $ne: null },
      claimedAt: { $lte: fourHoursAgo },
      finderFirstResponseAt: null,
      finderSixHourReminderSentAt: null,
    })
      .select('_id targetArea claimedByPhone')
      .limit(25)
      .lean();

    for (const o of fourHourCandidates) {
      await HouseHunterRequest.updateOne(
        { _id: o._id, finderSixHourReminderSentAt: null },
        { $set: { finderSixHourReminderSentAt: now } }
      );
      notifyUserByPhone(o.claimedByPhone, {
        title: '⏰ ৬ ঘণ্টার মধ্যে কাজের আপডেট দিন!',
        body: `${o.targetArea || 'আপনার লক করা'} অর্ডারে ক্লায়েন্টকে চ্যাটে দ্রুত একটি আপডেট মেসেজ দিন।`,
        data: { type: 'FINDER_6H_REMINDER', orderId: String(o._id) },
      });
    }

    // B) 12h & 3h Expiry Warning Reminders to Finder (so they can request +24h extension in time!)
    const expiring12h = await HouseHunterRequest.find({
      status: 'PAID_ACTIVE',
      claimedByFinder: { $ne: null },
      claimExpiresAt: { $gt: now, $lte: in12Hours },
      finderExpiryWarn12hSentAt: null,
    })
      .select('_id targetArea claimedByPhone finderExtensionCount claimExpiresAt')
      .limit(25)
      .lean();

    for (const o of expiring12h) {
      await HouseHunterRequest.updateOne(
        { _id: o._id, finderExpiryWarn12hSentAt: null },
        { $set: { finderExpiryWarn12hSentAt: now } }
      );
      const canExt = Number(o.finderExtensionCount || 0) < 2;
      notifyUserByPhone(o.claimedByPhone, {
        title: '⏳ অর্ডারের সময় ১২ ঘণ্টার কম বাকি!',
        body: canExt
          ? `${o.targetArea || 'আপনার'} অর্ডারের সময় শেষের দিকে। আরও সময় লাগলে এখনই অ্যাপ থেকে “সময় বাড়ান (+২৪ ঘণ্টা)” অনুরোধ পাঠান।`
          : `${o.targetArea || 'আপনার'} অর্ডারের ৪ দিন পূর্ণ হতে চলেছে। দ্রুত বাসা জমা দিন অথবা এডমিন টিমকে আপডেট জানান।`,
        data: { type: 'FINDER_EXPIRY_12H', orderId: String(o._id) },
      });
    }

    const expiring3h = await HouseHunterRequest.find({
      status: 'PAID_ACTIVE',
      claimedByFinder: { $ne: null },
      claimExpiresAt: { $gt: now, $lte: in3Hours },
      finderExpiryWarn3hSentAt: null,
    })
      .select('_id targetArea claimedByPhone finderExtensionCount')
      .limit(25)
      .lean();

    for (const o of expiring3h) {
      await HouseHunterRequest.updateOne(
        { _id: o._id, finderExpiryWarn3hSentAt: null },
        { $set: { finderExpiryWarn3hSentAt: now } }
      );
      const canExt = Number(o.finderExtensionCount || 0) < 2;
      notifyUserByPhone(o.claimedByPhone, {
        title: '🚨 মাত্র ৩ ঘণ্টার কম সময় বাকি!',
        body: canExt
          ? `${o.targetArea || 'আপনার'} অর্ডারটি আনলক হওয়ার আগেই “সময় বাড়ান (+২৪ ঘণ্টা)” চাপুন অথবা বাসার ভিডিও জমা দিন।`
          : `${o.targetArea || 'আপনার'} অর্ডারের ৪ দিন প্রায় শেষ — এডমিন টিম শীঘ্রই রিভিউ করবেন।`,
        data: { type: 'FINDER_EXPIRY_3H', orderId: String(o._id) },
      });
    }

    // C) 4-day Expired Finder Time-Decision Alert to Admin!
    const fourDayOrders = await HouseHunterRequest.find({
      status: 'PAID_ACTIVE',
      needsAdminTimeDecision: true,
      finderFourDayReviewAlertSentAt: null,
    })
      .select('_id targetArea claimedByName claimedByPhone')
      .limit(20)
      .lean();

    for (const o of fourDayOrders) {
      await HouseHunterRequest.updateOne(
        { _id: o._id, finderFourDayReviewAlertSentAt: null },
        { $set: { finderFourDayReviewAlertSentAt: now } }
      );
      const code = String(o._id).slice(-6).toUpperCase();
      await notifyAdmins({
        title: '⏰ ফাইন্ডারের ৪ দিন শেষ — এডমিন সিদ্ধান্ত প্রয়োজন!',
        body: `অর্ডার #${code} (${o.targetArea}) • ফাইন্ডার: ${o.claimedByName} (${o.claimedByPhone})। কল দিয়ে আপডেট নিন এবং Dashboard থেকে সময় বাড়ান বা আনলক করুন।`,
        data: { type: 'ADMIN_4DAY_DECISION', orderId: String(o._id) },
      });
    }

    // D) Client 7-day SLA Approaching / Expired Alert to Admin!
    const slaOrders = await HouseHunterRequest.find({
      status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] },
      serviceDeadlineAt: { $ne: null, $lte: in24Hours },
      clientDeadlineAlertSentAt: null,
    })
      .select('_id name phone targetArea serviceDeadlineAt shownHousesCount')
      .limit(20)
      .lean();

    for (const o of slaOrders) {
      await HouseHunterRequest.updateOne(
        { _id: o._id, clientDeadlineAlertSentAt: null },
        { $set: { clientDeadlineAlertSentAt: now } }
      );
      const code = String(o._id).slice(-6).toUpperCase();
      await notifyAdmins({
        title: '📅 ক্লায়েন্টের ৭ দিন শেষের দিকে — কল দিয়ে সিদ্ধান্ত নিন!',
        body: `অর্ডার #${code} (${o.targetArea}) • ক্লায়েন্ট: ${o.name} (${o.phone}) • দেখানো বাসা: ${o.shownHousesCount || 0}টি। কল করে সময় বাড়ান অথবা রিফান্ড (৮০০/১০০০৳) সিদ্ধান্ত নিন।`,
        data: { type: 'ADMIN_7DAY_CLIENT_SLA', orderId: String(o._id) },
      });
    }
  }

  /**
   * 6-Hour No-Response Monitor (NO auto-unlock!):
   * Flags & alerts Admin if a Finder locked an order >= 6h ago and has sent zero responses/submissions,
   * so Admin can call the Finder for feedback and unlock manually from Admin Dashboard if needed.
   */
  async checkStaleNoResponseFinderLocks() {
    const now = new Date();
    const sixHoursAgo = new Date(now.getTime() - NO_RESPONSE_ALERT_HOURS * 60 * 60 * 1000);

    const candidates = await HouseHunterRequest.find({
      status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] },
      claimedByFinder: { $ne: null },
      claimedAt: { $lte: sixHoursAgo },
      finderFirstResponseAt: null,
      noResponseAlertSentAt: null,
      $or: [{ claimExpiresAt: null }, { claimExpiresAt: { $gt: now } }],
    })
      .select('_id name phone targetArea claimedByName claimedByPhone claimedAt')
      .lean();

    if (!candidates.length) return 0;

    let alerted = 0;
    for (const order of candidates) {
      try {
        const finderL10 = last10Digits(order.claimedByPhone);
        const [firstChat, firstSub] = await Promise.all([
          OrderChatMessage.findOne({
            orderRequest: order._id,
            senderRole: 'FINDER',
            createdAt: { $gte: order.claimedAt },
          })
            .select('createdAt')
            .sort({ createdAt: 1 })
            .lean(),
          finderL10
            ? HouseFinderSubmission.findOne({
                orderRequest: order._id,
                finderPhone: new RegExp(`${finderL10}$`),
                createdAt: { $gte: order.claimedAt },
              })
                .select('createdAt')
                .sort({ createdAt: 1 })
                .lean()
            : null,
        ]);

        const responseDate = firstChat?.createdAt || firstSub?.createdAt || null;
        if (responseDate) {
          await HouseHunterRequest.updateOne(
            { _id: order._id, finderFirstResponseAt: null },
            { $set: { finderFirstResponseAt: responseDate } }
          );
          continue;
        }

        const marked = await HouseHunterRequest.findOneAndUpdate(
          { _id: order._id, noResponseAlertSentAt: null },
          { $set: { noResponseAlertSentAt: now } },
          { new: true }
        ).lean();
        if (!marked) continue;

        const elapsedHours = Math.max(
          NO_RESPONSE_ALERT_HOURS,
          Math.floor((now.getTime() - new Date(order.claimedAt).getTime()) / (60 * 60 * 1000))
        );
        const orderCode = String(order._id).slice(-6).toUpperCase();
        const area = order.targetArea || 'ঢাকা';
        const finderName = order.claimedByName || 'Home Finder';
        const finderPhone = order.claimedByPhone || '';

        await notifyAdmins({
          title: `⚠️ ${elapsedHours} ঘণ্টা পার — ফাইন্ডার কোনো রেসপন্স করেননি!`,
          body: `অর্ডার #${orderCode} (${area}) • ফাইন্ডার: ${finderName} (${finderPhone}) এখনো কোনো মেসেজ বা আপডেট দেননি। কথা বলে দেখুন, ভালো ফিডব্যাক না পেলে Dashboard থেকে আনলক করুন।`,
          data: {
            type: 'ADMIN_FINDER_NO_RESPONSE',
            orderId: String(order._id),
            finderPhone,
          },
        });
        alerted += 1;
      } catch (err) {
        console.warn('[NoResponseMonitor] Error checking order:', err.message);
      }
    }

    return alerted;
  }

  async adminGetRecentViolations(limit = 50) {
    const violations = await OrderChatMessage.find({ isBlocked: true })
      .populate('submission', 'publicArea publicRoadInfo finderName finderPhone rentPrice')
      .populate('orderRequest', 'name phone targetArea budgetMax status claimedByName claimedByPhone')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    return violations;
  }
}

module.exports = new HouseFinderOrderService();
