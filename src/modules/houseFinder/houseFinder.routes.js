const express = require('express');
const houseFinderController = require('./houseFinder.controller');
const { uploadNidImages } = require('../../middlewares/upload.middleware');

const router = express.Router();

// Public Landing Page view for applicants
router.get('/', houseFinderController.renderLandingPage.bind(houseFinderController));
router.get('/join', houseFinderController.renderLandingPage.bind(houseFinderController));

// Public Submit Application API
router.post('/apply', uploadNidImages, houseFinderController.apply.bind(houseFinderController));

// Public Status Lookup API (for mobile app to show live admin dashboard status)
router.get('/status', houseFinderController.checkStatus.bind(houseFinderController));

module.exports = router;
