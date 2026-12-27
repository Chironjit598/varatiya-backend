const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    body: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ['RECOMMENDATION', 'ALERT_MATCH', 'SYSTEM', 'MESS_REMINDER', 'MESS_NOTICE', 'HOME_SERVICE', 'CHAT_FOLLOWUP'],
      default: 'RECOMMENDATION',
      index: true,
    },
    data: {
      propertyId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Property',
        default: null,
      },
      sessionId: {
        type: String,
        default: '',
      },
      action: {
        type: String,
        default: 'VIEW_PROPERTY',
      },
      metadata: {
        type: mongoose.Schema.Types.Mixed,
        default: {},
      },
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: function (doc, ret) {
        ret.id = ret._id ? ret._id.toString() : undefined;
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform: function (doc, ret) {
        ret.id = ret._id ? ret._id.toString() : undefined;
        delete ret.__v;
        return ret;
      },
    },
  }
);

notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });

const Notification = mongoose.model('Notification', notificationSchema);

module.exports = Notification;

