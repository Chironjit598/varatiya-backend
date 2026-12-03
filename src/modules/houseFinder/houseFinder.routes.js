const express = require('express');
const houseFinderController = require('./houseFinder.controller');
const houseFinderOrderController = require('./houseFinderOrder.controller');
const { uploadNidImages, uploadHouseSubmissionMedia } = require('../../middlewares/upload.middleware');
const { optionalAuthenticate } = require('../../middlewares/auth.middleware');

const router = express.Router();

// Public Landing Page view for applicants
router.get('/', houseFinderController.renderLandingPage.bind(houseFinderController));
router.get('/join', houseFinderController.renderLandingPage.bind(houseFinderController));

// Public Submit Application API
router.post('/apply', uploadNidImages, houseFinderController.apply.bind(houseFinderController));

// Finder NID Re-submission API (for legacy lost /uploads NID files)
router.post(
  '/resubmit-nid',
  optionalAuthenticate,
  uploadNidImages,
  houseFinderController.resubmitNid.bind(houseFinderController)
);

// Public Status Lookup API (for mobile app to show live admin dashboard status)
router.get('/status', houseFinderController.checkStatus.bind(houseFinderController));

// Automated Home Finder Portal APIs (Approved Finders — Exclusive 48h Lock)
router.get(
  '/portal/orders',
  optionalAuthenticate,
  houseFinderOrderController.getActiveOrdersForFinder.bind(houseFinderOrderController)
);
router.post(
  '/portal/orders/:orderId/claim',
  optionalAuthenticate,
  houseFinderOrderController.claimOrderForFinder.bind(houseFinderOrderController)
);
router.post(
  '/portal/orders/:orderId/release',
  optionalAuthenticate,
  houseFinderOrderController.releaseOrderByFinder.bind(houseFinderOrderController)
);
router.post(
  '/portal/orders/:orderId/extend',
  optionalAuthenticate,
  houseFinderOrderController.extendOrderLockByFinder.bind(houseFinderOrderController)
);
router.post(
  '/portal/orders/:orderId/submit',
  optionalAuthenticate,
  uploadHouseSubmissionMedia,
  houseFinderOrderController.submitHouseForOrder.bind(houseFinderOrderController)
);
router.get(
  '/portal/my-submissions',
  optionalAuthenticate,
  houseFinderOrderController.getFinderSubmissionsAndEarnings.bind(houseFinderOrderController)
);

// Automated Client Offers & Deal Confirmation APIs (1,000 TK Order)
// Note: Finder assignment/reassignment is strictly controlled by BasaBondhu Admin — clients cannot change Finders.
router.get(
  '/orders/:orderId/offers',
  optionalAuthenticate,
  houseFinderOrderController.getClientOffersForOrder.bind(houseFinderOrderController)
);
router.post(
  '/submissions/:submissionId/request-review',
  optionalAuthenticate,
  houseFinderOrderController.requestHouseReviewByClient.bind(houseFinderOrderController)
);
router.post(
  '/submissions/:submissionId/reject-house',
  optionalAuthenticate,
  houseFinderOrderController.rejectHouseByClient.bind(houseFinderOrderController)
);
router.post(
  '/submissions/:submissionId/confirm-deal',
  optionalAuthenticate,
  houseFinderOrderController.confirmDealByClient.bind(houseFinderOrderController)
);

// Anti-Bypass Guarded Chat APIs (Client <-> Finder — Order-level right after Lock + Submission-level)
router.get(
  '/orders/:orderId/chat',
  optionalAuthenticate,
  houseFinderOrderController.getOrderGuardedChatMessages.bind(houseFinderOrderController)
);
router.post(
  '/orders/:orderId/chat',
  optionalAuthenticate,
  houseFinderOrderController.sendOrderGuardedChatMessage.bind(houseFinderOrderController)
);
router.get(
  '/submissions/:submissionId/chat',
  optionalAuthenticate,
  houseFinderOrderController.getGuardedChatMessages.bind(houseFinderOrderController)
);
router.post(
  '/submissions/:submissionId/chat',
  optionalAuthenticate,
  houseFinderOrderController.sendGuardedChatMessage.bind(houseFinderOrderController)
);

module.exports = router;
