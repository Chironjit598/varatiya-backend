const path = require('path');
const adminService = require('./admin.service');
const growthAdvisorService = require('../growthAdvisor/growthAdvisor.service');
const propertyService = require('../property/property.service');
const houseHunterService = require('../houseHunter/houseHunter.service');
const homeServiceService = require('../homeService/homeService.service');
const ApiResponse = require('../../utils/apiResponse');

class AdminController {
  /**
   * Serve HTML Dashboard Page
   * GET /admin or GET /admin/dashboard
   */
  async renderDashboard(req, res) {
    const htmlPath = path.resolve(__dirname, 'dashboard.html');
    return res.sendFile(htmlPath);
  }

  /**
   * API: Admin Login
   * POST /admin/api/login
   */
  async login(req, res, next) {
    try {
      const { phoneNumber, password } = req.body;
      const result = await adminService.adminLogin({ phoneNumber, password });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'এডমিন লগইন সফল হয়েছে',
        data: result,
      });
    } catch (error) {
      return ApiResponse.error(res, {
        statusCode: 401,
        message: error.message || 'এডমিন লগইন ব্যর্থ হয়েছে',
      });
    }
  }

  /**
   * API: Get comprehensive admin statistics
   * GET /admin/api/stats
   */
  async getStats(req, res, next) {
    try {
      const stats = await adminService.getDashboardStats();
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Admin stats loaded successfully',
        data: stats,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: User Management - List & Search
   * GET /admin/api/users
   */
  async getUsers(req, res, next) {
    try {
      const { search, filter, dateFilter, customDate, activityFilter, platformFilter, page, limit } = req.query;
      const result = await adminService.getAllUsers({
        search,
        filter,
        dateFilter,
        customDate,
        activityFilter,
        platformFilter,
        page,
        limit,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Users loaded successfully',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: User Management - Get properties viewed by a user
   * GET /admin/api/users/:id/viewed-properties
   */
  async getUserViewedProperties(req, res, next) {
    try {
      const { id } = req.params;
      const result = await adminService.getUserViewedProperties(id);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'User viewed properties loaded',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: User Management - Toggle Paid Status
   * POST /admin/api/users/:id/toggle-paid
   */
  async toggleUserPaid(req, res, next) {
    try {
      const { id } = req.params;
      const result = await adminService.toggleUserPaid(id);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: User Management - Reset Password
   * POST /admin/api/users/:id/reset-password
   */
  async resetUserPassword(req, res, next) {
    try {
      const { id } = req.params;
      const { newPassword } = req.body;
      const result = await adminService.resetUserPassword(id, newPassword || '123456');
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: User Management - Delete User
   * DELETE /admin/api/users/:id
   */
  async deleteUser(req, res, next) {
    try {
      const { id } = req.params;
      const result = await adminService.deleteUser(id);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Property Management - List & Search
   * GET /admin/api/properties
   */
  async getProperties(req, res, next) {
    try {
      const { search, filter, page, limit } = req.query;
      const result = await adminService.getAllProperties({ search, filter, page, limit });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Properties loaded successfully',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Property Management - Toggle Active / Hide
   * POST /admin/api/properties/:id/toggle-active
   */
  async togglePropertyActive(req, res, next) {
    try {
      const { id } = req.params;
      const result = await adminService.togglePropertyActive(id);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Property Management - Update Property
   * PUT /admin/api/properties/:id
   */
  async updateProperty(req, res, next) {
    try {
      const { id } = req.params;
      const result = await adminService.updateProperty(id, req.body);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'বিজ্ঞাপন সফলভাবে আপডেট করা হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Property Management - Delete Property
   * DELETE /admin/api/properties/:id
   */
  async deleteProperty(req, res, next) {
    try {
      const { id } = req.params;
      const result = await adminService.deleteProperty(id);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Reports Management - Get Reports
   * GET /admin/api/reports
   */
  async getReports(req, res, next) {
    try {
      const reports = await adminService.getReports();
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Reports loaded successfully',
        data: reports,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Reports Management - Resolve Report
   * POST /admin/api/reports/:id/resolve
   */
  async resolveReport(req, res, next) {
    try {
      const { id } = req.params;
      const { action } = req.body;
      const result = await adminService.resolveReport(id, action);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: App Configuration - Get
   * GET /admin/api/config
   */
  async getConfig(req, res, next) {
    try {
      const config = await adminService.getAppConfig();
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Config loaded',
        data: config,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: App Configuration - Update
   * POST /admin/api/config
   */
  async updateConfig(req, res, next) {
    try {
      const result = await adminService.updateAppConfig(req.body);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result.config,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Switch App Mode between Review and Live
   * POST /admin/api/mode?set=live (or set=review)
   */
  async setMode(req, res, next) {
    try {
      const targetMode = req.query.set || req.body?.mode;
      if (!targetMode) {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'Target mode is required (?set=live or ?set=review)',
        });
      }

      const updated = await adminService.setAppMode(targetMode);
      return ApiResponse.success(res, {
        statusCode: 200,
        message:
          updated === 'REVIEW'
            ? '✅ Google Review Mode সক্রিয়: পে-ওয়াল বন্ধ (সম্পূর্ণ ফ্রি)'
            : '⚡ Live Production Mode সক্রিয়: ৫০ টাকার পে-ওয়াল চালু',
        data: { mode: updated },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Manually approve / unlock a customer by phone number
   * POST /admin/api/approve-user
   */
  async approveUser(req, res, next) {
    try {
      const { phoneNumber } = req.body;
      if (!phoneNumber) {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'গ্রাহকের মোবাইল নম্বর প্রদান করুন',
        });
      }

      const result = await adminService.manualApproveUser(phoneNumber);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Save or Update CRM Lead details (notes, priority, follow-up, customLimit)
   * POST /admin/api/crm/lead
   */
  async saveCrmLead(req, res, next) {
    try {
      const result = await adminService.saveCrmLead(req.body);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result.lead,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Set or increase custom free view limit for user/device
   * POST /admin/api/users/:id/set-limit
   */
  async setUserLimit(req, res, next) {
    try {
      const { id } = req.params;
      const { limit } = req.body;
      const result = await adminService.setUserCustomLimit(id, limit);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Get CRM leads list
   * GET /admin/api/crm/leads
   */
  async getCrmLeads(req, res, next) {
    try {
      const { filter, page, limit } = req.query;
      const result = await adminService.getCrmLeads({ filter, page, limit });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'CRM leads loaded',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Get audience token count for push notification filter
   * GET /admin/api/notifications/audience-count
   */
  async getAudienceCount(req, res, next) {
    try {
      const { audience, phone } = req.query;
      const result = await adminService.getAudienceCount(audience, phone);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Audience count calculated',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Send Broadcast Push Notification
   * POST /admin/api/notifications/send-push
   */
  async sendPushNotification(req, res, next) {
    try {
      const { title, body, targetAudience, specificPhone } = req.body;
      const adminName = req.adminUser?.name || 'Admin';
      const result = await adminService.sendBroadcastPushNotification({
        title,
        body,
        targetAudience,
        specificPhone,
        adminName,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Get Push Notification History Logs
   * GET /admin/api/notifications/push-logs
   */
  async getPushLogs(req, res, next) {
    try {
      const { page, limit } = req.query;
      const result = await adminService.getPushLogs({ page, limit });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Push logs loaded',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }
  /**
   * API: Create a new property from admin panel
   * POST /admin/api/properties
   */
  async createProperty(req, res, next) {
    try {
      const adminUserId = req.admin.id;
      const adminUser = {
        _id: req.admin.id,
        name: req.admin.phoneNumber === '01306070598' ? 'Chironjit Chandra Roy (Admin)' : 'Minhas (Manager)',
        phoneNumber: req.admin.phoneNumber,
        role: req.admin.role,
      };
      const result = await propertyService.createProperty(adminUserId, adminUser, req.body);
      return ApiResponse.success(res, {
        statusCode: 201,
        message: `বিজ্ঞাপন সফলভাবে তৈরি হয়েছে! কোড: #${result.propertyCode}`,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Get comprehensive Bangladesh / Dhaka locations
   * GET /admin/api/locations
   */
  async getLocations(req, res, next) {
    try {
      const locations = require('../../config/bangladeshLocations.json');
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Locations loaded',
        data: locations,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: House Hunter - Get All Requests
   * GET /admin/api/house-hunter
   */
  async getHouseHunterRequests(req, res, next) {
    try {
      const { page, limit, status, search } = req.query;
      const result = await houseHunterService.getAllRequestsAdmin({ page, limit, status, search });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'House Hunter requests loaded',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: House Hunter - Update Request Status/Notes
   * PATCH /admin/api/house-hunter/:id
   */
  async updateHouseHunterRequest(req, res, next) {
    try {
      const { id } = req.params;
      const result = await houseHunterService.updateRequestAdmin(id, req.body);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Request updated successfully',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: House Hunter - Delete Request
   * DELETE /admin/api/house-hunter/:id
   */
  async deleteHouseHunterRequest(req, res, next) {
    try {
      const { id } = req.params;
      const result = await houseHunterService.deleteRequestAdmin(id);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Home Services - Get All Bookings
   * GET /admin/api/home-services
   */
  async getHomeServiceBookings(req, res, next) {
    try {
      const { page, limit, status, search } = req.query;
      const result = await homeServiceService.getAllBookingsAdmin({ page, limit, status, search });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'হোম সার্ভিস বুকিং তালিকা লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Home Services - Quote Price
   * POST /admin/api/home-services/:id/quote
   */
  async quoteHomeServicePrice(req, res, next) {
    try {
      const { id } = req.params;
      const result = await homeServiceService.quotePriceAdmin(id, req.body);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'মূল্য নির্ধারণ সফল হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Home Services - Update Status
   * PATCH /admin/api/home-services/:id/status
   */
  async updateHomeServiceStatus(req, res, next) {
    try {
      const { id } = req.params;
      const result = await homeServiceService.updateBookingStatus(id, req.body);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'বুকিং স্ট্যাটাস আপডেট হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Home Services - Delete Booking
   * DELETE /admin/api/home-services/:id
   */
  async deleteHomeServiceBooking(req, res, next) {
    try {
      const { id } = req.params;
      const result = await homeServiceService.deleteBookingAdmin(id);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Demand Insights (Missed Searches from Chatbot & App Filters)
   * GET /admin/api/demand-insights
   */
  async getDemandInsights(req, res, next) {
    try {
      const result = await adminService.getDemandInsights(req.query);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'ডিমান্ড ইনসাইটস লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Recent User Property Views
   * GET /admin/api/recent-views
   */
  async getRecentUserViews(req, res, next) {
    try {
      const result = await adminService.getRecentUserViews(req.query);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'সাম্প্রতিক দেখা বাসার তালিকা লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Smart Matching Properties + User Views for WhatsApp Export
   * GET /admin/api/demand-match
   */
  async getDemandMatches(req, res, next) {
    try {
      const result = await adminService.getDemandMatches(req.query);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'ম্যাচিং বাসার তালিকা লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Update Demand Lead Status
   * PATCH /admin/api/demand-insights/:id/status
   */
  async updateDemandLeadStatus(req, res, next) {
    try {
      const result = await adminService.updateDemandLeadStatus(req.params.id, req.body?.status);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'লিড স্ট্যাটাস আপডেট হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Win-Back Leads (5-Unseen Paused, Push Failed/Dead, Dormant Users)
   * GET /admin/api/winback-leads
   */
  async getWinBackLeads(req, res, next) {
    try {
      const result = await adminService.getWinBackLeads(req.query);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Win-Back লিড লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Mark Win-Back WhatsApp Sent
   * POST /admin/api/winback-leads/mark-whatsapp
   */
  async markWinBackWhatsappSent(req, res, next) {
    try {
      const result = await adminService.markWinBackWhatsappSent(req.body || {});
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'WhatsApp স্ট্যাটাস সংরক্ষিত হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Full A-to-Z Chat Sessions Inbox List
   * GET /admin/api/chat-sessions
   */
  async getChatSessionsList(req, res, next) {
    try {
      const result = await adminService.getChatSessionsList(req.query);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'চ্যাট সেশন তালিকা লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * API: Full A-to-Z Chat History Thread for a Session
   * GET /admin/api/chat-sessions/:sessionId
   */
  async getChatSessionDetail(req, res, next) {
    try {
      const result = await adminService.getChatSessionDetail(req.params.sessionId, req.query);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'চ্যাট হিস্ট্রি লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  // ═══════════════════════════════════════════════════════════
  // AI CHIEF GROWTH OFFICER (DAILY MIDNIGHT ADVISOR + CHAT)
  // ═══════════════════════════════════════════════════════════

  async getGrowthAdvisorReport(req, res, next) {
    try {
      const report = await growthAdvisorService.getReport({ date: req.query.date || '' });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'AI গ্রোথ রিপোর্ট লোড হয়েছে',
        data: { report },
      });
    } catch (error) {
      next(error);
    }
  }

  async getGrowthAdvisorHistory(req, res, next) {
    try {
      const history = await growthAdvisorService.getHistory(req.query.limit || 14);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'গ্রোথ রিপোর্ট আর্কাইভ লোড হয়েছে',
        data: { history },
      });
    } catch (error) {
      next(error);
    }
  }

  async runGrowthAdvisorNow(req, res, next) {
    try {
      const reportDate = req.body?.reportDate || req.query?.date || null;
      const report = await growthAdvisorService.generateDailyReport({
        reportDate,
        triggerSource: 'manual',
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'নতুন AI গ্রোথ অ্যানালাইসিস সম্পন্ন হয়েছে!',
        data: { report },
      });
    } catch (error) {
      next(error);
    }
  }

  async toggleGrowthAdvisorTask(req, res, next) {
    try {
      const { reportDate, taskId } = req.params;
      const { done } = req.body || {};
      const report = await growthAdvisorService.toggleActionTask(reportDate, taskId, done);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'অ্যাকশন টাস্ক আপডেট হয়েছে',
        data: { report },
      });
    } catch (error) {
      next(error);
    }
  }

  async addGrowthFounderNote(req, res, next) {
    try {
      const { reportDate } = req.params;
      const { text, spendAmount } = req.body || {};
      const adminName = req.admin?.name || 'Chironjit Roy';
      const report = await growthAdvisorService.addFounderNote(reportDate, {
        text,
        spendAmount,
        adminName,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'ফাউন্ডার ডেইলি লগ সংরক্ষিত হয়েছে',
        data: { report },
      });
    } catch (error) {
      next(error);
    }
  }

  async saveGrowthQuickCallNote(req, res, next) {
    try {
      const adminName = req.admin?.name || 'Chironjit Roy';
      const lead = await growthAdvisorService.saveQuickCallNote({
        ...(req.body || {}),
        adminName,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'কল নোট ও অবজেকশন ট্যাগ সংরক্ষিত হয়েছে!',
        data: { lead },
      });
    } catch (error) {
      next(error);
    }
  }

  async getGrowthAdvisorChat(req, res, next) {
    try {
      const adminPhone = req.admin?.phoneNumber || 'admin';
      const messages = await growthAdvisorService.getChatHistory(adminPhone, req.query.limit || 40);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'চ্যাট হিস্ট্রি লোড হয়েছে',
        data: { messages },
      });
    } catch (error) {
      next(error);
    }
  }

  async sendGrowthAdvisorChat(req, res, next) {
    try {
      const adminPhone = req.admin?.phoneNumber || 'admin';
      const { message, reportDate } = req.body || {};
      const result = await growthAdvisorService.sendAdvisorChatMessage({
        adminPhone,
        message,
        reportDate,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'উত্তর পাওয়া গেছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async clearGrowthAdvisorChat(req, res, next) {
    try {
      const adminPhone = req.admin?.phoneNumber || 'admin';
      const result = await growthAdvisorService.clearChatHistory(adminPhone);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'চ্যাট হিস্ট্রি রিসেট হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  // ═══════════════════════════════════════════════════════════
  // FAMILY HOUSE SEEKERS CRM (৳1,000 PACKAGE PRIORITY PIPELINE)
  // ═══════════════════════════════════════════════════════════

  async getFamilyLeads(req, res, next) {
    try {
      const result = await adminService.getFamilyLeads(req.query);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'ফ্যামিলি বাসা খোঁজা লিড লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async getFamilyLeadActivity(req, res, next) {
    try {
      const result = await adminService.getFamilyLeadActivity({
        phone: req.query.phone || '',
        userId: req.query.userId || '',
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'ইউজারের A-to-Z অ্যাপ অ্যাক্টিভিটি লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new AdminController();
