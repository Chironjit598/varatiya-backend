const HouseFinderApplication = require('./houseFinderApplication.model');
const HouseHunterRequest = require('../houseHunter/houseHunter.model');
const User = require('../auth/user.model');

class HouseFinderService {
  /**
   * Submit new House Finder application
   */
  async createApplication(data) {
    // Check if phone number already has an active/approved application
    const existing = await HouseFinderApplication.findOne({
      phoneNumber: data.phoneNumber,
      status: { $in: ['pending', 'contacted', 'approved'] },
    });

    if (existing) {
      const error = new Error(
        existing.status === 'approved'
          ? 'এই মোবাইল নম্বর দিয়ে আপনি ইতোমধ্যেই অনুমোদিত Home Finder হিসেবে যুক্ত আছেন।'
          : 'এই মোবাইল নম্বর দিয়ে ইতোমধ্যেই একটি আবেদন প্রক্রিয়াধীন রয়েছে। আমাদের টিম শীঘ্রই যোগাযোগ করবে।'
      );
      error.statusCode = 400;
      throw error;
    }

    const application = await HouseFinderApplication.create(data);
    return application;
  }

  /**
   * Public: Check applicant's latest application status by phoneNumber or application ID
   * (Never exposes sensitive NID photos)
   */
  async getPublicStatus({ phone, id }) {
    let app = null;

    if (id && /^[a-fA-F0-9]{24}$/.test(String(id).trim())) {
      app = await HouseFinderApplication.findById(String(id).trim()).lean();
    }

    if (!app && phone && String(phone).trim()) {
      const digits = String(phone).replace(/\D/g, '');
      const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
      const phoneCandidates = [];
      if (digits.length === 11) phoneCandidates.push(digits);
      if (last10.length === 10) phoneCandidates.push(`0${last10}`);

      app = await HouseFinderApplication.findOne({
        $or: [
          { phoneNumber: { $in: phoneCandidates } },
          ...(last10.length === 10 ? [{ phoneNumber: new RegExp(`${last10}$`) }] : []),
        ],
      })
        .sort({ createdAt: -1 })
        .lean();
    }

    if (!app) {
      return null;
    }

    return {
      _id: app._id,
      fullName: app.fullName,
      phoneNumber: app.phoneNumber,
      currentArea: app.currentArea,
      preferredWorkingAreas: app.preferredWorkingAreas || '',
      profession: app.profession,
      workingDays: app.workingDays,
      dailyHours: app.dailyHours,
      paymentMethod: app.paymentMethod,
      paymentNumber: app.paymentNumber,
      status: app.status,
      needsNidResubmission: app.status === 'approved' && Boolean(app.needsNidResubmission),
      nidResubmittedAt: app.nidResubmittedAt || null,
      adminNotes: app.adminNotes || '',
      contactedAt: app.contactedAt || null,
      reviewedAt: app.reviewedAt || null,
      createdAt: app.createdAt,
      updatedAt: app.updatedAt,
    };
  }

  /**
   * Get applications for admin with pagination, filtering & search
   */
  async getAllApplications({ status, area, profession, search, page = 1, limit = 20 }) {
    const filter = {};

    if (status && status !== 'all') {
      filter.status = status;
    }

    if (area && area !== 'all') {
      filter.currentArea = { $regex: area, $options: 'i' };
    }

    if (profession && profession !== 'all') {
      filter.profession = profession;
    }

    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim(), 'i');
      filter.$or = [
        { fullName: searchRegex },
        { phoneNumber: searchRegex },
        { nidNumber: searchRegex },
        { currentArea: searchRegex },
        { preferredWorkingAreas: searchRegex },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [applicationsRaw, total] = await Promise.all([
      HouseFinderApplication.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      HouseFinderApplication.countDocuments(filter),
    ]);

    const appIds = applicationsRaw.map((a) => a._id);
    const now = new Date();
    const l10Set = Array.from(
      new Set(
        applicationsRaw
          .map((a) => String(a.phoneNumber || '').replace(/\D/g, '').slice(-10))
          .filter((l10) => l10.length === 10)
      )
    );
    const phoneRegexes = l10Set.map((l10) => new RegExp(`${l10}$`));

    const [activeAgg, matchedUsers] = await Promise.all([
      appIds.length
        ? HouseHunterRequest.aggregate([
            {
              $match: {
                status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] },
                claimedByFinder: { $in: appIds },
                $or: [{ claimExpiresAt: null }, { claimExpiresAt: { $gt: now } }],
              },
            },
            { $group: { _id: '$claimedByFinder', count: { $sum: 1 } } },
          ])
        : [],
      phoneRegexes.length
        ? User.find({ phoneNumber: { $in: phoneRegexes } })
            .select('phoneNumber')
            .lean()
        : [],
    ]);

    const activeMap = {};
    for (const row of activeAgg) {
      activeMap[String(row._id)] = row.count;
    }

    const userPhoneL10Set = new Set(
      matchedUsers
        .map((u) => String(u.phoneNumber || '').replace(/\D/g, '').slice(-10))
        .filter((l10) => l10.length === 10)
    );

    const applications = applicationsRaw.map((a) => {
      const l10 = String(a.phoneNumber || '').replace(/\D/g, '').slice(-10);
      return {
        ...a,
        activeOrdersCount: activeMap[String(a._id)] || 0,
        hasAppAccount: l10.length === 10 && userPhoneL10Set.has(l10),
      };
    });

    return {
      applications,
      pagination: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / Number(limit)),
      },
    };
  }

  /**
   * Get application stats for dashboard KPIs
   */
  async getStats() {
    const now = new Date();
    const [total, pending, contacted, approved, rejected, activeFinderIds] = await Promise.all([
      HouseFinderApplication.countDocuments(),
      HouseFinderApplication.countDocuments({ status: 'pending' }),
      HouseFinderApplication.countDocuments({ status: 'contacted' }),
      HouseFinderApplication.countDocuments({ status: 'approved' }),
      HouseFinderApplication.countDocuments({ status: 'rejected' }),
      HouseHunterRequest.distinct('claimedByFinder', {
        status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN'] },
        claimedByFinder: { $ne: null },
        $or: [{ claimExpiresAt: null }, { claimExpiresAt: { $gt: now } }],
      }),
    ]);

    return {
      total,
      pending,
      contacted,
      approved,
      rejected,
      activeWorking: activeFinderIds.length,
    };
  }

  /**
   * Get single application by ID
   */
  async getApplicationById(id) {
    const app = await HouseFinderApplication.findById(id);
    if (!app) {
      const error = new Error('আবেদনটি পাওয়া যায়নি');
      error.statusCode = 404;
      throw error;
    }
    return app;
  }

  /**
   * Update application status & notes
   */
  async updateStatus(id, { status, adminNotes }, adminUser = null) {
    const app = await HouseFinderApplication.findById(id);
    if (!app) {
      const error = new Error('আবেদনটি পাওয়া যায়নি');
      error.statusCode = 404;
      throw error;
    }

    if (status) {
      app.status = status;
      if (status === 'contacted' && !app.contactedAt) {
        app.contactedAt = new Date();
      }
      app.reviewedAt = new Date();
      if (adminUser) {
        app.reviewedBy = adminUser._id || adminUser.id;
      }
    }

    if (adminNotes !== undefined) {
      app.adminNotes = adminNotes;
    }

    await app.save();
    return app;
  }

  /**
   * Re-submit NID front & back photos (for previously lost /uploads files)
   */
  async resubmitNid({ phone, applicationId, nidFrontPhoto, nidBackPhoto }) {
    let app = null;

    if (applicationId && /^[a-fA-F0-9]{24}$/.test(String(applicationId).trim())) {
      app = await HouseFinderApplication.findById(String(applicationId).trim());
    }

    if (!app && phone && String(phone).trim()) {
      const digits = String(phone).replace(/\D/g, '');
      const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
      if (last10.length === 10) {
        app =
          (await HouseFinderApplication.findOne({
            phoneNumber: new RegExp(`${last10}$`),
            status: 'approved',
          }).sort({ createdAt: -1 })) ||
          (await HouseFinderApplication.findOne({
            phoneNumber: new RegExp(`${last10}$`),
          }).sort({ createdAt: -1 }));
      }
    }

    if (!app) {
      const err = new Error('আপনার Home Finder আবেদনটি খুঁজে পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    app.nidFrontPhoto = nidFrontPhoto;
    app.nidBackPhoto = nidBackPhoto;
    app.needsNidResubmission = false;
    app.nidResubmittedAt = new Date();
    await app.save();

    return {
      _id: app._id,
      fullName: app.fullName,
      phoneNumber: app.phoneNumber,
      status: app.status,
      needsNidResubmission: false,
      nidResubmittedAt: app.nidResubmittedAt,
    };
  }

  /**
   * Delete application
   */
  async deleteApplication(id) {
    const app = await HouseFinderApplication.findByIdAndDelete(id);
    if (!app) {
      const error = new Error('আবেদনটি পাওয়া যায়নি');
      error.statusCode = 404;
      throw error;
    }
    return true;
  }
}

module.exports = new HouseFinderService();
