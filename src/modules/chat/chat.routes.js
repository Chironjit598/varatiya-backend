const express = require('express');
const chatController = require('./chat.controller');
const { optionalAuthenticate } = require('../../middlewares/auth.middleware');

const router = express.Router();

router.post('/assist', optionalAuthenticate, chatController.assist.bind(chatController));

module.exports = router;
