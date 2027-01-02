const mongoose = require('mongoose');

const actionTaskSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    title: { type: String, required: true, trim: true },
    category: { type: String, default: 'growth' }, // growth | sales | supply | product | marketing
    reason: { type: String, default: '', trim: true },
    priority: { type: String, enum: ['HIGH', 'MEDIUM', 'LOW'], default: 'HIGH' },
    done: { type: Boolean, default: false },
    completedAt: { type: Date, default: null },
  },
  { _id: false }
);

const founderNoteSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true },
    spendAmount: { type: Number, default: 0 },
    adminName: { type: String, default: 'Chironjit Roy' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const dailyGrowthReportSchema = new mongoose.Schema(
  {
    reportDate: {
      type: String, // 'YYYY-MM-DD' in Asia/Dhaka (BST)
      required: true,
      unique: true,
      index: true,
    },
    generatedAt: {
      type: Date,
      default: Date.now,
    },
    generatedBy: {
      type: String,
      enum: ['cron_midnight', 'catchup', 'manual'],
      default: 'manual',
    },
    aiModelUsed: {
      type: String,
      default: 'rule_engine',
    },
    metrics: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    priorityCallList: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    priorityWhatsappList: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    supplyGapAreas: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    aiAnalysis: {
      healthScore: { type: Number, default: 50 },
      healthGrade: { type: String, default: 'ভালো' },
      executiveSummary: { type: String, default: '' },
      wins: { type: [String], default: [] },
      mistakesAndLeaks: { type: [mongoose.Schema.Types.Mixed], default: [] },
      callNoteInsights: { type: [String], default: [] },
      featureRecommendations: { type: [mongoose.Schema.Types.Mixed], default: [] },
      marketingIdea: { type: String, default: '' },
      yesterdayReview: { type: String, default: '' },
    },
    tomorrowActionPlan: {
      type: [actionTaskSchema],
      default: [],
    },
    founderNotes: {
      type: [founderNoteSchema],
      default: [],
    },
  },
  { timestamps: true }
);

dailyGrowthReportSchema.index({ createdAt: -1 });

module.exports = mongoose.model('DailyGrowthReport', dailyGrowthReportSchema);
