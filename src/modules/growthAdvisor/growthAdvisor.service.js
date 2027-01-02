const env = require('../../config/env');
const User = require('../auth/user.model');
const Property = require('../property/property.model');
const PropertyReport = require('../property/propertyReport.model');
const GuestDeviceTracking = require('../property/guestDeviceTracking.model');
const IncomingSms = require('../payment/incomingSms.model');
const PendingVerification = require('../payment/pendingVerification.model');
const paymentService = require('../payment/payment.service');
const HouseHunterRequest = require('../houseHunter/houseHunter.model');
const HomeServiceBooking = require('../homeService/homeService.model');
const UserInterest = require('../notification/userInterest.model');
const SearchDemandLog = require('../chat/searchDemandLog.model');
const ChatSession = require('../chat/chatSession.model');
const CrmLead = require('../admin/crmLead.model');
const DailyGrowthReport = require('./dailyGrowthReport.model');
const AdvisorChatMessage = require('./advisorChatMessage.model');
const { formatPlatformMeta } = require('../../utils/platformHelper');

const BST_OFFSET_MS = 6 * 60 * 60 * 1000;

class GrowthAdvisorService {
  /**
   * Return 'YYYY-MM-DD' in Bangladesh Time (Asia/Dhaka, UTC+6)
   */
  getBstDateStr(date = new Date()) {
    const bst = new Date(date.getTime() + BST_OFFSET_MS);
    const y = bst.getUTCFullYear();
    const m = String(bst.getUTCMonth() + 1).padStart(2, '0');
    const d = String(bst.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * Convert a BST 'YYYY-MM-DD' into UTC { start, end } Date boundaries
   */
  getBstDayBounds(dateStr) {
    const [y, m, d] = String(dateStr).split('-').map(Number);
    const startUtcMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - BST_OFFSET_MS;
    const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;
    return {
      start: new Date(startUtcMs),
      end: new Date(endUtcMs),
    };
  }

  shiftBstDate(dateStr, deltaDays) {
    const { start } = this.getBstDayBounds(dateStr);
    return this.getBstDateStr(new Date(start.getTime() + deltaDays * 24 * 60 * 60 * 1000 + 3600 * 1000));
  }

  /**
   * Shared Gemini caller (supports generativelanguage & aiplatform keys cleanly)
   */
  async callGeminiRaw({ systemPrompt, userPrompt, expectJson = true, temperature = 0.35 }) {
    const apiKey = (env.GEMINI_API_KEY || '').trim();
    if (!apiKey) return { text: null, json: null, model: null, error: 'no_api_key' };

    const configuredModel = (env.GEMINI_MODEL || '').trim();
    const models = Array.from(
      new Set([
        ...(configuredModel ? [configuredModel] : []),
        'gemini-2.5-flash',
        'gemini-flash-latest',
        'gemini-flash-lite-latest',
        'gemini-3-flash-preview',
      ])
    );

    const endpoints = apiKey.startsWith('AQ.')
      ? ['aiplatform', 'generativelanguage']
      : ['generativelanguage', 'aiplatform'];

    const maxTokens = expectJson ? 3600 : 1400;

    for (const endpointType of endpoints) {
      let stopEndpoint = false;
      for (const model of models) {
        if (stopEndpoint) break;
        const url =
          endpointType === 'aiplatform'
            ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
            : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

        const headers = { 'Content-Type': 'application/json' };
        if (endpointType === 'generativelanguage') {
          headers['x-goog-api-key'] = apiKey;
        }

        const payloadVariants =
          endpointType === 'aiplatform'
            ? [
                {
                  systemInstruction: { parts: [{ text: systemPrompt }] },
                  contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                  generationConfig: {
                    temperature,
                    maxOutputTokens: maxTokens,
                    ...(expectJson ? { responseMimeType: 'application/json' } : {}),
                  },
                },
                {
                  contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
                  generationConfig: { temperature, maxOutputTokens: maxTokens },
                },
              ]
            : [
                {
                  systemInstruction: { parts: [{ text: systemPrompt }] },
                  contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                  generationConfig: {
                    temperature,
                    maxOutputTokens: maxTokens,
                    ...(expectJson ? { responseMimeType: 'application/json' } : {}),
                  },
                },
              ];

        for (const body of payloadVariants) {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 25000);
            const resp = await fetch(url, {
              method: 'POST',
              headers,
              body: JSON.stringify(body),
              signal: controller.signal,
            });
            clearTimeout(timer);

            if (!resp.ok) {
              if (resp.status === 401 || resp.status === 403) {
                stopEndpoint = true;
                break;
              }
              continue;
            }
            const data = await resp.json();
            const rawText =
              data?.candidates?.[0]?.content?.parts
                ?.map((p) => p.text || '')
                .join('')
                .trim() || '';
            if (!rawText) continue;

            if (!expectJson) {
              return { text: rawText, json: null, model, error: null };
            }

            let parsed = null;
            try {
              parsed = JSON.parse(rawText);
            } catch {
              const cleaned = rawText
                .replace(/^```json\s*/i, '')
                .replace(/^```\s*/i, '')
                .replace(/\s*```$/i, '')
                .trim();
              const firstBrace = cleaned.indexOf('{');
              const lastBrace = cleaned.lastIndexOf('}');
              if (firstBrace !== -1 && lastBrace > firstBrace) {
                try {
                  parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
                } catch {
                  parsed = null;
                }
              }
            }

            if (parsed && typeof parsed === 'object') {
              return { text: rawText, json: parsed, model, error: null };
            }
          } catch {
            // try next variant/model
          }
        }
      }
    }

    return { text: null, json: null, model: null, error: 'all_models_failed' };
  }

  /**
   * Collect 360-degree business snapshot across ALL BasaBondhu collections
   */
  async collect360Snapshot(reportDateStr) {
    const targetDate = reportDateStr || this.getBstDateStr(new Date());
    const { start: dayStart, end: dayEnd } = this.getBstDayBounds(targetDate);
    const yestDate = this.shiftBstDate(targetDate, -1);
    const { start: yestStart, end: yestEnd } = this.getBstDayBounds(yestDate);
    const weekStart = new Date(dayEnd.getTime() - 7 * 24 * 60 * 60 * 1000);
    const currentMonthYear = paymentService.getCurrentMonthYear(dayStart);
    const feeAmount = paymentService.getEffectiveFeeAmount();

    const [
      newUsersToday,
      newUsersYesterday,
      newUsers7d,
      totalUsers,
      activeUsersToday,
      returningUsersToday,
      webUsersToday,
      appUsersToday,
      bothPlatformUsersTotal,
      paidUsersMonthTotal,
      smsTodayList,
      smsYesterdayList,
      pendingVerifToday,
      hhTodayList,
      hhPaidTodayCount,
      hhPendingTotal,
      hhStuckTotal,
      hsTodayCount,
      hsUnquotedTotal,
      newPropsToday,
      totalActiveProps,
      realPhotoPropsCount,
      openReportsCount,
      missedDemandsToday,
      chatSessionsToday,
      recentMissedDemands7d,
      recentCrmLeads,
      recentChatsRaw,
      limitDevicesMonth,
      recentInterests,
      activePropsByArea,
      pastReports,
    ] = await Promise.all([
      User.countDocuments({ createdAt: { $gte: dayStart, $lt: dayEnd } }),
      User.countDocuments({ createdAt: { $gte: yestStart, $lt: yestEnd } }),
      User.countDocuments({ createdAt: { $gte: weekStart, $lt: dayEnd } }),
      User.countDocuments({}),
      User.countDocuments({ lastActiveAt: { $gte: dayStart, $lt: dayEnd } }),
      User.countDocuments({ createdAt: { $lt: dayStart }, lastActiveAt: { $gte: dayStart, $lt: dayEnd } }),
      User.countDocuments({ lastWebActiveAt: { $gte: dayStart, $lt: dayEnd } }),
      User.countDocuments({
        lastActiveAt: { $gte: dayStart, $lt: dayEnd },
        $or: [{ lastPlatform: 'app' }, { lastPlatform: { $exists: false } }],
      }),
      User.countDocuments({ platformsUsed: { $all: ['app', 'web'] } }),
      User.countDocuments({ isPaid: true, paidMonth: currentMonthYear }),
      IncomingSms.find({ receivedAt: { $gte: dayStart, $lt: dayEnd } }).lean(),
      IncomingSms.find({ receivedAt: { $gte: yestStart, $lt: yestEnd } }).lean(),
      PendingVerification.find({ createdAt: { $gte: dayStart, $lt: dayEnd }, status: 'WAITING' }).lean(),
      HouseHunterRequest.find({ createdAt: { $gte: dayStart, $lt: dayEnd } }).lean(),
      HouseHunterRequest.countDocuments({
        paidAt: { $gte: dayStart, $lt: dayEnd },
        status: { $in: ['PAID_ACTIVE', 'HOUSES_SHOWN', 'CLIENT_APPROVED', 'COMPLETED'] },
      }),
      HouseHunterRequest.countDocuments({ status: { $in: ['PENDING', 'CONTACTED'] } }),
      HouseHunterRequest.countDocuments({
        status: 'PAID_ACTIVE',
        claimedByFinder: null,
      }),
      HomeServiceBooking.countDocuments({ createdAt: { $gte: dayStart, $lt: dayEnd } }),
      HomeServiceBooking.countDocuments({ status: { $in: ['pending', 'PENDING'] }, quotedPrice: { $lte: 0 } }),
      Property.countDocuments({ createdAt: { $gte: dayStart, $lt: dayEnd } }),
      Property.countDocuments({ isActive: true, isCommunityPaused: { $ne: true } }),
      Property.countDocuments({ isActive: true, isDefaultBanner: { $ne: true } }),
      PropertyReport.countDocuments({ status: { $in: ['pending', 'PENDING', undefined] } }),
      SearchDemandLog.countDocuments({ createdAt: { $gte: dayStart, $lt: dayEnd }, matchedCount: 0 }),
      ChatSession.countDocuments({ updatedAt: { $gte: dayStart, $lt: dayEnd } }),
      SearchDemandLog.find({ createdAt: { $gte: weekStart, $lt: dayEnd }, matchedCount: 0 })
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
      CrmLead.find({ updatedAt: { $gte: weekStart } })
        .sort({ updatedAt: -1 })
        .limit(60)
        .lean(),
      ChatSession.find({ updatedAt: { $gte: new Date(dayEnd.getTime() - 48 * 3600 * 1000) } })
        .sort({ updatedAt: -1 })
        .limit(25)
        .populate('userId', 'name phoneNumber isPaid')
        .lean(),
      GuestDeviceTracking.find({ monthYear: currentMonthYear, count: { $gte: 2 } })
        .sort({ lastViewedAt: -1 })
        .limit(60)
        .populate('userId', 'name phoneNumber isPaid paidMonth lastActiveAt platformsUsed lastPlatform')
        .lean(),
      UserInterest.find({ lastActiveAt: { $gte: new Date(dayEnd.getTime() - 72 * 3600 * 1000) }, 'viewedProperties.0': { $exists: true } })
        .sort({ lastActiveAt: -1 })
        .limit(60)
        .populate('userId', 'name phoneNumber isPaid paidMonth lastActiveAt platformsUsed lastPlatform createdAt')
        .lean(),
      Property.aggregate([
        { $match: { isActive: true, isCommunityPaused: { $ne: true } } },
        { $group: { _id: '$area', count: { $sum: 1 } } },
      ]),
      DailyGrowthReport.find({ reportDate: { $lt: targetDate } })
        .sort({ reportDate: -1 })
        .limit(3)
        .lean(),
    ]);

    // Revenue & Paid breakdowns
    const claimedSmsToday = smsTodayList.filter((s) => s.isClaimed);
    const subPaidTodayCount = claimedSmsToday.filter((s) => Number(s.amount || 0) < 900).length;
    const smsRevenueToday = smsTodayList.reduce((acc, s) => acc + (Number(s.amount) || 0), 0);
    const smsRevenueYesterday = smsYesterdayList.reduce((acc, s) => acc + (Number(s.amount) || 0), 0);

    const limitReachedTodayCount = limitDevicesMonth.filter(
      (g) => g.lastViewedAt && new Date(g.lastViewedAt) >= dayStart && new Date(g.lastViewedAt) < dayEnd
    ).length;

    // Area supply map
    const supplyMap = new Map();
    for (const row of activePropsByArea) {
      if (row._id) supplyMap.set(String(row._id).toLowerCase(), row.count);
    }

    // Missed demand supply gaps (last 7 days)
    const areaDemandStats = {};
    for (const d of recentMissedDemands7d) {
      const area = (d.area || '').trim();
      if (!area) continue;
      if (!areaDemandStats[area]) {
        areaDemandStats[area] = {
          area,
          missedCount7d: 0,
          missedToday: 0,
          budgets: [],
          tenants: {},
        };
      }
      areaDemandStats[area].missedCount7d++;
      if (new Date(d.createdAt) >= dayStart && new Date(d.createdAt) < dayEnd) {
        areaDemandStats[area].missedToday++;
      }
      if (Number(d.budgetMax) > 0) areaDemandStats[area].budgets.push(Number(d.budgetMax));
      const tt = d.tenantType || (d.isMess ? 'Mess' : 'Any');
      areaDemandStats[area].tenants[tt] = (areaDemandStats[area].tenants[tt] || 0) + 1;
    }

    const supplyGapAreas = Object.values(areaDemandStats)
      .map((a) => {
        const avgBudget = a.budgets.length
          ? Math.round(a.budgets.reduce((x, y) => x + y, 0) / a.budgets.length)
          : 0;
        const topTenant =
          Object.entries(a.tenants).sort((x, y) => y[1] - x[1])[0]?.[0] || 'Family';
        const activeSupply = supplyMap.get(a.area.toLowerCase()) || 0;
        return {
          area: a.area,
          missedCount7d: a.missedCount7d,
          missedToday: a.missedToday,
          activeSupply,
          avgBudget,
          topTenant,
        };
      })
      .sort((a, b) => b.missedCount7d - a.missedCount7d)
      .slice(0, 8);

    // Map CRM leads by phone for fast lookup & objection mining
    const crmByPhone = new Map();
    const objectionFreq = {};
    const recentCallNotes = [];
    let crmCallNotesToday = 0;

    for (const lead of recentCrmLeads) {
      if (lead.phoneNumber) crmByPhone.set(lead.phoneNumber, lead);
      for (const tag of lead.objectionTags || []) {
        objectionFreq[tag] = (objectionFreq[tag] || 0) + 1;
      }
      for (const n of (lead.notes || []).slice(-3)) {
        const dt = new Date(n.createdAt || lead.updatedAt);
        if (dt >= dayStart && dt < dayEnd) crmCallNotesToday++;
        recentCallNotes.push({
          phone: lead.phoneNumber,
          name: lead.userName || 'গ্রাহক',
          status: lead.leadStatus,
          tags: lead.objectionTags || [],
          note: n.text,
          at: dt,
        });
      }
    }
    recentCallNotes.sort((a, b) => b.at - a.at);

    const topObjectionTags = Object.entries(objectionFreq)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tag, count]) => ({ tag, count }));

    // ─── SMART LEAD SCORING: HOT CALL LIST & PRIORITY WHATSAPP LIST ───
    const candidateMap = new Map();
    const ensureCandidate = (phone, base = {}) => {
      const clean = String(phone || '').replace(/\D/g, '');
      if (!/^01[3-9]\d{8}$/.test(clean)) return null;
      if (!candidateMap.has(clean)) {
        const crm = crmByPhone.get(clean);
        candidateMap.set(clean, {
          phone: clean,
          name: base.name || crm?.userName || 'গ্রাহক',
          userId: base.userId || (crm?.userId ? String(crm.userId) : ''),
          score: 0,
          reasons: [],
          area: base.area || '',
          tenantType: base.tenantType || '',
          avgBudget: base.avgBudget || 0,
          viewedCount: base.viewedCount || 0,
          limitReached: false,
          hasPendingPayment: false,
          hasHouseHunterPending: false,
          isPaid: Boolean(base.isPaid),
          platformLabel: base.platformLabel || 'App',
          lastPlatformLabel: base.lastPlatformLabel || 'App',
          lastActiveAt: base.lastActiveAt || null,
          leadStatus: crm?.leadStatus || 'NEW',
          latestNote: crm?.latestNote || '',
          objectionTags: crm?.objectionTags || [],
          callCount: crm?.callCount || (crm?.notes?.length || 0),
        });
      }
      const c = candidateMap.get(clean);
      if (base.name && (c.name === 'গ্রাহক' || !c.name)) c.name = base.name;
      if (base.userId && !c.userId) c.userId = base.userId;
      if (base.area && !c.area) c.area = base.area;
      if (base.tenantType && !c.tenantType) c.tenantType = base.tenantType;
      if (base.avgBudget && !c.avgBudget) c.avgBudget = base.avgBudget;
      if (base.viewedCount > c.viewedCount) c.viewedCount = base.viewedCount;
      if (base.isPaid) c.isPaid = true;
      if (base.platformLabel) c.platformLabel = base.platformLabel;
      if (base.lastPlatformLabel) c.lastPlatformLabel = base.lastPlatformLabel;
      if (base.lastActiveAt && (!c.lastActiveAt || new Date(base.lastActiveAt) > new Date(c.lastActiveAt))) {
        c.lastActiveAt = base.lastActiveAt;
      }
      return c;
    };

    // 1. Unmatched Pending Payments (HIGHEST buying intent!)
    for (const pv of pendingVerifToday) {
      const c = ensureCandidate(pv.phoneNumber, { lastActiveAt: pv.createdAt });
      if (c) {
        c.hasPendingPayment = true;
        c.score += 55;
        c.reasons.push(pv.type === 'HOUSE_HUNTER' ? '১,০০০৳ পেমেন্ট আটকে আছে' : '১০০৳ পেমেন্ট পেন্ডিং/অসম্পূর্ণ');
      }
    }

    // 2. Pending / Unpaid 1,000 TK House Hunter Requests
    const pendingHhDocs = await HouseHunterRequest.find({
      status: { $in: ['PENDING', 'CONTACTED'] },
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    for (const hh of pendingHhDocs) {
      const c = ensureCandidate(hh.phone, {
        name: hh.name,
        userId: hh.user ? String(hh.user) : '',
        area: hh.targetArea,
        tenantType: hh.tenantType,
        avgBudget: hh.budgetMax,
        lastActiveAt: hh.createdAt,
        platformLabel: hh.sourcePlatform === 'web' ? 'Website' : 'App',
        lastPlatformLabel: hh.sourcePlatform === 'web' ? 'Website' : 'App',
      });
      if (c) {
        c.hasHouseHunterPending = true;
        c.score += 48;
        c.reasons.push(`১,০০০৳ টিম সার্ভিস রিকোয়েস্ট (${hh.targetArea || 'ঢাকা'})`);
      }
    }

    // 3. Limit Reached Devices with Identified Phone
    for (const gd of limitDevicesMonth) {
      const u = gd.userId && typeof gd.userId === 'object' ? gd.userId : null;
      const phone = u?.phoneNumber || gd.phoneNumber;
      const isPaid = Boolean(u?.isPaid && u?.paidMonth === currentMonthYear);
      const pm = u ? formatPlatformMeta(u) : null;
      const c = ensureCandidate(phone, {
        name: u?.name || gd.userName || 'গ্রাহক',
        userId: u?._id ? String(u._id) : '',
        viewedCount: gd.count || 0,
        isPaid,
        platformLabel: pm?.platformLabel,
        lastPlatformLabel: pm?.lastPlatformLabel,
        lastActiveAt: gd.lastViewedAt,
      });
      if (c && !c.isPaid) {
        c.limitReached = true;
        c.score += 40;
        c.reasons.push(`ফ্রি লিমিট শেষ (${gd.count}টি নম্বর দেখেছে)`);
      }
    }

    // 4. High-Engagement Property Viewers (last 72h)
    for (const ui of recentInterests) {
      const u = ui.userId && typeof ui.userId === 'object' ? ui.userId : null;
      if (!u || !u.phoneNumber) continue;
      const isPaid = Boolean(u.isPaid && u.paidMonth === currentMonthYear);
      const pm = formatPlatformMeta(u, ui);
      const views = (ui.viewedProperties || []).length;
      const c = ensureCandidate(u.phoneNumber, {
        name: u.name,
        userId: String(u._id),
        area: ui.summary?.primaryArea || '',
        tenantType: ui.summary?.primaryTenantType || '',
        avgBudget: ui.summary?.avgBudget || 0,
        viewedCount: views,
        isPaid,
        platformLabel: pm.platformLabel,
        lastPlatformLabel: pm.lastPlatformLabel,
        lastActiveAt: ui.lastActiveAt,
      });
      if (c && !c.isPaid) {
        if (views >= 5) {
          c.score += 28;
          c.reasons.push(`${views}টি বাসা দেখেছে (${ui.summary?.primaryArea || 'ঢাকা'})`);
        } else if (views >= 2) {
          c.score += 14;
          c.reasons.push(`${views}টি বাসা দেখেছে`);
        }
        if (ui.lastActiveAt && new Date(ui.lastActiveAt) >= dayStart) {
          c.score += 15;
          c.reasons.push('আজকে অ্যাক্টিভ');
        }
      }
    }

    // 5. CRM Priority & Follow-up Boost
    for (const c of candidateMap.values()) {
      const crm = crmByPhone.get(c.phone);
      if (crm) {
        if (crm.priority === 'URGENT') {
          c.score += 22;
          c.reasons.push('CRM জরুরি লিড');
        } else if (crm.priority === 'HIGH') {
          c.score += 12;
        }
        if (crm.leadStatus === 'PAYMENT_PENDING' || crm.leadStatus === 'INTERESTED') {
          c.score += 18;
          c.reasons.push(crm.leadStatus === 'PAYMENT_PENDING' ? 'টাকা পাঠাবে বলেছে' : 'আগ্রহী লিড');
        }
        if (crm.leadStatus === 'CLOSED_RENTED' || crm.leadStatus === 'LOST_NOT_INTERESTED') {
          c.score = -100;
        }
      }
      c.reasons = Array.from(new Set(c.reasons)).slice(0, 3);
    }

    const activeCandidates = Array.from(candidateMap.values())
      .filter((c) => !c.isPaid && c.score > 0)
      .sort((a, b) => b.score - a.score);

    const priorityCallList = activeCandidates.slice(0, 12);

    // Priority WhatsApp List (warm/interested leads + missed demand leads with phone)
    const waList = [];
    const waSeen = new Set();
    for (const c of activeCandidates) {
      if (waList.length >= 10) break;
      if (waSeen.has(c.phone)) continue;
      waSeen.add(c.phone);
      const areaTxt = c.area ? `${c.area} এলাকায়` : 'আপনার পছন্দের এলাকায়';
      const suggestedMessage = c.hasHouseHunterPending
        ? `আসসালামু আলাইকুম ${c.name} ভাই/আপু, বাসাবন্ধু (BasaBondhu) থেকে বলছি। আপনি ${areaTxt} বাসা খুঁজে দেওয়ার ১,০০০৳ টিম সার্ভিসের জন্য রিকোয়েস্ট দিয়েছিলেন। আপনার চাহিদা অনুযায়ী কাজ শুরু করতে আমাদের সাথে একটু কথা বলবেন কি?`
        : c.limitReached
        ? `আসসালামু আলাইকুম ${c.name} ভাই/আপু, বাসাবন্ধু থেকে শুভেচ্ছা! দেখলাম আপনি ${areaTxt} বেশ কয়েকটি বাসা দেখেছেন। মাত্র ${feeAmount} টাকায় পুরো মাস আনলিমিটেড বাড়িওয়ালার নম্বর আনলক করতে পারবেন (কোনো দালাল ফি নেই)। কোনো সাহায্য লাগলে জানাবেন!`
        : `আসসালামু আলাইকুম ${c.name} ভাই/আপু, বাসাবন্ধু (BasaBondhu) থেকে শুভেচ্ছা! আমাদের অ্যাপে প্রতিদিন ${areaTxt} নতুন নতুন ভেরিফায়েড বাসা পোস্ট হচ্ছে। আপনার পছন্দের বাজেট ও এলাকা জানালে আমি সেরা কয়েকটি বাসার পোস্ট আইডি এখনই পাঠিয়ে দিচ্ছি।`;

      waList.push({
        phone: c.phone,
        name: c.name,
        userId: c.userId,
        area: c.area || 'ঢাকা',
        avgBudget: c.avgBudget || 0,
        reason: c.reasons[0] || 'অ্যাক্টিভ কাস্টমার',
        platformLabel: c.platformLabel,
        suggestedMessage,
      });
    }

    // Extract recent customer chat snippets for Gemini Voice Mining
    const customerChatSnippets = [];
    for (const s of recentChatsRaw) {
      const userMsgs = (s.messages || [])
        .filter((m) => m.role === 'user' && m.text)
        .slice(-2)
        .map((m) => String(m.text).slice(0, 120));
      if (userMsgs.length) {
        customerChatSnippets.push({
          area: s.state?.area || '',
          budget: s.state?.budgetMax || 0,
          messages: userMsgs,
        });
      }
    }

    const freeToPaidRatePct =
      activeUsersToday > 0
        ? Number((((subPaidTodayCount + hhPaidTodayCount) / activeUsersToday) * 100).toFixed(1))
        : 0;
    const realPhotoRatioPct =
      totalActiveProps > 0 ? Math.round((realPhotoPropsCount / totalActiveProps) * 100) : 0;

    const metrics = {
      reportDate: targetDate,
      feeAmount,
      newUsersToday,
      newUsersYesterday,
      newUsers7dAvg: Math.round((newUsers7d / 7) * 10) / 10,
      totalUsers,
      activeUsersToday,
      returningUsersToday,
      webUsersToday,
      appUsersToday,
      bothPlatformUsersTotal,
      subPaidTodayCount,
      paidUsersMonthTotal,
      hhNewTodayCount: hhTodayList.length,
      hhPaidTodayCount,
      hhPendingTotal,
      hhStuckTotal,
      hsTodayCount,
      hsUnquotedTotal,
      smsRevenueToday,
      smsRevenueYesterday,
      pendingPaymentsUnmatchedToday: pendingVerifToday.length,
      freeToPaidRatePct,
      limitReachedTodayCount,
      totalLimitReachedMonth: limitDevicesMonth.length,
      newPropsToday,
      totalActiveProps,
      realPhotoRatioPct,
      openReportsCount,
      missedDemandsToday,
      chatSessionsToday,
      crmCallNotesToday,
      topObjectionTags,
    };

    return {
      reportDate: targetDate,
      metrics,
      priorityCallList,
      priorityWhatsappList: waList,
      supplyGapAreas,
      recentCallNotes: recentCallNotes.slice(0, 20),
      customerChatSnippets: customerChatSnippets.slice(0, 18),
      pastReports,
    };
  }

  /**
   * Deterministic fallback report if Gemini is unavailable (always accurate & rich!)
   */
  buildFallbackAnalysis(snapshot) {
    const m = snapshot.metrics;
    let score = 58;
    if (m.newUsersToday >= m.newUsersYesterday && m.newUsersToday > 0) score += 8;
    if (m.subPaidTodayCount + m.hhPaidTodayCount > 0) score += 12;
    if (m.hhPaidTodayCount > 0) score += 8;
    if (m.missedDemandsToday > 15) score -= 8;
    if (m.pendingPaymentsUnmatchedToday > 0) score -= 6;
    if (m.hhStuckTotal > 0) score -= 6;
    score = Math.max(25, Math.min(96, score));

    const healthGrade =
      score >= 80 ? 'চমৎকার' : score >= 65 ? 'ভালো' : score >= 48 ? 'সতর্কতা' : 'জরুরি অ্যাকশন';

    const topGap = snapshot.supplyGapAreas[0];
    const topObj = m.topObjectionTags[0];

    const wins = [];
    if (m.newUsersToday > 0) {
      wins.push(`আজ নতুন ${m.newUsersToday} জন ইউজার যুক্ত হয়েছে (গতকাল ছিল ${m.newUsersYesterday} জন)।`);
    }
    if (m.smsRevenueToday > 0) {
      wins.push(`আজ মোট ৳${m.smsRevenueToday.toLocaleString('en-US')} পেমেন্ট এসেছে (${m.subPaidTodayCount} জন সাবস্ক্রিপশন, ${m.hhPaidTodayCount} জন ১,০০০৳ টিম সার্ভিস)।`);
    }
    if (m.totalActiveProps > 0) {
      wins.push(`মোট ${m.totalActiveProps}টি অ্যাক্টিভ বাসা লাইভ আছে (আজ নতুন ${m.newPropsToday}টি যুক্ত হয়েছে)।`);
    }
    if (wins.length === 0) wins.push('অ্যাপ ও ওয়েবসাইট সচল আছে এবং লিড ট্র্যাকিং চালু আছে।');

    const mistakesAndLeaks = [];
    if (m.pendingPaymentsUnmatchedToday > 0) {
      mistakesAndLeaks.push({
        title: 'পেমেন্ট করতে গিয়ে ইউজার আটকে গেছে',
        detail: `আজ ${m.pendingPaymentsUnmatchedToday} জন পেমেন্ট সাবমিট করেও SMS ম্যাচ হয়নি। এদের দ্রুত কল করলে ইনস্ট্যান্ট সেল ক্লোজ হবে।`,
        impact: 'হাই রেভিনিউ লিক',
        fix: 'হট কল লিস্টের শীর্ষে থাকা পেন্ডিং পেমেন্ট কাস্টমারদের এখনই কল করুন।',
      });
    }
    if (m.limitReachedTodayCount > 0 && m.subPaidTodayCount < m.limitReachedTodayCount) {
      mistakesAndLeaks.push({
        title: 'লিমিট শেষ হওয়া ইউজার পেইডে কনভার্ট হচ্ছে না',
        detail: `আজ ${m.limitReachedTodayCount} জন লিমিট শেষ করেছে কিন্তু পেইড হয়েছে ${m.subPaidTodayCount} জন।`,
        impact: 'কনভার্সন ড্রপ',
        fix: 'লিমিট শেষ হওয়ার ১ ঘণ্টার মধ্যেই কল/WhatsApp-এ ম্যাচিং বাসার পোস্ট আইডি পাঠিয়ে কনভার্ট করুন।',
      });
    }
    if (topGap) {
      mistakesAndLeaks.push({
        title: `${topGap.area} এলাকায় বাসার ঘাটতি`,
        detail: `গত ৭ দিনে ${topGap.area} এলাকায় ${topGap.missedCount7d} বার ইউজার বাসা না পেয়ে ফিরে গেছে (বর্তমান সাপ্লাই: ${topGap.activeSupply}টি)।`,
        impact: 'ইউজার ড্রপ-অফ',
        fix: `আগামীকাল ${topGap.area} এলাকায় ${topGap.topTenant} ক্যাটাগরির (গড় বাজেট ~৳${topGap.avgBudget || 12000}) অন্তত ১০টি নতুন বাসা যুক্ত করুন।`,
      });
    }
    if (m.realPhotoRatioPct < 35) {
      mistakesAndLeaks.push({
        title: 'আসল ছবিসহ বাসার অনুপাত কম',
        detail: `বর্তমানে মাত্র ${m.realPhotoRatioPct}% বাসায় আসল ছবি আছে। আসল ছবি না থাকলে ইউজার পেমেন্ট করতে দ্বিধা করে।`,
        impact: 'ট্রাস্ট ও কনভার্সন কম',
        fix: 'ফিল্ড এজেন্ট ও ফেসবুক সোর্স থেকে প্রতিদিন কমপক্ষে ১০টি আসল ছবিসহ বাসা আপলোড করুন।',
      });
    }

    const callNoteInsights = [];
    if (topObj) {
      callNoteInsights.push(`কল নোটে সবচেয়ে বেশি উঠে আসা বিষয়: "${topObj.tag}" (${topObj.count} বার)।`);
    }
    if (snapshot.recentCallNotes.length > 0) {
      callNoteInsights.push(`গত ৭ দিনে মোট ${snapshot.recentCallNotes.length}টি কল নোট যুক্ত হয়েছে — নিয়মিত কল নোট দিলে AI আরও সূক্ষ্ম বিজনেস প্যাটার্ন ধরতে পারবে।`);
    } else {
      callNoteInsights.push('এখনো পর্যাপ্ত কল নোট যুক্ত হয়নি। প্রতিদিন কাস্টমারদের কল করে নিচে "কল নোট" যোগ করলে AI আপনাকে বলে দেবে মানুষ ঠিক কী কারণে পেমেন্ট করছে না।');
    }

    const tomorrowActionPlan = [
      {
        id: 'task_1',
        title: `হট কল লিস্টের শীর্ষ ${Math.min(5, snapshot.priorityCallList.length || 5)} জন কাস্টমারকে কল করে নোট যুক্ত করুন`,
        category: 'sales',
        reason: 'এরা ইতিমধ্যেই বাসা খুঁজেছে বা লিমিট শেষ করেছে — সবচেয়ে দ্রুত পেইড হবে।',
        priority: 'HIGH',
        done: false,
      },
      {
        id: 'task_2',
        title: topGap
          ? `${topGap.area} এলাকায় ১০টি নতুন ${topGap.topTenant} বাসা যুক্ত করুন`
          : 'বেশি সার্চ হওয়া এলাকায় ১০টি নতুন ভেরিফায়েড বাসা যুক্ত করুন',
        category: 'supply',
        reason: 'মিসড ডিমান্ড কমালে ইউজার রিটেনশন দ্রুত বাড়বে।',
        priority: 'HIGH',
        done: false,
      },
      {
        id: 'task_3',
        title: `হোয়াটসঅ্যাপ লিস্টের ${Math.min(8, snapshot.priorityWhatsappList.length || 5)} জনকে ম্যাচিং বাসার আইডি পাঠান`,
        category: 'growth',
        reason: 'ফলো-আপ মেসেজে ঘুমিয়ে পড়া ইউজার ফিরে আসে।',
        priority: 'MEDIUM',
        done: false,
      },
    ];

    const featureRecommendations = [
      {
        title: 'আসল ছবিসহ বাসাগুলো ফিডের উপরে র‍্যাংক করা',
        priority: 'HIGH',
        why: 'আসল ছবি দেখলে ইউজারের বিশ্বাস বাড়ে এবং পেমেন্ট কনভার্সন ২-৩ গুণ হয়।',
        expectedImpact: '+৩০% পেইড কনভার্সন',
      },
      {
        title: 'পেইড হওয়ার সাথে সাথে ১,০০০৳ টিম সার্ভিসের সফট আপসেল',
        priority: 'MEDIUM',
        why: 'যারা ৩ দিনেও বাসা পায় না তারা সহজেই ১,০০০৳ টিম সার্ভিস নিতে চায়।',
        expectedImpact: 'হাই-টিকেট আয় বৃদ্ধি',
      },
    ];

    return {
      aiAnalysis: {
        healthScore: score,
        healthGrade,
        executiveSummary: `আজ (${m.reportDate}) নতুন ${m.newUsersToday} জন ইউজার এসেছে, অ্যাক্টিভ ছিল ${m.activeUsersToday} জন (অ্যাপ: ${m.appUsersToday}, ওয়েব: ${m.webUsersToday}) এবং মোট ৳${m.smsRevenueToday.toLocaleString('en-US')} পেমেন্ট এসেছে। ${m.missedDemandsToday}টি সার্চে বাসা পাওয়া যায়নি এবং ${snapshot.priorityCallList.length} জন হট লিড কল করার জন্য প্রস্তুত।`,
        wins,
        mistakesAndLeaks,
        callNoteInsights,
        featureRecommendations,
        marketingIdea: topGap
          ? `"${topGap.area} এলাকায় দালাল ছাড়াই ভেরিফায়েড ${topGap.topTenant} বাসা! রোদে ঘুরে সময় নষ্ট না করে ঘরে বসে সরাসরি বাড়িওয়ালার নম্বর নিন BasaBondhu অ্যাপ ও basabondhu.com-এ।"`
          : '"ঢাকায় দালাল ছাড়াই ১,০০০+ ভেরিফায়েড বাসা ও মেস সিট! সাথে ১,০০০৳ টিম সার্ভিস — এখনই দেখুন basabondhu.com-এ।"',
        yesterdayReview: snapshot.pastReports[0]
          ? `গত রিপোর্টের (${snapshot.pastReports[0].reportDate}) হেলথ স্কোর ছিল ${snapshot.pastReports[0].aiAnalysis?.healthScore || 0}/100।`
          : 'এটি প্রথম গ্রোথ রিপোর্ট — আগামীকাল থেকে AI প্রতিদিনের তুলনা ও টাস্ক ফলো-আপ করবে।',
      },
      tomorrowActionPlan,
    };
  }

  /**
   * Generate Full Daily Growth Report (Nightly Cron or Manual Run)
   */
  async generateDailyReport({ reportDate = null, triggerSource = 'manual' } = {}) {
    const targetDate = reportDate || this.getBstDateStr(new Date());
    const snapshot = await this.collect360Snapshot(targetDate);

    // Compact context for Gemini Chief Growth Officer
    const pastSummary = (snapshot.pastReports || []).map((r) => ({
      date: r.reportDate,
      score: r.aiAnalysis?.healthScore,
      newUsers: r.metrics?.newUsersToday,
      revenue: r.metrics?.smsRevenueToday,
      tasksDone: (r.tomorrowActionPlan || []).filter((t) => t.done).map((t) => t.title),
      tasksMissed: (r.tomorrowActionPlan || []).filter((t) => !t.done).map((t) => t.title),
      founderNotes: (r.founderNotes || []).map((n) => `${n.text}${n.spendAmount ? ` (খরচ ৳${n.spendAmount})` : ''}`),
    }));

    const existingTodayDoc = await DailyGrowthReport.findOne({ reportDate: targetDate }).lean();
    const todayFounderNotes = (existingTodayDoc?.founderNotes || []).map(
      (n) => `${n.text}${n.spendAmount ? ` (খরচ ৳${n.spendAmount})` : ''}`
    );

    const systemPrompt = [
      'You are the Chief Growth Officer (CGO) & PropTech Business Advisor for "BasaBondhu" (বাসাবন্ধু) — Bangladesh\'s NoBroker-style rental platform (Mobile App + basabondhu.com Website).',
      'Business Model: 0% brokerage rental listings (1,000+ houses), ৳100/month Unlimited Contact Subscription (bKash/Nagad SMS auto-verify), ৳1,000 House Hunter Assisted Team Service (7-day guarantee), Home Services (shifting/AC/electrician/plumber), Mess Meal Tracker & Family Expense Tracker.',
      'Your job: Critically audit ALL today\'s metrics, call notes, customer objections, AI chat transcripts, supply gaps, and founder notes — be brutally honest, practical, specific, and data-driven like a world-class startup growth expert. Write ALL output in crisp, natural Bengali.',
      'Do NOT invent fake numbers. Reference exact areas, exact counts, and exact objections from the provided data.',
      'Respond ONLY with valid JSON matching this exact schema:',
      '{',
      '  "healthScore": number (0-100),',
      '  "healthGrade": "চমৎকার"|"ভালো"|"সতর্কতা"|"জরুরি অ্যাকশন",',
      '  "executiveSummary": "3-4 sentence crisp executive summary in Bengali citing key numbers",',
      '  "yesterdayReview": "1-2 sentences reviewing yesterday\'s progress, completed vs missed tasks, and founder notes ROI",',
      '  "wins": ["2-4 concise bullet strings of what went well today"],',
      '  "mistakesAndLeaks": [{"title": "...", "detail": "...", "impact": "...", "fix": "..."}],',
      '  "callNoteInsights": ["2-4 insights mined from CRM call notes, objection tags & customer chats"],',
      '  "featureRecommendations": [{"title": "...", "priority": "HIGH"|"MEDIUM", "why": "...", "expectedImpact": "..."}],',
      '  "tomorrowActionPlan": [{"id": "task_1", "title": "...", "category": "sales"|"supply"|"product"|"marketing"|"growth", "reason": "...", "priority": "HIGH"|"MEDIUM"}],',
      '  "marketingIdea": "One ready-to-post Bengali Facebook/WhatsApp growth campaign idea for tomorrow based on today\'s hot demand"',
      '}',
    ].join('\n');

    const userPrompt = JSON.stringify({
      todayMetrics: snapshot.metrics,
      supplyGapAreas: snapshot.supplyGapAreas,
      topCallLeadsCount: snapshot.priorityCallList.length,
      topCallLeadsSample: snapshot.priorityCallList.slice(0, 6).map((c) => ({
        name: c.name,
        area: c.area,
        reasons: c.reasons,
        latestNote: c.latestNote,
        tags: c.objectionTags,
      })),
      recentCallNotes: snapshot.recentCallNotes.slice(0, 15).map((n) => ({
        status: n.status,
        tags: n.tags,
        note: n.note,
      })),
      customerChatSnippets: snapshot.customerChatSnippets.slice(0, 12),
      todayFounderNotes,
      last3DaysReports: pastSummary,
    });

    const geminiResp = await this.callGeminiRaw({
      systemPrompt,
      userPrompt,
      expectJson: true,
      temperature: 0.35,
    });

    const fallback = this.buildFallbackAnalysis(snapshot);
    let aiAnalysis = fallback.aiAnalysis;
    let tomorrowActionPlan = fallback.tomorrowActionPlan;
    let aiModelUsed = 'rule_engine';

    if (geminiResp.json) {
      const g = geminiResp.json;
      aiModelUsed = geminiResp.model || 'gemini';
      aiAnalysis = {
        healthScore: Math.max(0, Math.min(100, Number(g.healthScore) || fallback.aiAnalysis.healthScore)),
        healthGrade: String(g.healthGrade || fallback.aiAnalysis.healthGrade),
        executiveSummary: String(g.executiveSummary || fallback.aiAnalysis.executiveSummary),
        yesterdayReview: String(g.yesterdayReview || fallback.aiAnalysis.yesterdayReview),
        wins: Array.isArray(g.wins) && g.wins.length ? g.wins.map(String) : fallback.aiAnalysis.wins,
        mistakesAndLeaks:
          Array.isArray(g.mistakesAndLeaks) && g.mistakesAndLeaks.length
            ? g.mistakesAndLeaks.slice(0, 5)
            : fallback.aiAnalysis.mistakesAndLeaks,
        callNoteInsights:
          Array.isArray(g.callNoteInsights) && g.callNoteInsights.length
            ? g.callNoteInsights.map(String)
            : fallback.aiAnalysis.callNoteInsights,
        featureRecommendations:
          Array.isArray(g.featureRecommendations) && g.featureRecommendations.length
            ? g.featureRecommendations.slice(0, 4)
            : fallback.aiAnalysis.featureRecommendations,
        marketingIdea: String(g.marketingIdea || fallback.aiAnalysis.marketingIdea),
      };

      if (Array.isArray(g.tomorrowActionPlan) && g.tomorrowActionPlan.length) {
        // Preserve already-completed statuses if re-running same day
        const existingDoneMap = new Map(
          (existingTodayDoc?.tomorrowActionPlan || []).map((t) => [t.title, Boolean(t.done)])
        );
        tomorrowActionPlan = g.tomorrowActionPlan.slice(0, 6).map((t, idx) => ({
          id: String(t.id || `task_${idx + 1}`),
          title: String(t.title || '').trim(),
          category: String(t.category || 'growth'),
          reason: String(t.reason || '').trim(),
          priority: ['HIGH', 'MEDIUM', 'LOW'].includes(t.priority) ? t.priority : 'HIGH',
          done: existingDoneMap.get(String(t.title || '').trim()) || false,
          completedAt: null,
        })).filter((t) => t.title);
      }
    }

    const updated = await DailyGrowthReport.findOneAndUpdate(
      { reportDate: targetDate },
      {
        $set: {
          reportDate: targetDate,
          generatedAt: new Date(),
          generatedBy: triggerSource,
          aiModelUsed,
          metrics: snapshot.metrics,
          priorityCallList: snapshot.priorityCallList,
          priorityWhatsappList: snapshot.priorityWhatsappList,
          supplyGapAreas: snapshot.supplyGapAreas,
          aiAnalysis,
          tomorrowActionPlan,
        },
        $setOnInsert: {
          founderNotes: [],
        },
      },
      { upsert: true, new: true }
    ).lean();

    return updated;
  }

  /**
   * Fetch latest report (or specific date); auto-generates if none exists yet!
   */
  async getReport({ date = '' } = {}) {
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const doc = await DailyGrowthReport.findOne({ reportDate: date }).lean();
      if (doc) return doc;
      return this.generateDailyReport({ reportDate: date, triggerSource: 'manual' });
    }

    const latest = await DailyGrowthReport.findOne({}).sort({ reportDate: -1 }).lean();
    if (latest) return latest;

    // First-time ever run: generate today's report immediately
    return this.generateDailyReport({
      reportDate: this.getBstDateStr(new Date()),
      triggerSource: 'manual',
    });
  }

  /**
   * Return 14-day history summary for trend chart & date picker
   */
  async getHistory(limit = 14) {
    const rows = await DailyGrowthReport.find({})
      .sort({ reportDate: -1 })
      .limit(Math.min(30, Math.max(1, Number(limit) || 14)))
      .select('reportDate generatedAt generatedBy aiModelUsed metrics aiAnalysis.healthScore aiAnalysis.healthGrade tomorrowActionPlan')
      .lean();

    return rows.map((r) => ({
      reportDate: r.reportDate,
      generatedAt: r.generatedAt,
      generatedBy: r.generatedBy,
      aiModelUsed: r.aiModelUsed,
      healthScore: r.aiAnalysis?.healthScore || 0,
      healthGrade: r.aiAnalysis?.healthGrade || '',
      newUsers: r.metrics?.newUsersToday || 0,
      activeUsers: r.metrics?.activeUsersToday || 0,
      paidCount: (r.metrics?.subPaidTodayCount || 0) + (r.metrics?.hhPaidTodayCount || 0),
      hhPaidCount: r.metrics?.hhPaidTodayCount || 0,
      revenue: r.metrics?.smsRevenueToday || 0,
      missedDemands: r.metrics?.missedDemandsToday || 0,
      tasksDone: (r.tomorrowActionPlan || []).filter((t) => t.done).length,
      tasksTotal: (r.tomorrowActionPlan || []).length,
    }));
  }

  /**
   * Toggle Action Checklist Task done/undone
   */
  async toggleActionTask(reportDate, taskId, done) {
    const report = await DailyGrowthReport.findOne({ reportDate });
    if (!report) {
      const err = new Error('রিপোর্ট পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }
    const task = report.tomorrowActionPlan.find((t) => t.id === taskId);
    if (!task) {
      const err = new Error('টাস্ক পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }
    task.done = Boolean(done);
    task.completedAt = task.done ? new Date() : null;
    await report.save();
    return report.toObject();
  }

  /**
   * Add Founder Daily Log / Marketing Spend Note (AI uses this for ROI review!)
   */
  async addFounderNote(reportDate, { text, spendAmount = 0, adminName = 'Chironjit Roy' }) {
    if (!text || !String(text).trim()) {
      const err = new Error('নোটের লেখা দিন');
      err.statusCode = 400;
      throw err;
    }
    const report = await DailyGrowthReport.findOne({ reportDate });
    if (!report) {
      const err = new Error('রিপোর্ট পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }
    report.founderNotes.push({
      text: String(text).trim(),
      spendAmount: Math.max(0, Number(spendAmount) || 0),
      adminName,
      createdAt: new Date(),
    });
    await report.save();
    return report.toObject();
  }

  /**
   * Save Quick Call Note + Objection Tags directly from Growth Advisor / CRM
   */
  async saveQuickCallNote({
    phoneNumber,
    userId = null,
    userName = '',
    noteText = '',
    objectionTags = [],
    leadStatus = 'CALLED_TALKED',
    priority = 'HIGH',
    nextFollowUpDate = null,
    adminName = 'Chironjit Roy',
    reportDate = '',
  }) {
    const cleanPhone = String(phoneNumber || '').replace(/\D/g, '');
    if (!cleanPhone || cleanPhone.length < 10) {
      const err = new Error('সঠিক মোবাইল নম্বর দিন');
      err.statusCode = 400;
      throw err;
    }

    const tags = Array.isArray(objectionTags)
      ? Array.from(new Set(objectionTags.map((t) => String(t).trim()).filter(Boolean)))
      : [];

    let lead = await CrmLead.findOne({ phoneNumber: cleanPhone });
    if (!lead) {
      lead = new CrmLead({
        phoneNumber: cleanPhone,
        userId: userId || null,
        userName: userName || '',
        priority,
        leadStatus,
        objectionTags: tags,
        notes: [],
        callCount: 0,
      });
    } else {
      if (userName) lead.userName = userName;
      if (userId && !lead.userId) lead.userId = userId;
      if (priority) lead.priority = priority;
      if (leadStatus) lead.leadStatus = leadStatus;
      if (tags.length > 0) {
        lead.objectionTags = Array.from(new Set([...(lead.objectionTags || []), ...tags]));
      }
    }

    if (nextFollowUpDate) {
      const d = new Date(nextFollowUpDate);
      if (!isNaN(d.getTime())) lead.nextFollowUpDate = d;
    }

    const cleanNote = String(noteText || '').trim();
    if (cleanNote) {
      lead.notes.push({ text: cleanNote, adminName, createdAt: new Date() });
      lead.latestNote = cleanNote;
    }
    lead.callCount = (lead.callCount || 0) + 1;
    lead.lastContactedAt = new Date();
    await lead.save();

    // Also update live status inside today's report priorityCallList so UI reflects immediately
    const targetDate = reportDate || this.getBstDateStr(new Date());
    const todayReport = await DailyGrowthReport.findOne({ reportDate: targetDate });
    if (todayReport && Array.isArray(todayReport.priorityCallList)) {
      let changed = false;
      todayReport.priorityCallList = todayReport.priorityCallList.map((item) => {
        if (item.phone === cleanPhone) {
          changed = true;
          return {
            ...item,
            leadStatus: lead.leadStatus,
            latestNote: lead.latestNote,
            objectionTags: lead.objectionTags,
            callCount: lead.callCount,
          };
        }
        return item;
      });
      if (changed) {
        todayReport.markModified('priorityCallList');
        await todayReport.save();
      }
    }

    return lead.toObject();
  }

  /**
   * Persistent AI Growth Expert Chat: Get History
   */
  async getChatHistory(adminPhone = 'admin', limit = 40) {
    const msgs = await AdvisorChatMessage.find({ adminPhone })
      .sort({ createdAt: -1 })
      .limit(Math.min(80, Math.max(1, Number(limit) || 40)))
      .lean();
    return msgs.reverse();
  }

  async clearChatHistory(adminPhone = 'admin') {
    await AdvisorChatMessage.deleteMany({ adminPhone });
    return { cleared: true };
  }

  /**
   * Persistent AI Growth Expert Chat: Ask Anything with Full Live Business Context!
   */
  async sendAdvisorChatMessage({ adminPhone = 'admin', message = '', reportDate = '' }) {
    const cleanMsg = String(message || '').trim();
    if (!cleanMsg) {
      const err = new Error('মেসেজ লিখুন');
      err.statusCode = 400;
      throw err;
    }

    const userMsgDoc = await AdvisorChatMessage.create({
      adminPhone,
      role: 'user',
      text: cleanMsg,
      reportDate: reportDate || this.getBstDateStr(new Date()),
    });

    const [latestReport, recentHistory, latestCallNotes] = await Promise.all([
      reportDate
        ? DailyGrowthReport.findOne({ reportDate }).lean()
        : DailyGrowthReport.findOne({}).sort({ reportDate: -1 }).lean(),
      AdvisorChatMessage.find({ adminPhone }).sort({ createdAt: -1 }).limit(12).lean(),
      CrmLead.find({ latestNote: { $nin: ['', null] } })
        .sort({ updatedAt: -1 })
        .limit(15)
        .select('userName phoneNumber leadStatus objectionTags latestNote updatedAt')
        .lean(),
    ]);

    const historyText = recentHistory
      .reverse()
      .map((m) => `${m.role === 'user' ? 'Founder' : 'AI Growth Expert'}: ${m.text}`)
      .join('\n');

    const systemPrompt = [
      'You are the dedicated AI Chief Growth Officer (CGO) & Startup Advisor for "BasaBondhu" (বাসাবন্ধু) in Bangladesh.',
      'You are chatting directly with the founder (Chironjit) inside his Admin Dashboard.',
      'Respond in crisp, natural, friendly yet brutally honest Bengali (use "আপনি", bullet points, concrete numbers, and actionable steps).',
      'Always ground your answers in the real live metrics, call notes, supply gaps, and daily report provided below — never guess or fabricate numbers.',
      'If the founder asks for Facebook ad copy, WhatsApp script, pricing strategy, feature priorities, or analysis of call notes, give ready-to-use high-converting Bengali output.',
    ].join('\n');

    const contextPayload = {
      latestReportDate: latestReport?.reportDate || 'N/A',
      metrics: latestReport?.metrics || {},
      healthScore: latestReport?.aiAnalysis?.healthScore,
      executiveSummary: latestReport?.aiAnalysis?.executiveSummary,
      mistakesAndLeaks: latestReport?.aiAnalysis?.mistakesAndLeaks || [],
      supplyGapAreas: latestReport?.supplyGapAreas || [],
      founderNotes: latestReport?.founderNotes || [],
      recentCrmCallNotes: latestCallNotes.map((c) => ({
        name: c.userName,
        status: c.leadStatus,
        tags: c.objectionTags,
        note: c.latestNote,
      })),
    };

    const userPrompt = `LIVE BUSINESS DATA:\n${JSON.stringify(contextPayload)}\n\nRECENT CONVERSATION:\n${historyText}\n\nRespond to the Founder's latest message directly in Bengali:`;

    const geminiResp = await this.callGeminiRaw({
      systemPrompt,
      userPrompt,
      expectJson: false,
      temperature: 0.45,
    });

    let replyText = geminiResp.text;
    let modelUsed = geminiResp.model || 'rule_engine';

    if (!replyText) {
      const m = latestReport?.metrics || {};
      const topGap = latestReport?.supplyGapAreas?.[0];
      replyText = [
        'এই মুহূর্তে Gemini AI সার্ভার ব্যস্ত থাকায় আমি আপনার লাইভ ডাটাবেজ থেকে সরাসরি উত্তর দিচ্ছি:',
        `• আজকের নতুন ইউজার: ${m.newUsersToday || 0} জন (অ্যাক্টিভ: ${m.activeUsersToday || 0} জন)`,
        `• আজকের আয়: ৳${(m.smsRevenueToday || 0).toLocaleString('en-US')} (সাবস্ক্রিপশন: ${m.subPaidTodayCount || 0}, ১,০০০৳ টিম: ${m.hhPaidTodayCount || 0})`,
        `• হট কল লিড: ${(latestReport?.priorityCallList || []).length} জন | মিসড ডিমান্ড: ${m.missedDemandsToday || 0}টি`,
        topGap ? `• সবচেয়ে বড় সাপ্লাই গ্যাপ: ${topGap.area} (${topGap.missedCount7d} বার মিসড, বর্তমান বাসা ${topGap.activeSupply}টি)` : '',
        'অনুগ্রহ করে ১ মিনিট পর আবার মেসেজ দিলে বিস্তারিত AI স্ট্র্যাটেজি উত্তর পাবেন।',
      ]
        .filter(Boolean)
        .join('\n');
    }

    const assistantMsgDoc = await AdvisorChatMessage.create({
      adminPhone,
      role: 'assistant',
      text: replyText,
      reportDate: latestReport?.reportDate || '',
      aiModelUsed: modelUsed,
    });

    return {
      userMessage: userMsgDoc.toObject(),
      assistantMessage: assistantMsgDoc.toObject(),
    };
  }
}

module.exports = new GrowthAdvisorService();
