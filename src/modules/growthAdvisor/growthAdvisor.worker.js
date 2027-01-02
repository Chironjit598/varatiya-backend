const growthAdvisorService = require('./growthAdvisor.service');
const DailyGrowthReport = require('./dailyGrowthReport.model');
const User = require('../auth/user.model');
const { sendFcmPushNotification, isFirebaseInitialized } = require('../../config/firebase');

const BST_OFFSET_MS = 6 * 60 * 60 * 1000;

class GrowthAdvisorWorker {
  constructor() {
    this.intervalId = null;
    this.isRunning = false;
  }

  start() {
    if (this.intervalId) return;
    console.log('🧠 [GrowthAdvisorWorker] Started — Daily 12:00 AM BST research scheduler active.');
    // Check 45 seconds after boot (Render sleep catch-up), then every 10 minutes
    setTimeout(() => this.checkAndRunMidnightReport(), 45 * 1000);
    this.intervalId = setInterval(() => this.checkAndRunMidnightReport(), 10 * 60 * 1000);
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  async checkAndRunMidnightReport() {
    if (this.isRunning) return;
    this.isRunning = true;

    try {
      const now = new Date();
      const bstNow = new Date(now.getTime() + BST_OFFSET_MS);
      const bstHour = bstNow.getUTCHours();
      const todayBst = growthAdvisorService.getBstDateStr(now);
      const yesterdayBst = growthAdvisorService.shiftBstDate(todayBst, -1);

      // Right after 12:00 AM BST (00:00..23:59), verify yesterday's full closing report exists.
      // If generated right at 00:00..00:25 BST -> 'cron_midnight', otherwise -> 'catchup'.
      const existing = await DailyGrowthReport.findOne({ reportDate: yesterdayBst })
        .select('_id generatedBy')
        .lean();

      if (!existing) {
        const triggerSource = bstHour === 0 ? 'cron_midnight' : 'catchup';
        console.log(`🧠 [GrowthAdvisorWorker] Generating ${triggerSource} report for ${yesterdayBst}...`);
        const report = await growthAdvisorService.generateDailyReport({
          reportDate: yesterdayBst,
          triggerSource,
        });
        console.log(
          `✅ [GrowthAdvisorWorker] Report ready for ${yesterdayBst} | Score: ${report.aiAnalysis?.healthScore}/100 | Model: ${report.aiModelUsed}`
        );

        await this.notifyAdminPush(report);
      }
    } catch (err) {
      console.error('[GrowthAdvisorWorker Error]:', err.message);
    } finally {
      this.isRunning = false;
    }
  }

  async notifyAdminPush(report) {
    try {
      if (!isFirebaseInitialized || !isFirebaseInitialized()) return;
      const adminUser = await User.findOne({ phoneNumber: '01306070598', fcmToken: { $nin: ['', null] } })
        .select('fcmToken')
        .lean();
      if (!adminUser?.fcmToken) return;

      const score = report.aiAnalysis?.healthScore ?? 0;
      const grade = report.aiAnalysis?.healthGrade || '';
      const callCnt = (report.priorityCallList || []).length;
      const rev = report.metrics?.smsRevenueToday || 0;

      await sendFcmPushNotification({
        token: adminUser.fcmToken,
        title: `রাত ১২টার AI গ্রোথ রিপোর্ট রেডি (স্কোর ${score}/১০০ — ${grade})`,
        body: `আয় ৳${rev.toLocaleString('en-US')} • ${callCnt} জন হট লিডকে কল করতে হবে। ড্যাশবোর্ডে বিস্তারিত দেখুন।`,
        data: {
          type: 'GROWTH_ADVISOR_REPORT',
          reportDate: report.reportDate,
        },
      });
    } catch (err) {
      console.warn('[GrowthAdvisor Push Warning]:', err.message);
    }
  }
}

module.exports = new GrowthAdvisorWorker();
