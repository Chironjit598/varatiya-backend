const mongoose = require('mongoose');

const advisorChatMessageSchema = new mongoose.Schema(
  {
    adminPhone: {
      type: String,
      required: true,
      index: true,
      trim: true,
    },
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
    },
    reportDate: {
      type: String,
      default: '',
    },
    aiModelUsed: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

advisorChatMessageSchema.index({ adminPhone: 1, createdAt: -1 });

module.exports = mongoose.model('AdvisorChatMessage', advisorChatMessageSchema);
