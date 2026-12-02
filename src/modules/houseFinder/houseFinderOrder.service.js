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
   * Auto-release ONLY PAID_ACTIVE orders whose 48-hour exclusive lock has expired
   * AND where the Finder has NOT yet submitted any matching house video.
   * Once a video is submitted (HOUSES_SHOWN / active SUBMITTED offer), the lock NEVER auto-expires
   * — only Client Reject or Admin Unlock can release it!
   */
  async releaseExpiredOrderLocks() {
    const now = new Date();
    const expiredOrders = await HouseHunterRequest.find({
      status: 'PAID_ACTIVE',
      claimedByFinder: { $ne: null },
      claimExpiresAt: { $lte: now },
    })
      .select('_id')
      .lean();

    if (!expiredOrders.length) return 0;

    const candidateIds = expiredOrders.map((o) => o._id);
    // Double-check: never auto-unlock an order that already has an active SUBMITTED video
    const ordersWithActiveSub = await HouseFinderSubmission.distinct('orderRequest', {
      orderRequest: { $in: candidateIds },
      status: 'SUBMITTED',
    });
    const protectedSet = new Set(ordersWithActiveSub.map((id) => String(id)));
    const unlockIds = candidateIds.filter((id) => !protectedSet.has(String(id)));

    if (!unlockIds.length) return 0;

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
          noResponseAlertSentAt: null,
          assignedAgent: '',
          status: 'PAID_ACTIVE',
        },
      }
    );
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
      status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] },
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    const orderIds = activeOrders.map((o) => o._id);
    const activeSubs = await HouseFinderSubmission.find({
      orderRequest: { $in: orderIds },
      status: { $in: ['SUBMITTED', 'DEAL_CONFIRMED'] },
    })
      .select('orderRequest finderPhone finderName status createdAt')
      .sort({ createdAt: -1 })
      .lean();

    const mySubCountByOrder = {};
    const totalCountByOrder = {};
    const activeSubOwnerByOrder = {};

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
      }
    }

    const sanitizedOrders = activeOrders.map((o) => {
      const key = String(o._id);
      const totalActiveSubs = totalCountByOrder[key] || 0;
      const myActiveSubs = mySubCountByOrder[key] || 0;
      const activeSubOwner = activeSubOwnerByOrder[key] || null;
      const isUnderClientReview = totalActiveSubs > 0;

      const hasValidLock =
        Boolean(o.claimedByFinder) &&
        (isUnderClientReview || !o.claimExpiresAt || new Date(o.claimExpiresAt).getTime() > now.getTime());

      let assignmentState = 'AVAILABLE';
      let ownerPhone = hasValidLock ? o.claimedByPhone : '';
      let ownerName = hasValidLock ? (o.claimedByName || 'এজেন্ট') : '';

      // If an active video submission exists even without claimedByFinder (legacy/unsynced record),
      // treat the order as assigned to that Finder so it NEVER prompts to re-lock!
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
        hasSubmittedVideo: myActiveSubs > 0,
        assignmentState,
        assignedFinderFirstName: ownerName ? ownerName.split(' ')[0] : null,
        claimedAt: hasValidLock ? o.claimedAt : null,
        claimExpiresAt: hasValidLock && !isUnderClientReview ? o.claimExpiresAt : null,
        remainingHours,
        wasRejectedByClient,
        createdAt: o.createdAt,
      };
    });

    // Sort: ASSIGNED_TO_ME first, then AVAILABLE, then ASSIGNED_TO_OTHER
    const orderRank = { ASSIGNED_TO_ME: 0, AVAILABLE: 1, ASSIGNED_TO_OTHER: 2 };
    sanitizedOrders.sort((a, b) => {
      const ra = orderRank[a.assignmentState] ?? 1;
      const rb = orderRank[b.assignmentState] ?? 1;
      if (ra !== rb) return ra - rb;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    const myActiveClaimsCount = sanitizedOrders.filter(
      (o) => o.assignmentState === 'ASSIGNED_TO_ME'
    ).length;

    return {
      finder: {
        _id: finder._id,
        fullName: finder.fullName,
        phoneNumber: finder.phoneNumber,
        currentArea: finder.currentArea,
        preferredWorkingAreas: finder.preferredWorkingAreas,
        myActiveClaimsCount,
        maxActiveClaims: MAX_ACTIVE_CLAIMS_PER_FINDER,
      },
      orders: sanitizedOrders,
    };
  }

  /**
   * Exclusive 48-Hour Lock: Finder claims an available order (atomic race-free lock!)
   */
  async claimOrderForFinder(orderId, finderPhone) {
    const finder = await this.requireApprovedFinder(finderPhone);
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
    order.noResponseAlertSentAt = null;
    order.assignedAgent = '';
    order.status = 'PAID_ACTIVE';
    await order.save();

    return { orderId: order._id, released: true };
  }

  /**
   * Approved Home Finder: Submit a matching house + video for an active order
   * Enforces Exclusive 48h Lock: ONLY the assigned Finder can submit!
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
      (!order.claimExpiresAt || new Date(order.claimExpiresAt).getTime() > now.getTime());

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
      if (s.status === 'DEAL_CONFIRMED') {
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
   * Client: View all Finder-submitted houses & videos for their 1,000 TK order
   * Private vault (exact house no & landlord phone) is HIDDEN unless DEAL_CONFIRMED!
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
      status: { $in: ['SUBMITTED', 'DEAL_CONFIRMED'] },
    })
      .sort({ status: 1, createdAt: -1 })
      .lean();

    const offers = submissions.map((s) => {
      const unlocked = s.status === 'DEAL_CONFIRMED';
      return {
        _id: s._id,
        orderId: order._id,
        finderFirstName: (s.finderName || 'Home Finder').split(' ')[0],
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
        // Vault fields ONLY unlocked after Deal Confirmation!
        privateExactAddress: unlocked ? s.privateExactAddress : null,
        landlordName: unlocked ? s.landlordName : null,
        landlordPhone: unlocked ? s.landlordPhone : null,
        createdAt: s.createdAt,
        dealConfirmedAt: s.dealConfirmedAt,
      };
    });

    const now = new Date();
    const hasAssignedFinder =
      Boolean(order.claimedByFinder) &&
      (!order.claimExpiresAt || new Date(order.claimExpiresAt).getTime() > now.getTime());
    const remainingHours =
      hasAssignedFinder && order.claimExpiresAt
        ? Math.ceil(Math.max(0, new Date(order.claimExpiresAt).getTime() - now.getTime()) / (60 * 60 * 1000))
        : 0;

    return {
      order: {
        _id: order._id,
        targetArea: order.targetArea,
        budgetMax: order.budgetMax,
        status: order.status,
        hasAssignedFinder,
        assignedFinderFirstName: hasAssignedFinder
          ? (order.claimedByName || order.assignedAgent || 'Home Finder').split(' ')[0]
          : null,
        remainingHours,
      },
      offers,
    };
  }

  /**
   * Client: Reject current Finder's shown house(s) & automatically unlock the order for another Finder!
   */
  async rejectFinderByClient(orderId, clientPhone) {
    const order = await HouseHunterRequest.findById(orderId);
    if (!order) {
      const err = new Error('অর্ডারটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    if (clientPhone && !isSamePhone(order.phone, clientPhone)) {
      const err = new Error('এই অর্ডার পরিবর্তন করার অনুমতি আপনার নেই');
      err.statusCode = 403;
      throw err;
    }

    if (order.status === 'COMPLETED') {
      const err = new Error('ডিল ইতিমধ্যে কনফার্ম সম্পন্ন হয়ে গেছে');
      err.statusCode = 400;
      throw err;
    }

    // Mark current open submissions on this order as REJECTED so another Finder starts fresh
    await HouseFinderSubmission.updateMany(
      { orderRequest: order._id, status: 'SUBMITTED' },
      { $set: { status: 'REJECTED', payoutStatus: 'CANCELLED' } }
    );

    if (order.claimedByPhone) {
      const already = (order.rejectedFinderPhones || []).some((p) =>
        isSamePhone(p, order.claimedByPhone)
      );
      if (!already) {
        order.rejectedFinderPhones = [...(order.rejectedFinderPhones || []), order.claimedByPhone];
      }
    }

    order.claimedByFinder = null;
    order.claimedByName = '';
    order.claimedByPhone = '';
    order.claimedAt = null;
    order.claimExpiresAt = null;
    order.finderFirstResponseAt = null;
    order.noResponseAlertSentAt = null;
    order.assignedAgent = '';
    order.status = 'PAID_ACTIVE';
    await order.save();

    return { orderId: order._id, unlockedForNextFinder: true };
  }

  /**
   * Client: Confirm Deal on a submitted house (100% AUTOMATED COMPLETION + 500 TK Finder Credit!)
   * Guarantees ONLY 1 deal can ever be confirmed per order.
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
      const err = new Error('এই ডিল কনফার্ম করার অনুমতি আপনার নেই');
      err.statusCode = 403;
      throw err;
    }

    if (submission.status === 'ADMIN_HIDDEN' || submission.status === 'REJECTED') {
      const err = new Error('এই বাসাটি বর্তমানে কনফার্ম করার জন্য উপলব্ধ নয়');
      err.statusCode = 400;
      throw err;
    }

    if (order.status === 'COMPLETED' && submission.status !== 'DEAL_CONFIRMED') {
      const err = new Error('এই অর্ডারের জন্য ইতিমধ্যে অন্য একটি বাসা কনফার্ম করা হয়েছে');
      err.statusCode = 400;
      throw err;
    }

    if (submission.status !== 'DEAL_CONFIRMED') {
      submission.status = 'DEAL_CONFIRMED';
      submission.dealConfirmedAt = new Date();
      submission.payoutStatus = 'PENDING_PAYOUT';
      submission.finderRewardAmount = 500;
      await submission.save();

      // Close any sibling open submissions on the same order
      await HouseFinderSubmission.updateMany(
        { orderRequest: order._id, _id: { $ne: submission._id }, status: 'SUBMITTED' },
        { $set: { status: 'REJECTED', payoutStatus: 'CANCELLED' } }
      );

      order.status = 'COMPLETED';
      order.assignedAgent = submission.finderName;
      await order.save();

      await OrderChatMessage.create({
        submission: submission._id,
        orderRequest: order._id,
        finderPhone: submission.finderPhone,
        senderRole: 'ADMIN',
        senderName: 'BasaBondhu সিস্টেম',
        text: '🎉 ডিল কনফার্ম সম্পন্ন হয়েছে! ক্লায়েন্টের জন্য বাসার পূর্ণ ঠিকানা ও বাড়ির মালিকের নম্বর আনলক করা হয়েছে এবং Home Finder-এর ৫০০ ৳ পারিশ্রমিক অনুমোদনের তালিকায় যুক্ত হয়েছে।',
        isBlocked: false,
      });

      // Notify Finder that client confirmed the deal & 500 TK earned!
      notifyUserByPhone(submission.finderPhone, {
        title: '🎉 অভিনন্দন! ক্লায়েন্ট বাসা পছন্দ করে ডিল কনফার্ম করেছেন!',
        body: `${submission.publicArea} অর্ডারটি সফল হয়েছে — আপনার অ্যাকাউন্টে ৫০০ ৳ পারিশ্রমিক যুক্ত হয়েছে।`,
        data: {
          type: 'HOUSE_FINDER_DEAL_CONFIRMED',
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

  async adminGetAllSubmissions({ status, payoutStatus } = {}) {
    const filter = {};
    if (status && status !== 'all') filter.status = status;
    if (payoutStatus && payoutStatus !== 'all') filter.payoutStatus = payoutStatus;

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

    return {
      stats: {
        totalSubmissions: submissions.length,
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
    order.noResponseAlertSentAt = null;
    order.assignedAgent = '';
    if (order.status === 'HOUSES_SHOWN') {
      order.status = 'PAID_ACTIVE';
    }
    await order.save();
    return { orderId: order._id, unlocked: true };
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
