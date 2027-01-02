const express = require('express');
const adminController = require('./admin.controller');
const houseFinderController = require('../houseFinder/houseFinder.controller');
const houseFinderOrderController = require('../houseFinder/houseFinderOrder.controller');
const { requireAdminAuth, requireSuperAdminAuth } = require('./admin.middleware');
const { uploadMultipleImages, extractFileUrl } = require('../../middlewares/upload.middleware');
const ApiResponse = require('../../utils/apiResponse');
const { adminLoginRateLimiter } = require('../../middlewares/rateLimiter');

const router = express.Router();

// Dashboard HTML view
router.get('/', adminController.renderDashboard.bind(adminController));
router.get('/dashboard', adminController.renderDashboard.bind(adminController));

// Public Admin Login
router.post('/api/login', adminLoginRateLimiter, adminController.login.bind(adminController));

// Guarded Admin APIs
router.use('/api', requireAdminAuth);

// Overview Stats & Quick Actions
router.get('/api/stats', adminController.getStats.bind(adminController));
router.post('/api/mode', requireSuperAdminAuth, adminController.setMode.bind(adminController));
router.post('/api/approve-user', adminController.approveUser.bind(adminController));

// User Management
router.get('/api/users', adminController.getUsers.bind(adminController));
router.get('/api/users/:id/viewed-properties', adminController.getUserViewedProperties.bind(adminController));
router.post('/api/users/:id/toggle-paid', adminController.toggleUserPaid.bind(adminController));
router.post('/api/users/:id/reset-password', adminController.resetUserPassword.bind(adminController));
router.post('/api/users/:id/set-limit', adminController.setUserLimit.bind(adminController));
router.delete('/api/users/:id', adminController.deleteUser.bind(adminController));

// CRM Leads & Follow-ups
router.get('/api/crm/leads', adminController.getCrmLeads.bind(adminController));
router.post('/api/crm/lead', adminController.saveCrmLead.bind(adminController));

// Property / Post Management & Creation
router.get('/api/properties', adminController.getProperties.bind(adminController));
router.post('/api/properties', adminController.createProperty.bind(adminController));
router.put('/api/properties/:id', adminController.updateProperty.bind(adminController));
router.post('/api/properties/:id/edit', adminController.updateProperty.bind(adminController));
router.post('/api/properties/:id/toggle-active', adminController.togglePropertyActive.bind(adminController));
router.delete('/api/properties/:id', adminController.deleteProperty.bind(adminController));
router.get('/api/locations', adminController.getLocations.bind(adminController));
router.post('/api/upload', uploadMultipleImages, (req, res) => {
  if (!req.files || req.files.length === 0) {
    return ApiResponse.error(res, {
      statusCode: 400,
      message: 'কোনো ছবি নির্বাচন করা হয়নি',
    });
  }
  const urls = req.files.map((file) => extractFileUrl(file, req));
  return ApiResponse.success(res, {
    statusCode: 201,
    message: 'ছবিসমূহ সফলভাবে আপলোড হয়েছে',
    data: { urls },
  });
});

// Reports Management
router.get('/api/reports', adminController.getReports.bind(adminController));
router.post('/api/reports/:id/resolve', adminController.resolveReport.bind(adminController));

// House Hunter Requests Management
router.get('/api/house-hunter', adminController.getHouseHunterRequests.bind(adminController));
router.patch('/api/house-hunter/:id', adminController.updateHouseHunterRequest.bind(adminController));
router.delete('/api/house-hunter/:id', adminController.deleteHouseHunterRequest.bind(adminController));

// House Finders (Field Agent Applications, Submissions, Guarded Chats & Violations)
router.get('/api/house-finders', houseFinderController.getAll.bind(houseFinderController));
router.get('/api/house-finders/stats', houseFinderController.getStats.bind(houseFinderController));
router.get('/api/house-finders/submissions', houseFinderOrderController.adminGetAllSubmissions.bind(houseFinderOrderController));
router.patch('/api/house-finders/submissions/:id', houseFinderOrderController.adminUpdateSubmission.bind(houseFinderOrderController));
router.post('/api/house-finders/submissions/:id/verify-deal', houseFinderOrderController.adminVerifyApprovedDeal.bind(houseFinderOrderController));
router.post('/api/house-finders/submissions/:id/resolve-review', houseFinderOrderController.adminResolveSupportReview.bind(houseFinderOrderController));
router.get('/api/house-finders/submissions/:id/chat', houseFinderOrderController.adminGetSubmissionChat.bind(houseFinderOrderController));
router.post('/api/house-finders/submissions/:id/chat', houseFinderOrderController.adminSendChatMessage.bind(houseFinderOrderController));
router.get('/api/house-finders/violations', houseFinderOrderController.adminGetViolations.bind(houseFinderOrderController));
router.get('/api/house-finders/orders/:orderId/chat', houseFinderOrderController.adminGetOrderChat.bind(houseFinderOrderController));
router.post('/api/house-finders/orders/:orderId/chat', houseFinderOrderController.adminSendOrderChatMessage.bind(houseFinderOrderController));
router.post('/api/house-finders/orders/:orderId/extend-finder', houseFinderOrderController.adminExtendFinderTime.bind(houseFinderOrderController));
router.post('/api/house-finders/orders/:orderId/extend-client', houseFinderOrderController.adminExtendClientDeadline.bind(houseFinderOrderController));
router.post('/api/house-finders/orders/:orderId/refund-cancel', houseFinderOrderController.adminRefundCancelOrder.bind(houseFinderOrderController));
router.patch('/api/house-finders/orders/:orderId/unlock', houseFinderOrderController.adminUnlockOrder.bind(houseFinderOrderController));
router.get('/api/house-finders/:id', houseFinderController.getById.bind(houseFinderController));
router.patch('/api/house-finders/:id/status', houseFinderController.updateStatus.bind(houseFinderController));
router.delete('/api/house-finders/:id', houseFinderController.deleteApplication.bind(houseFinderController));

// Home Services & Shifting Bookings Management
router.get('/api/home-services', adminController.getHomeServiceBookings.bind(adminController));
router.post('/api/home-services/:id/quote', adminController.quoteHomeServicePrice.bind(adminController));
router.patch('/api/home-services/:id/status', adminController.updateHomeServiceStatus.bind(adminController));
router.delete('/api/home-services/:id', adminController.deleteHomeServiceBooking.bind(adminController));

// Push Notifications Broadcast & Logs
router.get('/api/notifications/audience-count', adminController.getAudienceCount.bind(adminController));
router.post('/api/notifications/send-push', adminController.sendPushNotification.bind(adminController));
router.get('/api/notifications/push-logs', adminController.getPushLogs.bind(adminController));

// Demand Insights, Unmatched Searches, User Views & WhatsApp Matching
router.get('/api/demand-insights', adminController.getDemandInsights.bind(adminController));
router.get('/api/recent-views', adminController.getRecentUserViews.bind(adminController));
router.get('/api/demand-match', adminController.getDemandMatches.bind(adminController));
router.patch('/api/demand-insights/:id/status', adminController.updateDemandLeadStatus.bind(adminController));
router.get('/api/winback-leads', adminController.getWinBackLeads.bind(adminController));
router.post('/api/winback-leads/mark-whatsapp', adminController.markWinBackWhatsappSent.bind(adminController));
router.get('/api/chat-sessions', adminController.getChatSessionsList.bind(adminController));
router.get('/api/chat-sessions/:sessionId', adminController.getChatSessionDetail.bind(adminController));

// Dedicated Family House Seekers CRM (৳1,000 House Hunter Priority Leads + A-to-Z Activity)
router.get('/api/family-leads', adminController.getFamilyLeads.bind(adminController));
router.get('/api/family-leads/activity', adminController.getFamilyLeadActivity.bind(adminController));

// AI Chief Growth Officer (Daily 12 AM Advisor, Call Note Loop & Interactive Chat)
router.get('/api/growth-advisor/latest', adminController.getGrowthAdvisorReport.bind(adminController));
router.get('/api/growth-advisor/history', adminController.getGrowthAdvisorHistory.bind(adminController));
router.post('/api/growth-advisor/run', adminController.runGrowthAdvisorNow.bind(adminController));
router.patch('/api/growth-advisor/:reportDate/tasks/:taskId', adminController.toggleGrowthAdvisorTask.bind(adminController));
router.post('/api/growth-advisor/:reportDate/founder-note', adminController.addGrowthFounderNote.bind(adminController));
router.post('/api/growth-advisor/quick-call-note', adminController.saveGrowthQuickCallNote.bind(adminController));
router.get('/api/growth-advisor/chat', adminController.getGrowthAdvisorChat.bind(adminController));
router.post('/api/growth-advisor/chat', adminController.sendGrowthAdvisorChat.bind(adminController));
router.delete('/api/growth-advisor/chat', adminController.clearGrowthAdvisorChat.bind(adminController));

// App Configuration (Super Admin Only)
router.get('/api/config', requireSuperAdminAuth, adminController.getConfig.bind(adminController));
router.post('/api/config', requireSuperAdminAuth, adminController.updateConfig.bind(adminController));

module.exports = router;
