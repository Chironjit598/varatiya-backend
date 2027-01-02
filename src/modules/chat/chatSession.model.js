const mongoose = require('mongoose');

const chatMessageItemSchema = new mongoose.Schema(
  {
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
    propertyIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Property',
      },
    ],
    totalMatched: {
      type: Number,
      default: 0,
    },
    showAlertCta: {
      type: Boolean,
      default: false,
    },
    showHouseHunterCta: {
      type: Boolean,
      default: false,
    },
    stateSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    isAutoFollowUp: {
      type: Boolean,
      default: false,
    },
    triggerType: {
      type: String,
      default: '',
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true }
);

const chatSessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    userName: {
      type: String,
      trim: true,
      default: '',
    },
    userPhone: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    deviceId: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    state: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    lastUserMessage: {
      type: String,
      trim: true,
      default: '',
    },
    messages: {
      type: [chatMessageItemSchema],
      default: [],
    },
    sentPropertyIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Property',
      },
    ],
    messageCount: {
      type: Number,
      default: 0,
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    lastUserInteractionAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    lastAutoMsgSentAt: {
      type: Date,
      default: null,
      index: true,
    },
    lastAutoMsgDate: {
      type: String,
      default: '',
    },
    autoMsgCountToday: {
      type: Number,
      default: 0,
    },
    lastChatSeenAt: {
      type: Date,
      default: Date.now,
    },
    unseenAutoMsgCount: {
      type: Number,
      default: 0,
      index: true,
    },
    autoFollowUpPaused: {
      type: Boolean,
      default: false,
      index: true,
    },
    foundHouseStatus: {
      type: String,
      enum: ['SEARCHING', 'FOUND'],
      default: 'SEARCHING',
      index: true,
    },
    hadUnmatchedSearch: {
      type: Boolean,
      default: false,
      index: true,
    },
    lastPushStatus: {
      type: String,
      enum: ['NONE', 'SENT', 'NO_TOKEN', 'TOKEN_DEAD', 'FAILED'],
      default: 'NONE',
      index: true,
    },
    lastPushError: {
      type: String,
      default: '',
    },
    lastPushSentAt: {
      type: Date,
      default: null,
    },
    totalAutoMsgsSent: {
      type: Number,
      default: 0,
    },
    totalSeenCount: {
      type: Number,
      default: 0,
    },
    whatsappWinBackSentAt: {
      type: Date,
      default: null,
      index: true,
    },
    winBackStatus: {
      type: String,
      enum: ['NONE', 'SENT_WHATSAPP', 'RECOVERED', 'FOUND_HOUSE'],
      default: 'NONE',
      index: true,
    },
    winBackRecoveredAt: {
      type: Date,
      default: null,
    },
    funnelStage: {
      type: String,
      enum: ['DISCOVERY', 'EMPATHY_PAIN', 'TEAM_TEASER', 'TEAM_EXPLAINED', 'READY_TO_BOOK', 'DECLINED'],
      default: 'DISCOVERY',
      index: true,
    },
    teamInterestLevel: {
      type: String,
      enum: ['NONE', 'WARM_PAIN', 'ASKED_DETAILS', 'READY_TO_BOOK'],
      default: 'NONE',
      index: true,
    },
    teamInterestUpdatedAt: {
      type: Date,
      default: null,
      index: true,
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
  }
);

const ChatSession = mongoose.model('ChatSession', chatSessionSchema);

module.exports = ChatSession;
