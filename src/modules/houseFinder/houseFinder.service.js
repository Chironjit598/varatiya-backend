const HouseFinderApplication = require('./houseFinderApplication.model');

class HouseFinderService {
  /**
   * Submit new House Finder application
   */
  async createApplication(data) {
    // Check if phone number already applied recently
    const existing = await HouseFinderApplication.findOne({
      phoneNumber: data.phoneNumber,
      status: { $in: ['pending', 'contacted'] },
    });

    if (existing) {
      const error = new Error('এই মোবাইল নম্বর দিয়ে ইতোমধ্যেই একটি আবেদন প্রক্রিয়াধীন রয়েছে। আমাদের টিম শীঘ্রই যোগাযোগ করবে।');
      error.statusCode = 400;
      throw error;
    }

    const application = await HouseFinderApplication.create(data);
    return application;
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

    const [applications, total] = await Promise.all([
      HouseFinderApplication.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      HouseFinderApplication.countDocuments(filter),
    ]);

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
    const [total, pending, contacted, approved, rejected] = await Promise.all([
      HouseFinderApplication.countDocuments(),
      HouseFinderApplication.countDocuments({ status: 'pending' }),
      HouseFinderApplication.countDocuments({ status: 'contacted' }),
      HouseFinderApplication.countDocuments({ status: 'approved' }),
      HouseFinderApplication.countDocuments({ status: 'rejected' }),
    ]);

    return { total, pending, contacted, approved, rejected };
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
