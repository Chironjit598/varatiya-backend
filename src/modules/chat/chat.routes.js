const express = require('express');
const chatController = require('./chat.controller');
const { authenticate, optionalAuthenticate, authorize } = require('../../middlewares/auth.middleware');

const router = express.Router();

router.post('/assist', optionalAuthenticate, chatController.assist.bind(chatController));
router.get('/history', optionalAuthenticate, chatController.getHistory.bind(chatController));
router.delete('/history', optionalAuthenticate, chatController.clearHistory.bind(chatController));
router.post('/mark-seen', optionalAuthenticate, chatController.markSeen.bind(chatController));
router.post('/found-status', optionalAuthenticate, chatController.markFoundStatus.bind(chatController));
router.get('/admin/sessions', authenticate, authorize('admin'), chatController.getAdminSessions.bind(chatController));

module.exports = router;
