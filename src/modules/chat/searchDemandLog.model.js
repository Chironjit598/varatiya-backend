const mongoose = require('mongoose');

const searchDemandLogSchema = new mongoose.Schema(
  {
    source: {
      type: String,
      enum: ['chatbot', 'app_search'],
      required: true,
      index: true,
    },
    sessionId: {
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
    queryText: {
      type: String,
      trim: true,
      default: '',
    },
    area: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    subArea: {
      type: String,
      trim: true,
      default: '',
    },
    tenantType: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    isMess: {
      type: Boolean,
      default: null,
    },
    minPrice: {
      type: Number,
      default: null,
    },
    budgetMax: {
      type: Number,
      default: null,
    },
    bedrooms: {
      type: Number,
      default: null,
    },
    matchedCount: {
      type: Number,
      default: 0,
      index: true,
    },
    isUnmatched: {
      type: Boolean,
      default: true,
      index: true,
    },
    broadenedFromSubArea: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: ['NEW', 'CONTACTED', 'SENT_WHATSAPP', 'CONVERTED'],
      default: 'NEW',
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

searchDemandLogSchema.index({ createdAt: -1, isUnmatched: 1, source: 1 });

const SearchDemandLog = mongoose.model('SearchDemandLog', searchDemandLogSchema);

module.exports = SearchDemandLog;
