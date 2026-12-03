const mongoose = require('mongoose');

const houseFinderSubmissionSchema = new mongoose.Schema(
  {
    // Linked Client 1000 TK Order
    orderRequest: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HouseHunterRequest',
      required: true,
      index: true,
    },
    // Linked Approved Home Finder Application
    finderApplication: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HouseFinderApplication',
      required: true,
      index: true,
    },
    finderName: {
      type: String,
      required: true,
      trim: true,
    },
    finderPhone: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },

    // Public Info (Visible to Client immediately — checked by anti-bypass guard!)
    publicArea: {
      type: String,
      required: [true, 'এলাকার নাম আবশ্যক'],
      trim: true,
    },
    publicRoadInfo: {
      type: String,
      required: [true, 'রাস্তা বা আশেপাশের পরিচিত লোকেশন আবশ্যক'],
      trim: true,
    },
    rentPrice: {
      type: Number,
      required: [true, 'মাসিক ভাড়া আবশ্যক'],
      min: [0, 'ভাড়া ০ বা তার বেশি হতে হবে'],
    },
    serviceCharge: {
      type: Number,
      default: 0,
    },
    floorLevel: {
      type: String,
      trim: true,
      default: '',
    },
    bedrooms: {
      type: Number,
      default: 2,
    },
    bathrooms: {
      type: Number,
      default: 2,
    },
    highlights: {
      type: String,
      trim: true,
      default: '',
    },
    videoUrl: {
      type: String,
      required: [true, 'বাসার বাস্তব ভিডিও আপলোড করা আবশ্যক'],
      trim: true,
    },
    photoUrls: {
      type: [String],
      default: [],
    },

    // Private Vault Info (Hidden from Client until DEAL_CONFIRMED — Always visible to Admin!)
    privateExactAddress: {
      type: String,
      required: [true, 'সুনির্দিষ্ট বাসা/হোল্ডিং নম্বর (শুধু এডমিনের জন্য) আবশ্যক'],
      trim: true,
    },
    landlordName: {
      type: String,
      trim: true,
      default: '',
    },
    landlordPhone: {
      type: String,
      required: [true, 'বাড়ির মালিক বা কেয়ারটেকারের নম্বর (শুধু এডমিনের জন্য) আবশ্যক'],
      trim: true,
    },

    // Automated + Admin-Verified Workflow Status
    status: {
      type: String,
      enum: [
        'SUBMITTED',       // ১ সময়ে ১টি বাসা — ক্লায়েন্ট রিভিউ করছেন
        'CLIENT_REJECTED', // ক্লায়েন্ট পছন্দ করেননি (স্থায়ীভাবে লুকানো — ফাইন্ডার নতুন বাসা খুঁজবেন)
        'CLIENT_APPROVED', // ক্লায়েন্ট পছন্দ করেছেন (ভল্ট আনলকড — এডমিন কল ভেরিফিকেশন বাকি)
        'DEAL_CONFIRMED',  // এডমিন কল দিয়ে ভেরিফাই করে চূড়ান্ত সম্পন্ন (ফাইন্ডার ৫০০৳ প্রাপ্য)
        'ADMIN_HIDDEN',    // এডমিন হাইড করেছেন
        'REJECTED',        // এডমিন বাতিল করেছেন (ভুয়া তথ্য / নিয়ম ভঙ্গ)
      ],
      default: 'SUBMITTED',
      index: true,
    },
    clientRejectReason: {
      type: String,
      trim: true,
      default: '',
    },
    clientRejectedAt: {
      type: Date,
      default: null,
    },
    supportReviewStatus: {
      type: String,
      enum: ['NONE', 'PENDING', 'APPROVED_CHANGE', 'DISMISSED'],
      default: 'NONE',
      index: true,
    },
    supportReviewReason: {
      type: String,
      trim: true,
      default: '',
    },
    supportReviewRequestedAt: {
      type: Date,
      default: null,
    },
    clientApprovedAt: {
      type: Date,
      default: null,
    },
    adminVerifiedAt: {
      type: Date,
      default: null,
    },
    adminVerificationNote: {
      type: String,
      trim: true,
      default: '',
    },
    dealConfirmedAt: {
      type: Date,
      default: null,
    },

    // Finder Earnings & Payout Tracking (500 TK per completed deal)
    finderRewardAmount: {
      type: Number,
      default: 500,
    },
    payoutStatus: {
      type: String,
      enum: ['LOCKED', 'PENDING_PAYOUT', 'PAID', 'CANCELLED'],
      default: 'LOCKED',
      index: true,
    },
    payoutTrxId: {
      type: String,
      trim: true,
      default: '',
    },
    paidAt: {
      type: Date,
      default: null,
    },
    adminNotes: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { timestamps: true }
);

houseFinderSubmissionSchema.index({ orderRequest: 1, createdAt: -1 });
houseFinderSubmissionSchema.index({ finderPhone: 1, createdAt: -1 });
houseFinderSubmissionSchema.index({ status: 1, payoutStatus: 1 });

module.exports = mongoose.model('HouseFinderSubmission', houseFinderSubmissionSchema);
