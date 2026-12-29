const HouseHunterRequest = require('./houseHunter.model');
const HouseFinderSubmission = require('../houseFinder/houseFinderSubmission.model');

class HouseHunterService {
  /**
   * Submit a new House Hunter request (from User Mobile App)
   */
  async submitRequest(data, user = null) {
    const cleanPhone = String(data.phone || '').replace(/[^\d]/g, '');
    if (!cleanPhone || cleanPhone.length < 11) {
      const err = new Error('সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন');
      err.statusCode = 400;
      throw err;
    }

    // Format target areas (support both array and legacy single string)
    let targetAreas = [];
    if (Array.isArray(data.targetAreas) && data.targetAreas.length > 0) {
      targetAreas = data.targetAreas.map((a) => String(a).trim()).filter(Boolean);
    } else if (data.targetArea || data.area) {
      targetAreas = [String(data.targetArea || data.area).trim()];
    }

    let targetSubAreas = [];
    if (Array.isArray(data.targetSubAreas) && data.targetSubAreas.length > 0) {
      targetSubAreas = data.targetSubAreas.map((s) => String(s).trim()).filter(Boolean);
    } else if (data.targetSubArea || data.subArea) {
      targetSubAreas = [String(data.targetSubArea || data.subArea).trim()];
    }

    const hasPayment = Boolean(data.senderPhone || data.paymentTrxId || data.trxId || data.status === 'PAID_ACTIVE');
    const paymentTrxId = String(data.paymentTrxId || data.trxId || data.senderPhone || '').trim();

    const payload = {
      name: (data.name || 'ব্যবহারকারী').trim(),
      phone: cleanPhone,
      targetArea: targetAreas.length > 0 ? targetAreas.join(', ') : 'ঢাকা',
      targetAreas,
      targetSubArea: targetSubAreas.length > 0 ? targetSubAreas.join(', ') : '',
      targetSubAreas,
      customLocationNote: (data.customLocationNote || data.detailedAddress || '').trim(),
      occupantsCount: Math.max(1, parseInt(data.occupantsCount, 10) || 1),
      budgetMin: Number(data.budgetMin) || 0,
      budgetMax: Number(data.budgetMax) || 15000,
      tenantType: data.tenantType || 'Family',
      bedrooms: Number(data.bedrooms) || 2,
      bathrooms: Number(data.bathrooms) || 2,
      desiredMoveDate: (data.desiredMoveDate || 'চলতি মাস থেকে').trim(),
      specialRequirements: (data.specialRequirements || data.notes || '').trim(),
      feeAmount: 1000,
      status: hasPayment ? 'PAID_ACTIVE' : (data.status || 'PENDING'),
      paymentTrxId: hasPayment ? paymentTrxId : '',
      paidAt: hasPayment ? new Date() : null,
      serviceDeadlineAt: hasPayment ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) : null,
      user: user?._id || user?.id || null,
      sourcePlatform: data.sourcePlatform === 'web' ? 'web' : 'app',
    };

    const doc = await HouseHunterRequest.create(payload);
    return doc;
  }

  /**
   * Submit payment for a House Hunter request
   */
  async submitPayment(requestId, paymentData, user = null) {
    const doc = await HouseHunterRequest.findById(requestId);
    if (!doc) {
      const err = new Error('অনুরোধটি খুঁজে পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const senderPhone = String(paymentData.senderPhone || paymentData.phone || '').trim();
    const trxId = String(paymentData.trxId || paymentData.paymentTrxId || '').trim();

    doc.paymentTrxId = trxId || senderPhone;
    doc.status = 'PAID_ACTIVE';
    doc.paidAt = new Date();
    if (!doc.serviceDeadlineAt) {
      doc.serviceDeadlineAt = new Date(doc.paidAt.getTime() + 7 * 24 * 60 * 60 * 1000);
    }
    if (user && !doc.user) {
      doc.user = user._id || user.id;
    }
    await doc.save();

    return doc;
  }

  /**
   * Get user's own requests (enriched with live offersCount & active Finder lock info for 1-tap UX!)
   */
  async getMyRequests(phone, userId = null) {
    const query = {};
    const conditions = [];

    if (userId) {
      conditions.push({ user: userId });
    }
    if (phone) {
      const cleanPhone = String(phone).replace(/[^\d]/g, '');
      if (cleanPhone.length >= 10) {
        const l10 = cleanPhone.slice(-10);
        conditions.push({ phone: new RegExp(`${l10}$`) });
      } else if (cleanPhone) {
        conditions.push({ phone: cleanPhone });
      }
    }

    if (!conditions.length) {
      return [];
    }

    query.$or = conditions;
    const requests = await HouseHunterRequest.find(query).sort({ createdAt: -1 }).lean();
    if (!requests.length) return [];

    const orderIds = requests.map((r) => r._id);
    const offerAgg = await HouseFinderSubmission.aggregate([
      {
        $match: {
          orderRequest: { $in: orderIds },
          status: { $in: ['SUBMITTED', 'CLIENT_APPROVED', 'DEAL_CONFIRMED'] },
        },
      },
      { $group: { _id: '$orderRequest', count: { $sum: 1 } } },
    ]);
    const offersByOrder = {};
    for (const row of offerAgg) {
      offersByOrder[String(row._id)] = row.count;
    }

    const now = Date.now();
    return requests.map((r) => {
      const hasAssignedFinder =
        Boolean(r.claimedByFinder) &&
        (r.needsAdminTimeDecision === true ||
          !r.claimExpiresAt ||
          new Date(r.claimExpiresAt).getTime() > now);
      const finderName = hasAssignedFinder
        ? (r.claimedByName || r.assignedAgent || 'আমাদের টিম').split(' ')[0]
        : (r.assignedAgent ? String(r.assignedAgent).split(' ')[0] : null);

      // IMPORTANT: Never expose Finder's internal 48h/96h timer (claimExpiresAt / remainingHours) to Customer!
      return {
        ...r,
        claimExpiresAt: undefined,
        claimedByPhone: undefined,
        finderExtensionHistory: undefined,
        offersCount: offersByOrder[String(r._id)] || 0,
        hasAssignedFinder,
        assignedFinderFirstName: finderName,
      };
    });
  }

  /**
   * Admin: Get all requests with filters & pagination
   */
  async getAllRequestsAdmin({ page = 1, limit = 20, status = '', search = '' } = {}) {
    try {
      const houseFinderOrderService = require('../houseFinder/houseFinderOrder.service');
      await houseFinderOrderService.checkFinderTimersAndAlerts();
    } catch (_) {}

    const now = new Date();
    const sixHoursAgo = new Date(now.getTime() - 6 * 60 * 60 * 1000);
    const noResponseFilter = {
      status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] },
      claimedByFinder: { $ne: null },
      claimedAt: { $lte: sixHoursAgo },
      finderFirstResponseAt: null,
      $or: [{ claimExpiresAt: null }, { claimExpiresAt: { $gt: now } }],
    };

    const query = {};

    if (status === 'NO_RESPONSE_6H') {
      query.status = noResponseFilter.status;
      query.claimedByFinder = noResponseFilter.claimedByFinder;
      query.claimedAt = noResponseFilter.claimedAt;
      query.finderFirstResponseAt = null;
      query.$and = query.$and || [];
      query.$and.push({ $or: noResponseFilter.$or });
    } else if (status === 'NEEDS_TIME_DECISION') {
      query.status = { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] };
      query.needsAdminTimeDecision = true;
    } else if (status && status !== 'all') {
      query.status = status;
    }

    if (search && search.trim()) {
      const term = search.trim();
      const or = [
        { name: { $regex: term, $options: 'i' } },
        { phone: { $regex: term, $options: 'i' } },
        { targetArea: { $regex: term, $options: 'i' } },
        { targetSubArea: { $regex: term, $options: 'i' } },
        { customLocationNote: { $regex: term, $options: 'i' } },
        { assignedAgent: { $regex: term, $options: 'i' } },
        { claimedByName: { $regex: term, $options: 'i' } },
        { claimedByPhone: { $regex: term, $options: 'i' } },
      ];
      query.$and = query.$and || [];
      query.$and.push({ $or: or });
    }

    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.max(1, parseInt(limit));
    const skip = (pageNum - 1) * limitNum;

    const [total, rawRequests, noResponseCount, needsTimeDecisionCount, clientApprovedCount] =
      await Promise.all([
        HouseHunterRequest.countDocuments(query),
        HouseHunterRequest.find(query)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limitNum)
          .lean(),
        HouseHunterRequest.countDocuments(noResponseFilter),
        HouseHunterRequest.countDocuments({
          status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] },
          needsAdminTimeDecision: true,
        }),
        HouseHunterRequest.countDocuments({ status: 'CLIENT_APPROVED' }),
      ]);

    const requests = rawRequests.map((r) => {
      const isLocked =
        Boolean(r.claimedByFinder) &&
        (r.needsAdminTimeDecision === true ||
          !r.claimExpiresAt ||
          new Date(r.claimExpiresAt).getTime() > now.getTime());
      const lockElapsedHours =
        isLocked && r.claimedAt
          ? Math.floor(Math.max(0, now.getTime() - new Date(r.claimedAt).getTime()) / (60 * 60 * 1000))
          : 0;
      const finderRemainingHours =
        isLocked && r.claimExpiresAt
          ? Math.ceil(Math.max(0, new Date(r.claimExpiresAt).getTime() - now.getTime()) / (60 * 60 * 1000))
          : 0;
      const isNoResponseOver6h =
        isLocked &&
        ['PAID_ACTIVE', 'HOUSES_SHOWN'].includes(r.status) &&
        !r.finderFirstResponseAt &&
        Boolean(r.claimedAt) &&
        new Date(r.claimedAt).getTime() <= sixHoursAgo.getTime();

      const deadlineDate = r.serviceDeadlineAt
        ? new Date(r.serviceDeadlineAt)
        : r.paidAt
          ? new Date(new Date(r.paidAt).getTime() + 7 * 24 * 60 * 60 * 1000)
          : null;
      const clientDaysRemaining = deadlineDate
        ? Math.ceil((deadlineDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
        : null;
      const clientDeadlineExpired =
        deadlineDate != null &&
        ['PAID_ACTIVE', 'HOUSES_SHOWN'].includes(r.status) &&
        deadlineDate.getTime() <= now.getTime();

      return {
        ...r,
        isLocked,
        lockElapsedHours,
        finderRemainingHours,
        isNoResponseOver6h,
        effectiveDeadlineAt: deadlineDate,
        clientDaysRemaining,
        clientDeadlineExpired,
      };
    });

    return {
      requests,
      noResponseCount,
      needsTimeDecisionCount,
      clientApprovedCount,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum) || 1,
      },
    };
  }

  /**
   * Admin: Update status / notes / agent
   */
  async updateRequestAdmin(id, updates) {
    const doc = await HouseHunterRequest.findById(id);
    if (!doc) {
      const err = new Error('অনুরোধটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const updatable = [
      'status',
      'assignedAgent',
      'adminNotes',
      'paymentTrxId',
      'specialRequirements',
      'budgetMin',
      'budgetMax',
      'bedrooms',
      'bathrooms',
      'desiredMoveDate',
    ];

    const previousStatus = doc.status;

    updatable.forEach((f) => {
      if (updates[f] !== undefined) {
        doc[f] = updates[f];
      }
    });

    if (updates.status === 'PAID_ACTIVE' && !doc.paidAt) {
      doc.paidAt = new Date();
    }

    await doc.save();

    // If Admin marks an order COMPLETED directly from the Order card dropdown,
    // also verify & credit the matching Finder submission (PENDING_PAYOUT) so earnings never desync.
    if (updates.status === 'COMPLETED' && previousStatus !== 'COMPLETED') {
      const targetSub =
        (await HouseFinderSubmission.findOne({
          orderRequest: doc._id,
          status: 'CLIENT_APPROVED',
        }).sort({ createdAt: -1 })) ||
        (await HouseFinderSubmission.findOne({
          orderRequest: doc._id,
          status: 'SUBMITTED',
        }).sort({ createdAt: -1 }));

      if (targetSub) {
        const houseFinderOrderService = require('../houseFinder/houseFinderOrder.service');
        await houseFinderOrderService.adminVerifyApprovedDeal(targetSub._id, {
          verified: true,
          note: updates.adminNotes || 'অর্ডার থেকে ভেরিফায়েড ও সম্পন্ন',
        });
        return HouseHunterRequest.findById(doc._id);
      }
    }

    return doc;
  }

  /**
   * Admin: Delete request
   */
  async deleteRequestAdmin(id) {
    const doc = await HouseHunterRequest.findByIdAndDelete(id);
    if (!doc) {
      const err = new Error('অনুরোধটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }
    return { success: true, message: 'অনুরোধটি মুছে ফেলা হয়েছে' };
  }

  /**
   * Submit payment verification for House Hunter (Automated SMS matching like 50 Tk subscription)
   */
  async submitPaymentVerification(data, user = null) {
    const paymentService = require('../payment/payment.service');
    const IncomingSms = require('../payment/incomingSms.model');
    const PendingVerification = require('../payment/pendingVerification.model');

    const cleanPhone = paymentService.normalizePhoneNumber(data.senderPhone || data.phone);
    if (!cleanPhone || cleanPhone.length !== 11 || !cleanPhone.startsWith('01')) {
      const err = new Error('সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)');
      err.statusCode = 400;
      throw err;
    }

    const monthYear = paymentService.getCurrentMonthYear();
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // 1. Check if an unclaimed SMS >= 950 Tk arrived in the last 24 hours
    const query = {
      senderNumber: cleanPhone,
      isClaimed: false,
      amount: { $gte: 950 },
      receivedAt: { $gte: twentyFourHoursAgo },
    };

    if (data.trxId && String(data.trxId).trim()) {
      query.$or = [
        { senderNumber: cleanPhone },
        { trxId: String(data.trxId).trim() },
      ];
      delete query.senderNumber;
    }

    const unclaimedSms = await IncomingSms.findOne(query).sort({ receivedAt: -1 });

    if (unclaimedSms) {
      // Instant Match!
      let doc = null;
      if (data.requestId) {
        doc = await HouseHunterRequest.findById(data.requestId);
        if (doc) {
          doc.status = 'PAID_ACTIVE';
          doc.paymentTrxId = unclaimedSms.trxId || cleanPhone;
          doc.paidAt = new Date();
          await doc.save();
        }
      } else if (data.requestData) {
        doc = await this.submitRequest({
          ...data.requestData,
          status: 'PAID_ACTIVE',
          paymentTrxId: unclaimedSms.trxId || cleanPhone,
          senderPhone: cleanPhone,
        }, user);
      }

      unclaimedSms.isClaimed = true;
      unclaimedSms.claimedAt = new Date();
      if (doc?.user) unclaimedSms.claimedByUserId = doc.user;
      await unclaimedSms.save();

      return {
        matched: true,
        waiting: false,
        message: '১,০০০ টাকা পেমেন্ট নিশ্চিত হয়েছে এবং আপনার বুকিং সক্রিয় হয়েছে!',
        request: doc,
      };
    }

    // 2. Not matched yet -> queue into PendingVerification for live matching!
    await PendingVerification.findOneAndUpdate(
      { phoneNumber: cleanPhone, type: 'HOUSE_HUNTER' },
      {
        monthYear,
        type: 'HOUSE_HUNTER',
        status: 'WAITING',
        houseHunterData: data.requestData || null,
        houseHunterRequestId: data.requestId || null,
        matchedUserId: user?._id || user?.id || null,
        createdAt: new Date(),
      },
      { upsert: true, new: true }
    );

    return {
      matched: false,
      waiting: true,
      phoneNumber: cleanPhone,
      pollIntervalMs: 4000,
      message: 'পেমেন্ট ভেরিফাই করা হচ্ছে... বিকাশ/নগদ নেটওয়ার্কের কারণে ২০-৬০ সেকেন্ড সময় লাগতে পারে। পেজটিতে অপেক্ষা করুন।',
    };
  }

  /**
   * Poll verification status for House Hunter
   */
  async checkPaymentVerificationStatus(phoneNumber, user = null) {
    const paymentService = require('../payment/payment.service');
    const IncomingSms = require('../payment/incomingSms.model');
    const PendingVerification = require('../payment/pendingVerification.model');

    const cleanPhone = paymentService.normalizePhoneNumber(phoneNumber);
    if (!cleanPhone) {
      const err = new Error('ফোন নম্বর প্রয়োজন');
      err.statusCode = 400;
      throw err;
    }

    const pending = await PendingVerification.findOne({
      phoneNumber: cleanPhone,
      type: 'HOUSE_HUNTER',
    }).sort({ createdAt: -1 });

    if (pending && pending.status === 'MATCHED') {
      const doc = pending.houseHunterRequestId
        ? await HouseHunterRequest.findById(pending.houseHunterRequestId)
        : null;

      return {
        matched: true,
        waiting: false,
        message: '১,০০০ টাকা পেমেন্ট নিশ্চিত হয়েছে!',
        request: doc,
      };
    }

    // Safeguard check on IncomingSms in case SMS arrived during polling
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const unclaimedSms = await IncomingSms.findOne({
      senderNumber: cleanPhone,
      isClaimed: false,
      amount: { $gte: 950 },
      receivedAt: { $gte: twentyFourHoursAgo },
    }).sort({ receivedAt: -1 });

    if (unclaimedSms) {
      let doc = null;
      if (pending?.houseHunterRequestId) {
        doc = await HouseHunterRequest.findById(pending.houseHunterRequestId);
        if (doc) {
          doc.status = 'PAID_ACTIVE';
          doc.paymentTrxId = unclaimedSms.trxId || cleanPhone;
          doc.paidAt = new Date();
          await doc.save();
        }
      } else if (pending?.houseHunterData) {
        doc = await this.submitRequest({
          ...pending.houseHunterData,
          status: 'PAID_ACTIVE',
          paymentTrxId: unclaimedSms.trxId || cleanPhone,
          senderPhone: cleanPhone,
        }, user || (pending.matchedUserId ? { _id: pending.matchedUserId } : null));
      }

      unclaimedSms.isClaimed = true;
      unclaimedSms.claimedAt = new Date();
      if (doc?.user) unclaimedSms.claimedByUserId = doc.user;
      await unclaimedSms.save();

      if (pending) {
        pending.status = 'MATCHED';
        pending.matchedSmsId = unclaimedSms._id;
        if (doc) pending.houseHunterRequestId = doc._id;
        await pending.save();
      }

      return {
        matched: true,
        waiting: false,
        message: '১,০০০ টাকা পেমেন্ট নিশ্চিত হয়েছে!',
        request: doc,
      };
    }

    return {
      matched: false,
      waiting: true,
      phoneNumber: cleanPhone,
      message: 'পেমেন্ট ভেরিফাই করা হচ্ছে... অপেক্ষা করুন।',
    };
  }
}

module.exports = new HouseHunterService();

