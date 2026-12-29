const mongoose = require('mongoose');

const houseHunterRequestSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'নাম উল্লেখ করুন'],
      trim: true,
    },
    phone: {
      type: String,
      required: [true, 'মোবাইল নম্বর দিন'],
      trim: true,
    },
    targetArea: {
      type: String,
      trim: true,
      default: '',
    },
    targetAreas: {
      type: [String],
      default: [],
    },
    targetSubArea: {
      type: String,
      trim: true,
      default: '',
    },
    targetSubAreas: {
      type: [String],
      default: [],
    },
    customLocationNote: {
      type: String,
      trim: true,
      default: '',
    },
    occupantsCount: {
      type: Number,
      default: 1,
      min: [1, 'কমপক্ষে ১ জন সদস্য হতে হবে'],
    },
    budgetMin: {
      type: Number,
      default: 0,
    },
    budgetMax: {
      type: Number,
      required: [true, 'সর্বোচ্চ বাজেট উল্লেখ করুন'],
      min: [0, 'বাজেট ০ বা তার বেশি হতে হবে'],
    },
    tenantType: {
      type: String,
      enum: ['Family', 'Bachelor (Male)', 'Bachelor (Female)', 'Sublet', 'Any'],
      default: 'Family',
    },
    bedrooms: {
      type: Number,
      default: 2,
    },
    bathrooms: {
      type: Number,
      default: 2,
    },
    desiredMoveDate: {
      type: String,
      required: [true, 'কবে বাসা প্রয়োজন উল্লেখ করুন'],
      trim: true,
    },
    specialRequirements: {
      type: String,
      trim: true,
      default: '',
    },
    status: {
      type: String,
      enum: [
        'PENDING',         // নতুন রিকোয়েস্ট (অপেক্ষমান)
        'CONTACTED',       // ফোনে যোগাযোগ সম্পন্ন
        'PAID_ACTIVE',     // ১,০০০ টাকা পেমেন্ট নিশ্চিত (টিম মাঠে আছে)
        'HOUSES_SHOWN',    // বাসা দেখানো হয়েছে (১ সময়ে ১টি বাসা)
        'CLIENT_APPROVED', // ক্লায়েন্ট পছন্দ করেছেন (ঠিকানা আনলকড — এডমিন কল ভেরিফিকেশন বাকি)
        'COMPLETED',       // এডমিন ভেরিফায়েড ও চূড়ান্ত সম্পন্ন (ফাইন্ডার ৫০০৳ প্রাপ্য)
        'REFUNDED',        // রিফান্ড সম্পন্ন (৮০০৳ বা ১,০০০৳)
        'CANCELLED',       // বাতিল
      ],
      default: 'PENDING',
      index: true,
    },
    feeAmount: {
      type: Number,
      default: 1000,
    },
    paymentTrxId: {
      type: String,
      trim: true,
      default: '',
    },
    paidAt: {
      type: Date,
      default: null,
    },
    assignedAgent: {
      type: String,
      trim: true,
      default: '',
    },
    // Exclusive 48-hour Home Finder Lock (1 Order = 1 Finder at a time)
    claimedByFinder: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HouseFinderApplication',
      default: null,
      index: true,
    },
    claimedByName: {
      type: String,
      trim: true,
      default: '',
    },
    claimedByPhone: {
      type: String,
      trim: true,
      default: '',
    },
    claimedAt: {
      type: Date,
      default: null,
    },
    claimExpiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    finderFirstResponseAt: {
      type: Date,
      default: null,
    },
    finderSixHourReminderSentAt: {
      type: Date,
      default: null,
    },
    noResponseAlertSentAt: {
      type: Date,
      default: null,
    },
    // Finder Time Extensions: 48h initial + up to 2 x 24h self-extensions = 4 days max (Admin decides after 4 days!)
    finderExtensionCount: {
      type: Number,
      default: 0,
    },
    finderExtensionHistory: {
      type: [
        {
          requestedAt: { type: Date, default: Date.now },
          hoursAdded: { type: Number, default: 24 },
          reasonForAdmin: { type: String, trim: true, default: '' },
          clientMessage: { type: String, trim: true, default: '' },
          grantedBy: { type: String, enum: ['FINDER_SELF', 'ADMIN'], default: 'FINDER_SELF' },
        },
      ],
      default: [],
    },
    finderExpiryWarn12hSentAt: {
      type: Date,
      default: null,
    },
    finderExpiryWarn3hSentAt: {
      type: Date,
      default: null,
    },
    needsAdminTimeDecision: {
      type: Boolean,
      default: false,
      index: true,
    },
    finderFourDayReviewAlertSentAt: {
      type: Date,
      default: null,
    },
    // Client 7-day SLA, Extension & Refund Policy (800 TK partial vs 1000 TK 100% refund — Admin tracked!)
    serviceDeadlineAt: {
      type: Date,
      default: null,
      index: true,
    },
    clientExtensionHistory: {
      type: [
        {
          extendedAt: { type: Date, default: Date.now },
          daysAdded: { type: Number, default: 3 },
          note: { type: String, trim: true, default: '' },
          newDeadlineAt: { type: Date, default: null },
        },
      ],
      default: [],
    },
    clientDeadlineAlertSentAt: {
      type: Date,
      default: null,
    },
    shownHousesCount: {
      type: Number,
      default: 0,
    },
    rejectedHousesCount: {
      type: Number,
      default: 0,
    },
    refundType: {
      type: String,
      enum: ['NONE', 'PARTIAL_800', 'FULL_1000'],
      default: 'NONE',
    },
    refundAmount: {
      type: Number,
      default: 0,
    },
    refundReason: {
      type: String,
      trim: true,
      default: '',
    },
    refundedAt: {
      type: Date,
      default: null,
    },
    rejectedFinderPhones: {
      type: [String],
      default: [],
    },
    adminNotes: {
      type: String,
      trim: true,
      default: '',
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    sourcePlatform: {
      type: String,
      enum: ['app', 'web'],
      default: 'app',
      index: true,
    },
  },
  { timestamps: true }
);

houseHunterRequestSchema.index({ phone: 1, createdAt: -1 });
houseHunterRequestSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('HouseHunterRequest', houseHunterRequestSchema);

