const mongoose = require('mongoose');

const houseFinderApplicationSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, 'পূর্ণ নাম প্রদান করা আবশ্যক'],
      trim: true,
    },
    phoneNumber: {
      type: String,
      required: [true, 'মোবাইল নম্বর প্রদান করা আবশ্যক'],
      trim: true,
      match: [/^01[3-9]\d{8}$/, 'অনুগ্রহ করে ১১ ডিজিটের সঠিক বাংলাদেশি মোবাইল নম্বর লিখুন (01XXXXXXXXX)'],
    },
    currentArea: {
      type: String,
      required: [true, 'বর্তমান এলাকার নাম প্রদান করা আবশ্যক'],
      trim: true,
    },
    preferredWorkingAreas: {
      type: String,
      trim: true,
      default: '',
    },
    profession: {
      type: String,
      required: [true, 'বর্তমান পেশা নির্বাচন করা আবশ্যক'],
      enum: [
        'ছাত্র/ছাত্রী (Student)',
        'চাকরিজীবী (Job Holder)',
        'ব্যবসায়ী (Businessman)',
        'ফ্রিল্যান্সার / অন্যান্য (Other)',
      ],
    },
    workingDays: {
      type: String,
      required: [true, 'কাজের দিন নির্বাচন করা আবশ্যক'],
      enum: [
        '২-৩ দিন',
        '৪-৫ দিন',
        'প্রতিদিন (৭ দিন)',
        'শুধুমাত্র ছুটির দিনে (শুক্র-শনি)',
      ],
    },
    dailyHours: {
      type: String,
      required: [true, 'প্রতিদিনের সময়সীমা নির্বাচন করা আবশ্যক'],
      enum: [
        '১-২ ঘণ্টা',
        '২-৪ ঘণ্টা',
        '৪+ ঘণ্টা',
      ],
    },
    hasSmartphoneAndInternet: {
      type: Boolean,
      required: [true, 'স্মার্টফোন ও ইন্টারনেট সংযোগ থাকার বিষয়টি নিশ্চিত করা আবশ্যক'],
      default: true,
    },
    nidNumber: {
      type: String,
      trim: true,
      default: '',
    },
    nidFrontPhoto: {
      type: String,
      required: [true, 'NID কার্ডের সামনের ছবি আবশ্যক'],
    },
    nidBackPhoto: {
      type: String,
      required: [true, 'NID কার্ডের পেছনের ছবি আবশ্যক'],
    },
    paymentMethod: {
      type: String,
      enum: ['bKash', 'Nagad'],
      default: 'bKash',
      required: true,
    },
    paymentNumber: {
      type: String,
      required: [true, 'পেমেন্ট নম্বর আবশ্যক'],
      trim: true,
      match: [/^01[3-9]\d{8}$/, 'অনুগ্রহ করে ১১ ডিজিটের সঠিক পেমেন্ট নম্বর লিখুন'],
    },
    termsAccepted: {
      type: Boolean,
      required: [true, 'শর্তাবলী গ্রহণ করা আবশ্যক'],
      default: true,
    },
    status: {
      type: String,
      enum: ['pending', 'contacted', 'approved', 'rejected'],
      default: 'pending',
      index: true,
    },
    adminNotes: {
      type: String,
      trim: true,
      default: '',
    },
    contactedAt: {
      type: Date,
    },
    reviewedAt: {
      type: Date,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    needsNidResubmission: {
      type: Boolean,
      default: false,
      index: true,
    },
    nidResubmittedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes for fast searching and admin queries
houseFinderApplicationSchema.index({ phoneNumber: 1 });
houseFinderApplicationSchema.index({ currentArea: 1 });
houseFinderApplicationSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('HouseFinderApplication', houseFinderApplicationSchema);
