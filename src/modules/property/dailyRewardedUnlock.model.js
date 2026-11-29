const mongoose = require('mongoose');

const dailyRewardedUnlockSchema = new mongoose.Schema(
  {
    deviceId: {
      type: String,
      required: [true, 'Device ID is required'],
      trim: true,
      index: true,
    },
    dateStr: {
      type: String, // e.g. "2026-11-29" (YYYY-MM-DD in Asia/Dhaka time)
      required: true,
      index: true,
    },
    count: {
      type: Number,
      default: 0,
      min: 0,
    },
    unlockedPropertyIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Property',
      },
    ],
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    phoneNumbers: [
      {
        type: String,
        trim: true,
      },
    ],
    lastUnlockedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

// One unique record per physical device per calendar day
dailyRewardedUnlockSchema.index({ deviceId: 1, dateStr: 1 }, { unique: true });
// TTL index: auto delete records older than 7 days
dailyRewardedUnlockSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

const DailyRewardedUnlock = mongoose.model('DailyRewardedUnlock', dailyRewardedUnlockSchema);

module.exports = DailyRewardedUnlock;
