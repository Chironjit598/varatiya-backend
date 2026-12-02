const mongoose = require('mongoose');

const orderChatMessageSchema = new mongoose.Schema(
  {
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HouseFinderSubmission',
      default: null,
      index: true,
    },
    orderRequest: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HouseHunterRequest',
      required: true,
      index: true,
    },
    finderPhone: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    senderRole: {
      type: String,
      enum: ['CLIENT', 'FINDER', 'ADMIN'],
      required: true,
    },
    senderName: {
      type: String,
      trim: true,
      default: '',
    },
    senderPhone: {
      type: String,
      trim: true,
      default: '',
    },
    text: {
      type: String,
      required: true,
      trim: true,
    },
    // Anti-bypass audit fields (Blocked messages are NEVER shown in chat, only in Admin Violations Audit!)
    isBlocked: {
      type: Boolean,
      default: false,
      index: true,
    },
    violationType: {
      type: String,
      default: null,
    },
    blockReason: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

orderChatMessageSchema.index({ submission: 1, isBlocked: 1, createdAt: 1 });
orderChatMessageSchema.index({ orderRequest: 1, submission: 1, finderPhone: 1, isBlocked: 1, createdAt: 1 });
orderChatMessageSchema.index({ isBlocked: 1, createdAt: -1 });

module.exports = mongoose.model('OrderChatMessage', orderChatMessageSchema);
