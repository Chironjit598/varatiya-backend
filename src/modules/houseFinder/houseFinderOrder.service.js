const HouseFinderApplication = require('./houseFinderApplication.model');
const HouseFinderSubmission = require('./houseFinderSubmission.model');
const OrderChatMessage = require('./orderChatMessage.model');
const HouseHunterRequest = require('../houseHunter/houseHunter.model');
const { checkMessageCompliance, evaluateChatMessageSmart } = require('./chatGuard.util');

function last10Digits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function isSamePhone(a, b) {
  const la = last10Digits(a);
  const lb = last10Digits(b);
  return la.length === 10 && la === lb;
}

class HouseFinderOrderService {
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
   * Approved Home Finder: List active Client 1,000 TK orders (Client phone HIDDEN!)
   */
  async getActiveOrdersForFinder(phone) {
    const finder = await this.requireApprovedFinder(phone);

    const activeOrders = await HouseHunterRequest.find({
      status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] },
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    const orderIds = activeOrders.map((o) => o._id);
    const mySubs = await HouseFinderSubmission.find({
      orderRequest: { $in: orderIds },
      finderPhone: finder.phoneNumber,
    })
      .select('orderRequest status')
      .lean();

    const mySubCountByOrder = {};
    for (const s of mySubs) {
      const key = String(s.orderRequest);
      mySubCountByOrder[key] = (mySubCountByOrder[key] || 0) + 1;
    }

    const totalSubAgg = await HouseFinderSubmission.aggregate([
      {
        $match: {
          orderRequest: { $in: orderIds },
          status: { $in: ['SUBMITTED', 'DEAL_CONFIRMED'] },
        },
      },
      { $group: { _id: '$orderRequest', count: { $sum: 1 } } },
    ]);
    const totalCountByOrder = {};
    for (const row of totalSubAgg) {
      totalCountByOrder[String(row._id)] = row.count;
    }

    const sanitizedOrders = activeOrders.map((o) => ({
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
      specialRequirements: o.specialRequirements || '',
      status: o.status,
      rewardAmount: 500,
      totalSubmissions: totalCountByOrder[String(o._id)] || 0,
      mySubmissionsCount: mySubCountByOrder[String(o._id)] || 0,
      createdAt: o.createdAt,
    }));

    return {
      finder: {
        _id: finder._id,
        fullName: finder.fullName,
        phoneNumber: finder.phoneNumber,
        currentArea: finder.currentArea,
        preferredWorkingAreas: finder.preferredWorkingAreas,
      },
      orders: sanitizedOrders,
    };
  }

  /**
   * Approved Home Finder: Submit a matching house + video for an active order
   * Automatically validates public fields against Anti-Bypass Guard and makes visible to Client!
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
    if (order.status === 'PAID_ACTIVE') {
      order.status = 'HOUSES_SHOWN';
      await order.save();
    }

    // Auto-create a helpful welcome system message in guarded chat
    await OrderChatMessage.create({
      submission: submission._id,
      orderRequest: order._id,
      senderRole: 'ADMIN',
      senderName: 'BasaBondhu সিস্টেম',
      text: 'নতুন বাসার ভিডিও জমা হয়েছে! আপনারা এখানে বাসার বিস্তারিত নিয়ে কথা বলতে পারবেন। নিরাপত্তার স্বার্থে মোবাইল নম্বর, WhatsApp বা সুনির্দিষ্ট বাসা নম্বর শেয়ার করা সম্পূর্ণ নিষিদ্ধ।',
      isBlocked: false,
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
        completedDeals,
        totalEarned,
        pendingPayout,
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

    return {
      order: {
        _id: order._id,
        targetArea: order.targetArea,
        budgetMax: order.budgetMax,
        status: order.status,
      },
      offers,
    };
  }

  /**
   * Client: Confirm Deal on a submitted house (100% AUTOMATED COMPLETION + 500 TK Finder Credit!)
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

    if (submission.status !== 'DEAL_CONFIRMED') {
      submission.status = 'DEAL_CONFIRMED';
      submission.dealConfirmedAt = new Date();
      submission.payoutStatus = 'PENDING_PAYOUT';
      submission.finderRewardAmount = 500;
      await submission.save();

      order.status = 'COMPLETED';
      order.assignedAgent = submission.finderName;
      await order.save();

      await OrderChatMessage.create({
        submission: submission._id,
        orderRequest: order._id,
        senderRole: 'ADMIN',
        senderName: 'BasaBondhu সিস্টেম',
        text: '🎉 ডিল কনফার্ম সম্পন্ন হয়েছে! ক্লায়েন্টের জন্য বাসার পূর্ণ ঠিকানা ও বাড়ির মালিকের নম্বর আনলক করা হয়েছে এবং Home Finder-এর ৫০০ ৳ পারিশ্রমিক অনুমোদনের তালিকায় যুক্ত হয়েছে।',
        isBlocked: false,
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
   * Guarded Chat: Fetch clean messages for a submission (Client or Finder)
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

    const messages = await OrderChatMessage.find({
      submission: submission._id,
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
   * Guarded Chat: Send message with strict Anti-Bypass compliance check!
   * Blocked attempts are NOT delivered, logged for Admin audit, and return rule explanation!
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

    // 1. Fetch last 5 messages (including any recent blocked attempts) for smart context + split-number detection
    const recentRaw = await OrderChatMessage.find({ submission: submission._id })
      .sort({ createdAt: -1 })
      .limit(5)
      .select('senderRole text isBlocked createdAt')
      .lean();
    const recentMessages = recentRaw.reverse();

    // 2. Run 3-Tier Smart Anti-Bypass Guard (Local Hard Block -> Suspicious Triage -> OpenAI gpt-4o-mini)
    const compliance = await evaluateChatMessageSmart(text, {
      recentMessages,
      senderRole: normalizedRole,
    });
    if (!compliance.allowed) {
      // Log blocked attempt for Admin Audit Dashboard (unless empty)
      if (compliance.violationType !== 'EMPTY') {
        await OrderChatMessage.create({
          submission: submission._id,
          orderRequest: order._id,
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

    // 3. Clean message -> save & deliver
    const saved = await OrderChatMessage.create({
      submission: submission._id,
      orderRequest: order._id,
      senderRole: normalizedRole,
      senderName,
      senderPhone,
      text: String(text).trim(),
      isBlocked: false,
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

    // Admin sees BOTH allowed messages AND blocked circumvention attempts!
    const messages = await OrderChatMessage.find({ submission: submission._id })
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
      senderRole: 'ADMIN',
      senderName: 'BasaBondhu এডমিন',
      text: String(text || '').trim(),
      isBlocked: false,
    });
    return msg;
  }

  async adminGetRecentViolations(limit = 50) {
    const violations = await OrderChatMessage.find({ isBlocked: true })
      .populate('submission', 'publicArea publicRoadInfo finderName finderPhone rentPrice')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    return violations;
  }
}

module.exports = new HouseFinderOrderService();
