const env = require('../../config/env');
const crypto = require('crypto');
const Property = require('../property/property.model');
const propertyService = require('../property/property.service');
const locationHelper = require('../../utils/locationHelper');
const ChatSession = require('./chatSession.model');
const SearchDemandLog = require('./searchDemandLog.model');
const CrmLead = require('../admin/crmLead.model');

const BN_TO_EN_DIGITS = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const POPULAR_AREAS = [
  'Mirpur',
  'Dhanmondi',
  'Mohammadpur',
  'Adabor',
  'Uttara',
  'Badda',
  'Banasree',
  'Rampura',
  'Khilgaon',
  'Mohakhali',
  'Bashundhara R/A',
  'Gulshan',
  'Banani',
  'Farmgate',
  'Shahbagh',
  'Jatrabari',
];

const AREA_BANGLA_LABELS = {
  Mirpur: 'মিরপুর',
  Dhanmondi: 'ধানমন্ডি',
  Mohammadpur: 'মোহাম্মদপুর',
  Adabor: 'আদাবর',
  Uttara: 'উত্তরা',
  Badda: 'বাড্ডা',
  Banasree: 'বনশ্রী',
  Rampura: 'রামপুরা',
  Khilgaon: 'খিলগাঁও',
  Mohakhali: 'মহাখালী',
  'Bashundhara R/A': 'বসুন্ধরা',
  Gulshan: 'গুলশান',
  Banani: 'বনানী',
  Farmgate: 'ফার্মগেট',
  Shahbagh: 'শাহবাগ',
  Jatrabari: 'যাত্রাবাড়ী',
  Motijheel: 'মতিঝিল',
  Moghbazar: 'মগবাজার',
  Malibagh: 'মালিবাগ',
  Shyamoli: 'শ্যামলী',
  Agargaon: 'আগারগাঁও',
  Cantonment: 'ক্যান্টনমেন্ট / কাফরুল',
  Bhatara: 'ভাটারা',
  Khilkhet: 'খিলক্ষেত',
  'Old Dhaka': 'পুরান ঢাকা',
  Aftabnagar: 'আফতাবনগর',
  Savar: 'সাভার',
  Gazipur: 'গাজীপুর',
  Narayanganj: 'নারায়ণগঞ্জ',
};

const EXTRA_AREA_KEYWORDS = [
  { area: 'Mirpur', subArea: 'Section 10', keywords: ['mirpur 10', 'mirpur-10', 'মিরপুর ১০', 'মিরপুর-১০', 'benaroshi', 'বেনারসি', 'প্যারিস রোড'] },
  { area: 'Mirpur', subArea: 'Section 11', keywords: ['mirpur 11', 'mirpur-11', 'মিরপুর ১১', 'মিরপুর-১১', 'সাংবাদিক'] },
  { area: 'Mirpur', subArea: 'Section 12', keywords: ['mirpur 12', 'mirpur-12', 'মিরপুর ১২', 'মিরপুর-১২', 'ইস্টার্ন হাউজিং', 'eastern housing', 'kalshi', 'কালশী'] },
  { area: 'Mirpur', subArea: 'Section 1', keywords: ['mirpur 1', 'mirpur-1', 'মিরপুর ১', 'মিরপুর-১', 'টোলারবাগ', 'মাজার রোড', 'turag city', 'priyanka'] },
  { area: 'Mirpur', subArea: 'Section 2', keywords: ['mirpur 2', 'mirpur-2', 'মিরপুর ২', 'মিরপুর-২', 'স্টেডিয়াম', 'commerce college'] },
  { area: 'Mirpur', subArea: 'Section 6', keywords: ['mirpur 6', 'mirpur-6', 'মিরপুর ৬', 'মিরপুর-৬'] },
  { area: 'Mirpur', subArea: 'Section 7', keywords: ['mirpur 7', 'mirpur-7', 'মিরপুর ৭', 'মিরপুর-৭', 'চলন্তিকা', 'chalantika'] },
  { area: 'Mirpur', subArea: 'Section 14', keywords: ['mirpur 14', 'mirpur-14', 'মিরপুর ১৪', 'মিরপুর-১৪'] },
  { area: 'Mirpur', subArea: 'Kazipara', keywords: ['kazipara', 'কাজীপাড়া', 'কাজীপাড়া'] },
  { area: 'Mirpur', subArea: 'Shewrapara', keywords: ['shewrapara', 'শেওড়াপাড়া', 'শেওড়াপাড়া'] },
  { area: 'Mirpur', subArea: 'Pallabi', keywords: ['pallabi', 'পল্লবী'] },
  { area: 'Adabor', subArea: 'Shekhertek', keywords: ['shekhertek', 'sekhertek', 'শেখেরটেক', 'শেকরটেক', 'adabor', 'আদাবর'] },
  { area: 'Dhanmondi', subArea: 'Jigatola', keywords: ['jigatola', 'zigatola', 'জিগাতলা'] },
  { area: 'Dhanmondi', subArea: 'Kalabagan', keywords: ['kalabagan', 'কলাবাগান'] },
  { area: 'Dhanmondi', subArea: 'Shankar', keywords: ['shankar', 'শংকর'] },
  { area: 'Dhanmondi', subArea: 'Sukrabad', keywords: ['sukrabad', 'শুক্রাবাদ', 'daffodil', 'ড্যাফোডিল'] },
  { area: 'Mohammadpur', subArea: 'Nobodoy Housing', keywords: ['nobodoy', 'নবোদয়', 'নবোদয়'] },
  { area: 'Mohammadpur', subArea: 'Shia Masjid', keywords: ['shia masjid', 'শিয়া মসজিদ', 'শিয়া মসজিদ'] },
  { area: 'Mohammadpur', subArea: 'Bosila', keywords: ['bosila', 'বসিলা', 'বছিলা'] },
  { area: 'Mohammadpur', subArea: 'Tajmahal Road', keywords: ['tajmahal', 'তাজমহল'] },
  { area: 'Mohammadpur', subArea: 'Town Hall', keywords: ['town hall', 'টাউন হল'] },
  { area: 'Badda', subArea: 'North Badda', keywords: ['north badda', 'uttar badda', 'উত্তর বাড্ডা'] },
  { area: 'Badda', subArea: 'Merul Badda', keywords: ['merul', 'মেরুল', 'dit project', 'ডিআইটি', 'brac', 'ব্র্যাক'] },
  { area: 'Badda', subArea: 'Middle Badda', keywords: ['middle badda', 'মধ্য বাড্ডা'] },
  { area: 'Badda', subArea: '', keywords: ['badda', 'বাড্ডা'] },
  { area: 'Bashundhara R/A', subArea: '', keywords: ['bashundhara', 'basundhara', 'বসুন্ধরা', 'nsu', 'iub', 'aiub'] },
  { area: 'Shahbagh', subArea: 'Azimpur', keywords: ['azimpur', 'আজিমপুর', 'নীলক্ষেত', 'nilkhet', 'palashi', 'পলাশী'] },
  { area: 'Khilgaon', subArea: 'Basabo', keywords: ['basabo', 'bashabo', 'বাসাবো', 'কদমতলা', 'kadamtala'] },
  { area: 'Cantonment', subArea: 'Ibrahimpur', keywords: ['ibrahimpur', 'ইব্রাহিমপুর', 'kafrul', 'কাফরুল'] },
  { area: 'Mohakhali', subArea: 'TB Gate', keywords: ['tb gate', 'টিবি গেট', 'টিবি গেইট', 'mohakhali', 'মহাখালী'] },
];

const TENANT_LABELS_BN = {
  Family: 'ফ্যামিলি',
  'Bachelor (Male)': 'ব্যাচেলর (ছেলে)',
  'Bachelor (Female)': 'ব্যাচেলর (মেয়ে)',
  Sublet: 'সাবলেট',
  'Hindu Mess': 'হিন্দু মেস',
  Mess: 'মেস সিট',
};

const MONTH_DEFS = [
  { index: 0, bn: 'জানুয়ারি', pattern: 'জানুয়?ার[িী]|জানুয?়ার[িী]|january|\\bjan\\b' },
  { index: 1, bn: 'ফেব্রুয়ারি', pattern: 'ফেব্রুয়?ার[িী]|ফেব্রুয?়ার[িী]|february|\\bfeb\\b' },
  { index: 2, bn: 'মার্চ', pattern: 'মার্চ|march|\\bmar\\b' },
  { index: 3, bn: 'এপ্রিল', pattern: 'এপ্রিল|april|\\bapr\\b' },
  { index: 4, bn: 'মে', pattern: 'মে\\s*মাস|মে\\s*২০|১লা\\s*মে|may' },
  { index: 5, bn: 'জুন', pattern: 'জুন|june|\\bjun\\b' },
  { index: 6, bn: 'জুলাই', pattern: 'জুলাই|july|\\bjul\\b' },
  { index: 7, bn: 'আগস্ট', pattern: 'আগস্ট|আগষ্ট|august|\\baug\\b' },
  { index: 8, bn: 'সেপ্টেম্বর', pattern: 'সেপ্টেম্বর|september|\\bsep\\b' },
  { index: 9, bn: 'অক্টোবর', pattern: 'অক্টোবর|october|\\boct\\b' },
  { index: 10, bn: 'নভেম্বর', pattern: 'নভেম্বর|november|\\bnov\\b' },
  { index: 11, bn: 'ডিসেম্বর', pattern: 'ডিসেম্বর|december|\\bdec\\b' },
];

function getBstNow() {
  return new Date(Date.now() + 6 * 3600 * 1000);
}

/**
 * Resolve any Bengali/English/relative moveDate string ("আগামী মাস", "ফেব্রুয়ারি", "feb", "চলতি মাস")
 * into a canonical Bengali month + strict availableMonth MongoDB RegExp!
 */
function resolveMonthTarget(rawText = '') {
  const s = String(rawText || '').trim();
  if (!s) return null;
  const low = toEnglishDigits(s).toLowerCase();
  const bstNow = getBstNow();
  const curIdx = bstNow.getUTCMonth();

  let targetIdx = null;
  if (/(চলতি\s*মাস|এই\s*মাস|রানিং|এখনই|immediate|this\s*month|ei\s*mas|cholti\s*mas)/i.test(low)) {
    targetIdx = curIdx;
  } else if (/(আগামী\s*মাস|সামনের\s*মাস|পরের\s*মাস|next\s*month|agami\s*mas|porer\s*mas|samner\s*mas)/i.test(low)) {
    targetIdx = (curIdx + 1) % 12;
  } else {
    for (const m of MONTH_DEFS) {
      if (new RegExp(m.pattern, 'i').test(low)) {
        targetIdx = m.index;
        break;
      }
    }
  }

  if (targetIdx === null) return null;
  const def = MONTH_DEFS[targetIdx];
  const parts = [def.pattern];
  if (targetIdx === curIdx) {
    parts.push('চলতি\\s*মাস', 'রানিং', 'immediate');
  } else if (targetIdx === (curIdx + 1) % 12) {
    parts.push('আগামী\\s*মাস\\s*থেকে');
  }
  return {
    monthIndex: targetIdx,
    canonicalBn: def.bn,
    regex: new RegExp(`(${parts.join('|')})`, 'i'),
  };
}

function toEnglishDigits(str = '') {
  return String(str).replace(/[০-৯]/g, (d) => BN_TO_EN_DIGITS[d] || d);
}

function normalizeSubAreaValue(rawSubArea) {
  if (!rawSubArea || typeof rawSubArea !== 'string') return null;
  const low = toEnglishDigits(rawSubArea).toLowerCase().trim();
  for (const item of EXTRA_AREA_KEYWORDS) {
    if (item.subArea && item.keywords.some((kw) => low.includes(kw.toLowerCase()))) {
      return item.subArea;
    }
  }
  return rawSubArea.trim();
}

function getAreaDisplayName(area, subArea) {
  const areaBn = AREA_BANGLA_LABELS[area] || area || '';
  if (subArea && subArea.trim()) {
    return `${areaBn} (${subArea.trim()})`;
  }
  return areaBn;
}

/**
 * Fast zero-token parser for Bangla/Banglish location, tenantType, budget, bedrooms, and intent.
 */
function parseLocalCriteria(rawMessage = '', prevState = {}, quickAction = null) {
  const text = String(rawMessage || '').trim();
  const normalized = toEnglishDigits(text).toLowerCase();

  const state = {
    area: prevState.area || null,
    subArea: prevState.subArea || null,
    tenantType: prevState.tenantType || null,
    isMess: typeof prevState.isMess === 'boolean' ? prevState.isMess : null,
    budgetMax: prevState.budgetMax ? Number(prevState.budgetMax) : null,
    bedrooms: prevState.bedrooms ? Number(prevState.bedrooms) : null,
    moveDate: prevState.moveDate || null,
    funnelStage: prevState.funnelStage || 'DISCOVERY',
    turnCount: Number(prevState.turnCount || 0) + 1,
    teamDeclined: Boolean(prevState.teamDeclined),
    teamInterestLevel: prevState.teamInterestLevel || 'NONE',
  };

  let intent = 'question';
  let hasNewSearchSignal = false;

  if (quickAction && typeof quickAction === 'object') {
    if (quickAction.type === 'reset') {
      return {
        intent: 'reset',
        hasNewSearchSignal: false,
        state: {
          area: null,
          subArea: null,
          tenantType: null,
          isMess: null,
          budgetMax: null,
          bedrooms: null,
          moveDate: null,
          funnelStage: 'DISCOVERY',
          turnCount: 0,
          teamDeclined: false,
          teamInterestLevel: 'NONE',
        },
        usedAiNeeded: false,
      };
    }
    if (quickAction.funnelAction) {
      if (quickAction.moveDate) state.moveDate = String(quickAction.moveDate);
      return {
        intent: String(quickAction.funnelAction),
        state,
        hasNewSearchSignal: false,
        usedAiNeeded: false,
      };
    }
    if (quickAction.moreResults === true) {
      return {
        intent: 'more_results',
        state,
        hasNewSearchSignal: true,
        usedAiNeeded: false,
      };
    }
    if (quickAction.moveDate) {
      const resolvedM = resolveMonthTarget(String(quickAction.moveDate));
      state.moveDate = resolvedM ? resolvedM.canonicalBn : String(quickAction.moveDate);
      return {
        intent: 'move_month',
        state,
        hasNewSearchSignal: true,
        usedAiNeeded: false,
      };
    }
    if (quickAction.area !== undefined) {
      if (prevState.area && quickAction.area && prevState.area !== quickAction.area) {
        state._areaChanged = true;
      }
      state.area = quickAction.area || null;
      state.subArea = quickAction.subArea !== undefined ? (quickAction.subArea || null) : null;
      hasNewSearchSignal = true;
      intent = 'search';
    }
    if (quickAction.tenantType !== undefined) {
      state.tenantType = quickAction.tenantType || null;
      hasNewSearchSignal = true;
      intent = 'search';
    }
    if (quickAction.isMess !== undefined) {
      state.isMess = quickAction.isMess;
      hasNewSearchSignal = true;
      intent = 'search';
    }
    if (quickAction.budgetMax !== undefined) {
      state.budgetMax = quickAction.budgetMax ? Number(quickAction.budgetMax) : null;
      hasNewSearchSignal = true;
      intent = 'search';
    }
    if (quickAction.intent) {
      intent = quickAction.intent;
    }
    return { intent, state, hasNewSearchSignal, usedAiNeeded: false };
  }

  // 1. Explicit reset check
  if (/^(নতুন|reset|clear|start over|নতুন করে|আবার শুরু)/i.test(normalized)) {
    return {
      intent: 'reset',
      hasNewSearchSignal: false,
      state: {
        area: null,
        subArea: null,
        tenantType: null,
        isMess: null,
        budgetMax: null,
        bedrooms: null,
        moveDate: null,
        funnelStage: 'DISCOVERY',
        turnCount: 0,
        teamDeclined: false,
        teamInterestLevel: 'NONE',
      },
      usedAiNeeded: false,
    };
  }

  const hasKey = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 10);

  // 2. Pure Greeting check FIRST (NEVER let old history hijack "Hi" / "Assalamu Alaikum" / "Kemon achen"!)
  const isPureGreeting =
    /^(hi+|hello+|hey+|hlw|assalamu\s*alaikum|salam|আসসালামু\s*আলাইকুম|সালাম|হ্যালো|হেলো|হাই|কেমন\s*আছেন|kemon\s*achen|kmn\s*achen|valo\s*achen|ভালো\s*আছেন|ভাল\s*আছেন|কি\s*অবস্থা|ki\s*obostha)[\s!?.]*$/i.test(
      normalized
    );
  if (isPureGreeting) {
    return {
      intent: 'greeting',
      state,
      hasNewSearchSignal: false,
      usedAiNeeded: hasKey,
    };
  }

  // 3. Extract ALL fresh search signals from the user's LATEST message BEFORE checking old funnel stage!
  let detectedArea = null;
  let detectedSubArea = null;

  if (/(সব এলাকা|পুরো ঢাকা|সারা ঢাকা|অন্য এলাকা|all area|sob elaka|onno elaka)/i.test(normalized)) {
    state.area = null;
    state.subArea = null;
    hasNewSearchSignal = true;
  }

  for (const item of EXTRA_AREA_KEYWORDS) {
    if (item.keywords.some((kw) => normalized.includes(kw.toLowerCase()))) {
      detectedArea = item.area;
      detectedSubArea = item.subArea || null;
      break;
    }
  }

  if (!detectedArea && Array.isArray(locationHelper.BD_AREAS)) {
    for (const areaObj of locationHelper.BD_AREAS) {
      const subMatches = Array.isArray(areaObj.subAreas)
        ? areaObj.subAreas.find((sub) => {
            const tokens = [sub.name, sub.banglaName, ...(sub.aliases || [])]
              .map((t) => String(t || '').toLowerCase().trim())
              .filter((t) => t.length >= 3);
            return tokens.some((tok) => normalized.includes(tok));
          })
        : null;

      if (subMatches) {
        detectedArea = areaObj.name;
        detectedSubArea = subMatches.name;
        break;
      }

      if (areaObj.name && areaObj.name.toLowerCase() === 'dhaka') {
        continue;
      }

      const areaTokens = [areaObj.name, areaObj.banglaName, ...(areaObj.aliases || [])]
        .map((t) => String(t || '').toLowerCase().trim())
        .filter((t) => t.length >= 3);
      if (areaTokens.some((tok) => normalized.includes(tok))) {
        detectedArea = areaObj.name;
        break;
      }
    }
  }

  if (detectedArea) {
    if (prevState.area && prevState.area !== detectedArea) {
      state._areaChanged = true;
    }
    state.area = detectedArea;
    state.subArea = detectedSubArea;
    hasNewSearchSignal = true;
  }

  // Tenant type & mess detection
  if (/(hindu|হিন্দু)/i.test(normalized)) {
    state.tenantType = 'Hindu Mess';
    state.isMess = true;
    hasNewSearchSignal = true;
  } else if (/(sublet|সাবলেট|sub-let)/i.test(normalized)) {
    state.tenantType = 'Sublet';
    state.isMess = false;
    hasNewSearchSignal = true;
  } else if (/(family|ফ্যামিলি|পরিবার|স্বামী|স্ত্রী|husband|wife|couple)/i.test(normalized)) {
    state.tenantType = 'Family';
    state.isMess = false;
    hasNewSearchSignal = true;
  } else if (/(female|girl|girls|ladies|ছাত্রী|মেয়ে|মেয়ে|মহিলা|নারী|আপু|sister)/i.test(normalized)) {
    state.tenantType = 'Bachelor (Female)';
    hasNewSearchSignal = true;
    if (/(mess|মেস|seat|সিট|hostel|হোস্টেল)/i.test(normalized)) {
      state.isMess = true;
    }
  } else if (/(bachelor|ব্যাচেলর|ব্যচেলর|ছেলে|ছাত্র|student|male|boys)/i.test(normalized)) {
    state.tenantType = 'Bachelor (Male)';
    hasNewSearchSignal = true;
    if (/(mess|মেস|seat|সিট|hostel|হোস্টেল)/i.test(normalized)) {
      state.isMess = true;
    }
  } else if (/(mess|মেস|seat|সিট|hostel|হোস্টেল)/i.test(normalized)) {
    state.isMess = true;
    if (!state.tenantType) state.tenantType = 'Bachelor (Male)';
    hasNewSearchSignal = true;
  }

  if (/(পুরো বাসা|ফ্ল্যাট|flat|entire|apartment)/i.test(normalized) && !/(সিট|seat|মেস|mess|সাবলেট|sublet)/i.test(normalized)) {
    state.isMess = false;
    hasNewSearchSignal = true;
  }

  // Budget parsing (avoid treating "100 tk package" / "1000 tk service" as house rent!)
  const isPackageQuestion = /(প্যাকেজ|package|সার্ভিস চার্জ|service charge|ফি|fee|বিকাশ|bkash|নগদ|nagad)/i.test(normalized);
  const cleanNumText = normalized.replace(/,/g, '');
  const rangeMatch = cleanNumText.match(/(\d+)\s*(?:to|থেকে|-|–)\s*(\d+)\s*(k|হাজার|hajar|tk|taka|টাকা)?/i);
  const kMatch = cleanNumText.match(/(\d+(?:\.\d+)?)\s*(k|হাজার|hajar)/i);
  const plainPriceMatch = cleanNumText.match(/\b(\d{4,5})\b/);

  if (!isPackageQuestion) {
    if (rangeMatch) {
      let high = Number(rangeMatch[2]);
      if (rangeMatch[3] && /(k|হাজার|hajar)/i.test(rangeMatch[3]) && high < 200) {
        high *= 1000;
      } else if (high < 200) {
        high *= 1000;
      }
      if (high >= 1000 && high <= 200000) {
        state.budgetMax = Math.round(high);
        hasNewSearchSignal = true;
      }
    } else if (kMatch) {
      const val = Number(kMatch[1]) * 1000;
      if (val >= 1000 && val <= 200000) {
        state.budgetMax = Math.round(val);
        hasNewSearchSignal = true;
      }
    } else if (plainPriceMatch) {
      const val = Number(plainPriceMatch[1]);
      if (val >= 1500 && val <= 200000) {
        state.budgetMax = val;
        hasNewSearchSignal = true;
      }
    }
  }

  // Bedrooms count
  const bedMatch = cleanNumText.match(/(\d+)\s*(?:bed|bedroom|বেড|বেডরুম|রুম|room)/i);
  if (bedMatch) {
    const beds = Number(bedMatch[1]);
    if (beds >= 1 && beds <= 8) {
      state.bedrooms = beds;
      hasNewSearchSignal = true;
    }
  }

  // Detect move month in free text
  const resolvedTextMonth = resolveMonthTarget(text);
  if (resolvedTextMonth) {
    state.moveDate = resolvedTextMonth.canonicalBn;
    hasNewSearchSignal = true;
  }

  // Detect explicit "show more / different houses" intent
  if (/(আরও দেখাও|আরো দেখাও|আরও বাসা|আরো বাসা|নতুন আর|অন্য বাসা দেখাও|more house|aro basa|onno basa)/i.test(normalized) && state.area) {
    return {
      intent: 'more_results',
      state,
      hasNewSearchSignal: true,
      usedAiNeeded: false,
    };
  }

  const asksTodayNew =
    /(আজকে|আজ|ajke|ajk|today|নতুন|notun|new|latest|সম্প্রতি|এইমাত্র)/i.test(normalized) &&
    /(আসছে|এসেছে|esece|asche|asece|উঠেছে|uthece|পোস্ট|post|বাসা|basa|রুম|room|সিট|seat|ফ্ল্যাট|flat|টু-লেট|tolet|অপশন)/i.test(normalized) &&
    !/(কীভাবে পোস্ট|পোস্ট করব|পোস্ট করতে|post korbo)/i.test(normalized);

  if (asksTodayNew) {
    return { intent: 'new_today', state, hasNewSearchSignal: true, usedAiNeeded: false };
  }

  // 4. ONLY check funnel-stage continuations if the user did NOT provide a brand-new search criterion!
  const prevStage = state.funnelStage || 'DISCOVERY';
  const isAffirmative = /^(হ্যাঁ|হ্যা|হাঁ|জ্বী|জি|জী|অবশ্যই|বলুন|বিস্তারিত|জানতে চাই|নিব|নিতে চাই|বুক|অর্ডার|চালু|ঠিক আছে|ওকে|yes|yeah|ok|okay|ha|hea|ji|bolo|bolun|nibo|nite chai|book|order)/i.test(normalized) ||
    /(বিস্তারিত বলুন|জানতে চাই|সার্ভিসটা নিতে চাই|নিতে চাই|বুক করব|বুক করতে চাই|অর্ডার করব)/i.test(normalized);
  const isDecline = /(আগে নিজেই|নিজেই দেখব|পরে জানাব|পরে ভাবব|এখন না|লাগবে না|দরকার নেই|দরকার নাই|lagbe na|dorkar nei|nijei dekhbo|pore janabo)/i.test(normalized) ||
    /^(না|নাহ|no|na|nah)[\s!?.]*$/i.test(normalized);
  const isObjection = /(টাকা বেশি|বেশি মনে|দাম বেশি|কমানো|বিশ্বাস|সত্যি|ফেক|প্রতারণা|না পেলে|টাকা ফেরত|ফেরত পাব|গ্যারান্টি|রিফান্ড|একটা প্রশ্ন|taka beshi|biswas|ferot|refund|guarantee)/i.test(normalized);
  const isPainSignal = /(সময় নেই|সময় কম|সময় একদম|অফিসের ব্যস্ততা|ব্যস্ততা|কষ্ট হচ্ছে|অনেক কষ্ট|বিরক্ত|ঝামেলা|খুঁজে পাচ্ছি না|পছন্দ হচ্ছে না|পছন্দ হয়নি|একটাও পছন্দ|পাচ্ছি না|আর্জেন্ট|জরুরি|somoy nei|somoy kom|khuje pachi na|kosto|birokto|jhamela|urgent)/i.test(normalized);

  if (!hasNewSearchSignal) {
    if (prevStage === 'TEAM_EXPLAINED') {
      if (isDecline) return { intent: 'team_decline', state, hasNewSearchSignal: false, usedAiNeeded: false };
      if (isObjection) return { intent: 'team_objection', state, hasNewSearchSignal: false, usedAiNeeded: false };
      if (isAffirmative || /(বুক|অর্ডার|নিতে চাই|নিব|চালু|book|order|nibo|confirm)/i.test(normalized)) {
        return { intent: 'team_book_yes', state, hasNewSearchSignal: false, usedAiNeeded: false };
      }
    } else if (prevStage === 'TEAM_TEASER') {
      if (isDecline) return { intent: 'team_decline', state, hasNewSearchSignal: false, usedAiNeeded: false };
      if (isAffirmative || /(কীভাবে|কিভাবে|কত টাকা|চার্জ|বিস্তারিত|খরচ|kivabe|koto taka)/i.test(normalized)) {
        return { intent: 'team_details_yes', state, hasNewSearchSignal: false, usedAiNeeded: false };
      }
    } else if (prevStage === 'EMPATHY_PAIN') {
      if (isDecline) return { intent: 'team_decline', state, hasNewSearchSignal: false, usedAiNeeded: false };
      if (isAffirmative || isPainSignal) {
        return { intent: 'pain_yes', state, hasNewSearchSignal: false, usedAiNeeded: false };
      }
    }

    if (/(টিম দিয়ে|টিম সার্ভিস|1000|১০০০)/i.test(normalized)) {
      if (/(নিতে চাই|বুক|অর্ডার|book|order|nibo)/i.test(normalized)) {
        return { intent: 'team_book_yes', state, hasNewSearchSignal: false, usedAiNeeded: false };
      }
      return { intent: 'team_details_yes', state, hasNewSearchSignal: false, usedAiNeeded: false };
    }
    if (isPainSignal && !state.teamDeclined) {
      return { intent: 'pain_yes', state, hasNewSearchSignal: false, usedAiNeeded: false };
    }
  }

  if (/(খুঁজে দাও|খুঁজে দিন|দেখাও|দেখান|আরেকটা|basa lagbe|room lagbe|flat lagbe|seat lagbe|বাসা লাগবে|রুম লাগবে|সিট লাগবে)/i.test(normalized)) {
    hasNewSearchSignal = true;
  }

  const isAdvisoryOrComparative =
    /(নাকি|naki|কোনটা|konta|ভালো হবে|valo hobe|bhalo hobe|কি করব|কী করব|ki korbo|kivabe|কীভাবে|কিভাবে|কেন|kno|keno|মানুষের মত|মানুষের মতো|manuser moto)/i.test(
      normalized
    ) && !/(বাজেট|budget|খুঁজে দাও|খুঁজে দিন|দেখাও|দেখান|basa lagbe|room lagbe|বাসা লাগবে|সিট লাগবে)/i.test(normalized);

  if (isAdvisoryOrComparative) {
    intent = 'question';
    hasNewSearchSignal = false;
  } else if (hasNewSearchSignal) {
    intent = 'search';
  } else {
    intent = 'question';
  }

  // Always let Gemini understand free-text user messages so replies match EXACTLY what the user just wrote!
  const usedAiNeeded = hasKey && text.length >= 2 && intent !== 'reset';

  return { intent, state, hasNewSearchSignal, usedAiNeeded };
}

let cachedWorkingGeminiTarget = null; // { endpointType, model, variant }

async function discoverAvailableGeminiModels(apiKey) {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return [];
    const data = await res.json();
    const models = Array.isArray(data?.models) ? data.models : [];
    const usable = models
      .filter(
        (m) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          /gemini/i.test(m.name || '') &&
          !/(embedding|aqa|imagen|veo|tts|robotics|computer-use)/i.test(m.name || '')
      )
      .map((m) => String(m.name).replace(/^models\//, ''));
    // Prefer flash / lite models first for low latency and low cost
    usable.sort((a, b) => {
      const score = (name) =>
        (/flash/i.test(name) ? 0 : 10) + (/lite/i.test(name) ? 0 : 2) + (/latest/i.test(name) ? 0 : 1);
      return score(a) - score(b);
    });
    return usable.slice(0, 6);
  } catch (_) {
    return [];
  }
}

/**
 * Call Google Gemini API with automatic model discovery & support for both:
 * - generativelanguage.googleapis.com (Google AI Studio & standard Gemini keys, incl. AQ./AIza)
 * - aiplatform.googleapis.com (Vertex Express fallback)
 */
async function callGeminiExtractor({ message, history = [], currentState = {} }) {
  const apiKey = (env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return { result: null, diagnostic: 'no_api_key' };

  const configuredModel = (env.GEMINI_MODEL || '').trim();
  const baseModels = Array.from(
    new Set([
      ...(configuredModel ? [configuredModel] : []),
      'gemini-flash-latest',
      'gemini-flash-lite-latest',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
    ])
  );

  // Use generativelanguage first because AQ. keys also authenticate there cleanly
  // while aiplatform Express requires Agent Platform API enabled per project.
  const endpointTypes = ['generativelanguage', 'aiplatform'];

  const validAreaNames = (locationHelper.BD_AREAS || []).slice(0, 45).map((a) => a.name).join(', ');
  const recentHistory = Array.isArray(history)
    ? history
        .slice(-6)
        .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${String(h.text || '').slice(0, 220)}`)
        .join('\n')
    : '';

  const systemPrompt = [
    'You are a warm, genuinely caring real human representative from "বাসাবন্ধু" (BasaBondhu) helping Bangladeshi renters find homes.',
    'NEVER sound like a robot or AI. NEVER say "আমি একটি AI" or "চ্যাটবট". Talk naturally like a friendly, helpful Bangladeshi brother/sister in simple, polite Bengali ("আপনি").',
    '### #1 PRIORITY RULE (MOST IMPORTANT) ###',
    'ALWAYS prioritize the user\'s LATEST message 100% FIRST! Directly understand, acknowledge, and answer EXACTLY what they just wrote.',
    '- Do NOT ignore what they just said or blindly repeat an old answer from previous session history!',
    '- Use "Current session state" ONLY as secondary background memory. If the user says Hi, asks a question, switches topic, or mentions a new area/budget/room/month, follow their LATEST message immediately.',
    'CONVERSATION RULES:',
    '- Guide the chat warmly by ending with 1 simple, relevant follow-up question.',
    '- NEVER mention "১,০০০ টাকা" or push any paid service unless the user specifically asks about our team service or price.',
    '- NEVER mention "ফ্রি এলার্ট বাটন".',
    '- Keep replyText SHORT (2–3 crisp, warm Bengali sentences).',
    `Known area enum names (use exact English name when user asks to search): ${validAreaNames}`,
    'Allowed tenantType values: "Family", "Bachelor (Male)", "Bachelor (Female)", "Sublet", "Hindu Mess", or null.',
    `Background session memory (secondary — latest message ALWAYS overrides!): ${JSON.stringify(currentState)}`,
    'CRITICAL INSTRUCTIONS:',
    '1. If user greets you ("Hi", "Assalamu Alaikum", "Kemon achen"), set intent="greeting", shouldSearchDatabase=false, and greet them warmly back!',
    '2. If user asks a question, shares thoughts, or chats without asking for listings, set intent="question", shouldSearchDatabase=false, and answer their exact message warmly.',
    '3. If user asks whether new houses came today, set intent="new_today", shouldSearchDatabase=true.',
    '4. Only set intent="search" and shouldSearchDatabase=true when their LATEST message actually asks for houses or gives new area/room/budget/tenant/month criteria.',
    '5. Never invent fake apartments, prices, or phone numbers; the backend database supplies real listings.',
    'Respond ONLY as valid JSON:',
    '{',
    '  "area": string|null,',
    '  "subArea": string|null,',
    '  "clearArea": boolean,',
    '  "tenantType": "Family"|"Bachelor (Male)"|"Bachelor (Female)"|"Sublet"|"Hindu Mess"|null,',
    '  "isMess": boolean|null,',
    '  "budgetMax": number|null,',
    '  "bedrooms": number|null,',
    '  "moveDate": string|null,',
    '  "intent": "greeting"|"search"|"new_today"|"question"|"clarify"|"pain_yes"|"team_details_yes"|"team_book_yes"|"reset",',
    '  "shouldSearchDatabase": boolean,',
    '  "replyText": "Warm, short human-like Bengali reply directly answering the LATEST user message."',
    '}',
  ].join('\n');

  const userPrompt = recentHistory
    ? `Recent chat:\n${recentHistory}\n\nLatest User message: ${message}`
    : `User message: ${message}`;

  const keyPrefix = apiKey.startsWith('AQ.') ? 'AQ' : apiKey.startsWith('AIza') ? 'AIza' : 'other';
  const diagnostics = [`key:${keyPrefix}`];

  const attemptCall = async (endpointType, model) => {
    const url =
      endpointType === 'aiplatform'
        ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
        : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    const headers =
      endpointType === 'aiplatform'
        ? { 'Content-Type': 'application/json' }
        : { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey };

    const payloadVariants =
      endpointType === 'aiplatform'
        ? [
            {
              name: 'full',
              body: {
                systemInstruction: { parts: [{ text: systemPrompt }] },
                contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                generationConfig: {
                  temperature: 0.45,
                  maxOutputTokens: 420,
                  responseMimeType: 'application/json',
                },
              },
            },
            {
              name: 'plain',
              body: {
                contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
                generationConfig: { temperature: 0.45, maxOutputTokens: 420 },
              },
            },
          ]
        : [
            {
              name: 'full',
              body: {
                systemInstruction: { parts: [{ text: systemPrompt }] },
                contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                generationConfig: {
                  temperature: 0.45,
                  maxOutputTokens: 420,
                  responseMimeType: 'application/json',
                },
              },
            },
          ];

    for (const variant of payloadVariants) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 9000);
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(variant.body),
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (!res.ok) {
          const errTxt = await res.text().catch(() => '');
          let shortReason = '';
          try {
            const errJson = JSON.parse(errTxt);
            shortReason = String(errJson?.error?.message || '').replace(/\s+/g, ' ').slice(0, 90);
          } catch (_) {
            shortReason = String(errTxt || '').replace(/\s+/g, ' ').slice(0, 90);
          }
          const diag = `${endpointType}_${model}_${variant.name}_${res.status}${shortReason ? `(${shortReason})` : ''}`;
          diagnostics.push(diag);
          console.warn(`[AI Chat] ${diag}`);

          if (res.status === 400 && variant.name === 'full' && payloadVariants.length > 1) {
            continue;
          }
          return { parsed: null, stopEndpoint: res.status === 401 || res.status === 403 };
        }

        const data = await res.json();
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (!rawText) {
          diagnostics.push(`${endpointType}_${model}_${variant.name}_empty`);
          return { parsed: null, stopEndpoint: false };
        }

        const cleanedJson = rawText
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/```$/i, '')
          .trim();
        const parsed = JSON.parse(cleanedJson);
        cachedWorkingGeminiTarget = { endpointType, model };
        return { parsed, diagnostic: `ok_${endpointType}_${model}_${variant.name}`, stopEndpoint: false };
      } catch (err) {
        if (err?.name === 'AbortError') {
          diagnostics.push(`${endpointType}_${model}_${variant.name}_timeout`);
          return { parsed: null, stopEndpoint: true };
        }
        diagnostics.push(`${endpointType}_${model}_${variant.name}_err(${String(err?.message || err).slice(0, 60)})`);
        return { parsed: null, stopEndpoint: false };
      }
    }

    return { parsed: null, stopEndpoint: false };
  };

  if (cachedWorkingGeminiTarget) {
    const cachedAttempt = await attemptCall(
      cachedWorkingGeminiTarget.endpointType,
      cachedWorkingGeminiTarget.model
    );
    if (cachedAttempt.parsed) {
      return { result: cachedAttempt.parsed, diagnostic: cachedAttempt.diagnostic };
    }
    cachedWorkingGeminiTarget = null;
  }

  const triedPairs = new Set();

  for (const endpointType of endpointTypes) {
    let stopEndpoint = false;
    for (const model of baseModels) {
      const pairKey = `${endpointType}:${model}`;
      if (triedPairs.has(pairKey)) continue;
      triedPairs.add(pairKey);

      const attempt = await attemptCall(endpointType, model);
      if (attempt.parsed) {
        return { result: attempt.parsed, diagnostic: attempt.diagnostic };
      }
      if (attempt.stopEndpoint) {
        stopEndpoint = true;
        break;
      }
    }

    // If hardcoded models failed on generativelanguage without auth rejection, dynamically discover usable models
    if (!stopEndpoint && endpointType === 'generativelanguage') {
      const discovered = await discoverAvailableGeminiModels(apiKey);
      if (discovered.length > 0) {
        diagnostics.push(`discovered:${discovered.slice(0, 3).join(',')}`);
        for (const model of discovered) {
          const pairKey = `${endpointType}:${model}`;
          if (triedPairs.has(pairKey)) continue;
          triedPairs.add(pairKey);

          const attempt = await attemptCall(endpointType, model);
          if (attempt.parsed) {
            return { result: attempt.parsed, diagnostic: attempt.diagnostic };
          }
          if (attempt.stopEndpoint) break;
        }
      }
    }
  }

  return { result: null, diagnostic: diagnostics.join(' | ') };
}

function getStartOfTodayBST() {
  const now = new Date();
  const nowBST = new Date(now.getTime() + 6 * 3600 * 1000);
  return new Date(
    Date.UTC(nowBST.getUTCFullYear(), nowBST.getUTCMonth(), nowBST.getUTCDate(), 0, 0, 0) -
      6 * 3600 * 1000
  );
}

/**
 * Query MongoDB Property collection based on normalized state criteria.
 */
async function findMatchingProperties(state, { onlyToday = false, excludeIds = [], strictExclude = false } = {}) {
  if (!onlyToday && !state.area && !state.subArea && !state.tenantType && state.isMess !== true) {
    return { properties: [], broadenedFromSubArea: false, clearedStaleBudget: false, allExhausted: false, totalMatched: 0, matchedMonthBn: null };
  }

  const startToday = onlyToday ? getStartOfTodayBST() : null;
  const monthTarget = state.moveDate ? resolveMonthTarget(state.moveDate) : null;
  const validExcludeOids = (excludeIds || [])
    .map((id) => String(id || '').trim())
    .filter((id) => /^[a-f\d]{24}$/i.test(id));

  const buildQuery = ({ includeSubArea = true, includeBedrooms = true, includeBudget = true, includeExclude = true } = {}) => {
    const filter = {
      isActive: true,
      isCommunityPaused: { $ne: true },
      ...(startToday ? { createdAt: { $gte: startToday } } : {}),
    };
    const andConditions = [];

    if (includeExclude && validExcludeOids.length > 0) {
      andConditions.push({ _id: { $nin: validExcludeOids } });
    }

    if (monthTarget && monthTarget.regex) {
      andConditions.push({ availableMonth: monthTarget.regex });
    }

    if (state.area) {
      const areaPattern = locationHelper.buildAreaRegexPattern(state.area);
      if (areaPattern) {
        const areaRegex = new RegExp(areaPattern, 'i');
        andConditions.push({
          $or: [{ area: areaRegex }, { subArea: areaRegex }, { detailedAddress: areaRegex }],
        });
      }
    }

    if (includeSubArea && state.subArea) {
      const subPattern = locationHelper.buildSubAreaRegexPattern(state.subArea);
      if (subPattern) {
        const subRegex = new RegExp(subPattern, 'i');
        andConditions.push({
          $or: [{ subArea: subRegex }, { detailedAddress: subRegex }, { title: subRegex }],
        });
      }
    }

    if (state.isMess === true) {
      andConditions.push({ isMess: true });
    } else if (state.isMess === false && state.tenantType !== 'Sublet') {
      andConditions.push({ isMess: { $ne: true } });
    }

    if (state.tenantType) {
      if (state.tenantType === 'Sublet') {
        andConditions.push({
          $or: [
            { tenantTypes: { $in: ['Sublet', 'sublet'] } },
            { tenantType: /sublet/i },
            { rentType: 'single_room', isMess: { $ne: true } },
          ],
        });
      } else {
        const escaped = state.tenantType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        andConditions.push({
          $or: [
            { tenantTypes: { $in: [state.tenantType, 'Any'] } },
            { tenantType: new RegExp(escaped, 'i') },
            { tenantType: 'Any' },
          ],
        });
      }
    }

    if (includeBedrooms && state.bedrooms && state.bedrooms > 0 && state.isMess !== true) {
      andConditions.push({ bedrooms: { $gte: state.bedrooms } });
    }

    if (includeBudget && state.budgetMax && state.budgetMax > 0) {
      const softCeiling = Math.round(state.budgetMax * 1.15);
      const allowNegotiable = state.tenantType === 'Family' ? state.budgetMax >= 6000 : state.budgetMax >= 3500;
      if (allowNegotiable) {
        andConditions.push({
          $or: [
            { rentPrice: { $gt: 0, $lte: softCeiling } },
            { isNegotiable: true },
            { rentPrice: 0 },
          ],
        });
      } else {
        andConditions.push({ rentPrice: { $gt: 0, $lte: softCeiling } });
      }
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }
    return filter;
  };

  let broadenedFromSubArea = false;
  let clearedStaleBudget = false;
  let allExhausted = false;

  let candidates = await Property.find(buildQuery({ includeSubArea: true, includeBedrooms: true, includeBudget: true, includeExclude: true }))
    .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
    .sort({ createdAt: -1 })
    .limit(24)
    .lean();

  if (candidates.length === 0 && state.subArea && state.area) {
    candidates = await Property.find(buildQuery({ includeSubArea: false, includeBedrooms: true, includeBudget: true, includeExclude: true }))
      .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
      .sort({ createdAt: -1 })
      .limit(24)
      .lean();
    if (candidates.length > 0) {
      broadenedFromSubArea = true;
    }
  }

  if (candidates.length === 0 && state.bedrooms && state.area) {
    candidates = await Property.find(buildQuery({ includeSubArea: false, includeBedrooms: false, includeBudget: true, includeExclude: true }))
      .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
      .sort({ createdAt: -1 })
      .limit(24)
      .lean();
  }

  // Smart Auto-Recovery: If user switched to a NEW area and old stale budget yielded 0 matches,
  // auto-clear the stale budget so they aren't trapped in 0 results (NO manual X clicking needed!)
  if (candidates.length === 0 && state._areaChanged && state.budgetMax) {
    const withoutBudget = await Property.find(
      buildQuery({ includeSubArea: false, includeBedrooms: true, includeBudget: false, includeExclude: true })
    )
      .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
      .sort({ createdAt: -1 })
      .limit(24)
      .lean();
    if (withoutBudget.length > 0) {
      candidates = withoutBudget;
      clearedStaleBudget = true;
    }
  }

  // Dedupe handling: never repeat identical properties when user asks for more!
  if (candidates.length === 0 && validExcludeOids.length > 0) {
    const totalWithoutExclude = await Property.countDocuments(
      buildQuery({ includeSubArea: !broadenedFromSubArea, includeBedrooms: true, includeBudget: !clearedStaleBudget, includeExclude: false })
    );
    if (totalWithoutExclude > 0) {
      if (strictExclude) {
        allExhausted = true;
      } else {
        candidates = await Property.find(
          buildQuery({ includeSubArea: !broadenedFromSubArea, includeBedrooms: true, includeBudget: !clearedStaleBudget, includeExclude: false })
        )
          .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
          .sort({ createdAt: -1 })
          .limit(24)
          .lean();
      }
    }
  }

  // Rank candidates so exact budget matches & real photos appear first
  const maxBudget = clearedStaleBudget ? 0 : (state.budgetMax || 0);
  candidates.sort((a, b) => {
    const aHasImg = Array.isArray(a.imageUrls) && a.imageUrls.length > 0 ? 1 : 0;
    const bHasImg = Array.isArray(b.imageUrls) && b.imageUrls.length > 0 ? 1 : 0;
    if (aHasImg !== bHasImg) return bHasImg - aHasImg;

    if (maxBudget > 0) {
      const aExact = a.rentPrice > 0 && a.rentPrice <= maxBudget ? 2 : a.rentPrice > 0 ? 1 : 0;
      const bExact = b.rentPrice > 0 && b.rentPrice <= maxBudget ? 2 : b.rentPrice > 0 ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
    }

    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  // Keep chat uncluttered: return max 4 compact best-matched properties
  const formatted = candidates.slice(0, 4).map((doc) => propertyService.formatProperty(doc));
  return {
    properties: formatted,
    broadenedFromSubArea,
    clearedStaleBudget,
    allExhausted,
    totalMatched: candidates.length,
    matchedMonthBn: monthTarget ? monthTarget.canonicalBn : null,
  };
}

function buildQuickReplies(state, matchCount, intent) {
  const stage = state.funnelStage || 'DISCOVERY';

  if (intent === 'reset') {
    return [
      { label: 'ফ্যামিলি বাসা', action: { tenantType: 'Family', isMess: false } },
      { label: 'ব্যাচেলর (ছেলে)', action: { tenantType: 'Bachelor (Male)' } },
      { label: 'ব্যাচেলর (মেয়ে)', action: { tenantType: 'Bachelor (Female)' } },
      { label: 'সাবলেট / রুম', action: { tenantType: 'Sublet', isMess: false } },
      { label: 'মেস সিট', action: { tenantType: 'Bachelor (Male)', isMess: true } },
    ];
  }

  // Stage-driven guided 1-tap chips so non-tech-savvy users effortlessly stay engaged!
  if (stage === 'EMPATHY_PAIN') {
    const chips = [
      { label: 'হ্যাঁ, হাতে সময় কম', action: { funnelAction: 'pain_yes' } },
      { label: 'খুঁজতে অনেক কষ্ট হচ্ছে', action: { funnelAction: 'pain_yes' } },
    ];
    if (matchCount > 0) {
      chips.push({ label: 'আরও নতুন বাসা দেখান', action: { moreResults: true } });
    }
    chips.push({ label: 'আগে নিজেই দেখব', action: { funnelAction: 'team_decline' } });
    return chips;
  }

  if (stage === 'TEAM_TEASER') {
    return [
      { label: 'হ্যাঁ, বিস্তারিত বলুন', action: { funnelAction: 'team_details_yes' } },
      { label: 'এখন না, নিজেই দেখব', action: { funnelAction: 'team_decline' } },
    ];
  }

  if (stage === 'TEAM_EXPLAINED') {
    return [
      { label: 'হ্যাঁ, সার্ভিসটা নিতে চাই', action: { funnelAction: 'team_book_yes' } },
      { label: 'বিশ্বাস করব কীভাবে?', action: { funnelAction: 'team_objection' } },
      { label: 'পরে জানাব', action: { funnelAction: 'team_decline' } },
    ];
  }

  if (stage === 'READY_TO_BOOK') {
    return [
      { label: 'আরও বাসা দেখব', action: { area: null, subArea: null } },
      { label: 'নতুন করে খুঁজুন', action: { type: 'reset' } },
    ];
  }

  if (!state.area) {
    return POPULAR_AREAS.slice(0, 6).map((a) => ({
      label: AREA_BANGLA_LABELS[a] || a,
      action: { area: a },
    }));
  }

  if (!state.tenantType && state.isMess !== true) {
    return [
      { label: 'ফ্যামিলি বাসা', action: { tenantType: 'Family', isMess: false } },
      { label: 'ব্যাচেলর (ছেলে)', action: { tenantType: 'Bachelor (Male)' } },
      { label: 'ব্যাচেলর (মেয়ে)', action: { tenantType: 'Bachelor (Female)' } },
      { label: 'সাবলেট', action: { tenantType: 'Sublet', isMess: false } },
      { label: 'মেস সিট', action: { tenantType: 'Bachelor (Male)', isMess: true } },
    ];
  }

  if (!state.moveDate) {
    const bstNow = getBstNow();
    const curM = MONTH_DEFS[bstNow.getUTCMonth()].bn;
    const nextM = MONTH_DEFS[(bstNow.getUTCMonth() + 1) % 12].bn;
    const afterNextM = MONTH_DEFS[(bstNow.getUTCMonth() + 2) % 12].bn;
    const chips = [
      { label: `${curM} মাসেই উঠব`, action: { moveDate: curM } },
      { label: `${nextM} মাসে উঠব`, action: { moveDate: nextM } },
      { label: `${afterNextM} মাসে`, action: { moveDate: afterNextM } },
    ];
    if (matchCount > 0) {
      chips.push({ label: 'আরও নতুন বাসা দেখান', action: { moreResults: true } });
    }
    if (!state.teamDeclined) {
      chips.push({ label: 'খুঁজতে অনেক কষ্ট হচ্ছে', action: { funnelAction: 'pain_yes' } });
    }
    return chips;
  }

  if (matchCount > 0) {
    const chips = [{ label: 'আরও নতুন বাসা দেখান', action: { moreResults: true } }];
    if (!state.budgetMax) {
      chips.push(
        { label: '১০ হাজারের মধ্যে', action: { budgetMax: 10000 } },
        { label: '১৫ হাজারের মধ্যে', action: { budgetMax: 15000 } },
        { label: '২৫ হাজারের মধ্যে', action: { budgetMax: 25000 } }
      );
    }
    if (!state.teamDeclined) {
      chips.push({ label: 'পছন্দ হয়নি, সাহায্য চাই', action: { funnelAction: 'pain_yes' } });
    }
    chips.push({ label: 'অন্য এলাকা দেখব', action: { area: null, subArea: null } });
    return chips;
  }

  return [
    { label: 'অন্য এলাকা দেখান', action: { area: null, subArea: null } },
    ...(!state.teamDeclined ? [{ label: 'খুঁজতে কষ্ট হচ্ছে', action: { funnelAction: 'pain_yes' } }] : []),
    { label: 'নতুন করে খুঁজুন', action: { type: 'reset' } },
  ];
}

function buildSmartQuestionReply(message = '', state = {}) {
  const low = toEnglishDigits(String(message || '')).toLowerCase();

  if (/(নাম্বার|নম্বর|number|কল|call|contact|যোগাযোগ|মালিক|বাড়িওয়ালা)/i.test(low)) {
    return 'যেকোনো বাসার কার্ডে ক্লিক করে "কল দিন" চাপলেই সরাসরি বাড়িওয়ালার নম্বর পাবেন! প্রতি মাসে ৩টি বাড়িওয়ালাকে একদম ফ্রি কল করতে পারবেন। আর কোনো এলাকার বাসা দেখে দেবো?';
  }
  if (/(100|১০০|প্যাকেজ|package|সাবস্ক্রিপশন|subscription|পেমেন্ট|payment|বিকাশ|bkash|নগদ|nagad)/i.test(low) && !/(1000|১০০০)/i.test(low)) {
    return 'প্রতি মাসে ৩টি ফ্রি কল শেষে মাত্র ১০০ টাকায় পুরো ৩০ দিন অ্যাপের সব বাসা ও সামনে আসা সব নতুন বাসার বাড়িওয়ালাকে সরাসরি কল দিতে পারবেন। আপনার এখন কোন এলাকায় বাসা লাগবে?';
  }
  if (/(পোস্ট করব|পোস্ট করতে|বিজ্ঞাপন|post korbo|ad dibo)/i.test(low)) {
    return 'অ্যাপের নিচের মেনুতে "পোস্ট দিন" বাটনে চাপ দিয়ে বাসার ছবি ও ভাড়া দিলেই ফ্রিতে টু-লেট দিতে পারবেন। আপনার কি নিজেও কোনো বাসা খুঁজতে সাহায্য লাগবে?';
  }
  if (/(পোস্ট আইডি|post id|id দিয়ে|আইডি দিয়ে)/i.test(low)) {
    return 'হোম স্ক্রিনের সার্চ বক্সে বাসার পোস্ট আইডি (যেমন: 458848) লিখে সার্চ করলেই সরাসরি বাসাটি চলে আসবে। অন্য কোনো সাহায্য লাগবে?';
  }
  if (/(ধন্যবাদ|thanks|thank you|ওকে|ok|আচ্ছা|accha|ভালো|good|জি|ji)/i.test(low)) {
    return 'আপনাকেও অনেক ধন্যবাদ! আমি সবসময় আছি — কোনো এলাকায় বাসা লাগলে বা যেকোনো সমস্যায় আমাকে মেসেজ দিলেই হবে। আপনি কোন মাসের মধ্যে বাসায় উঠতে চাচ্ছেন?';
  }
  if (/(তুমি কে|tumi ke|আপনি কে|কে বলছেন)/i.test(low)) {
    return 'আমি বাসাবন্ধু থেকে বলছি — ঢাকার যেকোনো এলাকায় আপনার মনের মতো বাসা খুঁজে দিতে সাহায্য করছি! আপনার কোন এলাকায় এবং কেমন বাসা লাগবে বলুন?';
  }

  const areaHint = state?.area ? `${getAreaDisplayName(state.area, state.subArea)} এলাকার ` : '';
  return `বুঝতে পেরেছি! আপনার ${areaHint}কোন ধরনের বাসা (ফ্যামিলি, ব্যাচেলর নাকি সাবলেট) এবং আনুমানিক বাজেট কত, একটু বলবেন? তাহলে আমি একদম আপনার মনের মতো বাসা খুঁজে দিচ্ছি।`;
}

function buildFallbackReply({
  intent,
  state,
  properties,
  broadenedFromSubArea,
  clearedStaleBudget = false,
  allExhausted = false,
  totalMatched,
  todayOtherAreasFallback = false,
  originalArea = null,
}) {
  const loc = state.area ? getAreaDisplayName(state.area, state.subArea) : 'আপনার পছন্দের এলাকা';
  const tLabel = state.isMess
    ? 'মেস/সিট'
    : TENANT_LABELS_BN[state.tenantType] || 'বাসা';
  const monthPrefix = state.moveDate ? `${state.moveDate} মাসের ` : '';

  if (intent === 'reset') {
    return 'চলুন নতুন করে শুরু করি! এই ডিজিটাল যুগে আর রোদে ঘুরে বাসা খুঁজতে হবে না — আপনার কোন ধরনের বাসা (ফ্যামিলি, ব্যাচেলর, সাবলেট নাকি মেস) লাগবে নিচে চাপ দিন বা লিখে বলুন।';
  }

  // Stage 3: TEAM TEASER — Warm, magical digital solution, ZERO ৳1,000 mention!
  if (intent === 'pain_yes') {
    return `একদম চিন্তা করবেন না! এই ডিজিটাল যুগে রোদে ঘুরে দেয়ালে দেয়ালে টু-লেট খোঁজার দিন শেষ। আপনার হাতে সময় কম থাকলে বা বাসা খুঁজতে বিরক্ত লাগলে আমাদের নিজস্ব টিম আছে — আপনি শুধু কেমন বাসা ও কোন এলাকায় চান বললেই আমাদের টিম সরাসরি ওই এলাকায় গিয়ে বাসা খুঁজে ছবি ও ভিডিও পাঠাবে, যাতে ঘরে শুয়ে-বসেই দেখে পছন্দ করে বাড়িওয়ালার সাথে ফাইনাল করতে পারেন!\n\nআমাদের টিম কীভাবে কাজ করে, সেটা কি একটু বিস্তারিত বলব?`;
  }

  // Stage 4: TEAM EXPLAINED — Clear, short, trustworthy ৳1,000 + 7-day money-back guarantee
  if (intent === 'team_details_yes') {
    return `অবশ্যই, খুব সহজ প্রক্রিয়া:\n• আপনি আপনার এলাকা, বাসার ধরন, বাজেট ও ওঠার মাস জানাবেন।\n• আমাদের টিম ৭ দিন সময় নিয়ে সরাসরি ওই এলাকায় গিয়ে আপনার মনের মতো বাসা খুঁজে ছবি, ভিডিও ও বিস্তারিত পাঠাবে।\n• আপনার পছন্দ হলে সরাসরি বাসায় গিয়ে দেখে বাড়িওয়ালার সাথে বুক করবেন।\n• এর জন্য সার্ভিস চার্জ মাত্র ১,০০০ টাকা — আর কোনো বাড়তি বা দালাল চার্জ নেই।\n• সবচেয়ে বড় ভরসা: ৭ দিনের মধ্যে আপনার মনের মতো বাসা খুঁজে দিতে না পারলে টাকা ফেরত!\n\nআমরা সফলতার সাথে কাজ করে যাচ্ছি। আপনি কি আমাদের টিমের এই সার্ভিসটা নিতে চান?`;
  }

  // Smart Objection Handler inside Stage 4
  if (intent === 'team_objection') {
    return `আপনার প্রশ্নটা একদম স্বাভাবিক! ঢাকায় মাত্র কয়েক দিন রিকশা-সিএনজি নিয়ে বাসা খুঁজতেই ২-৩ হাজার টাকা আর অনেক সময় নষ্ট হয়, আর দালাল নিলে অর্ধেক মাসের ভাড়া চায়। সেখানে আমাদের টিম মাত্র ১,০০০ টাকায় আপনার হয়ে মাঠে নেমে বাসা খুঁজে ছবি-ভিডিও পাঠাবে — কোনো বাড়তি চার্জ নেই, আর ৭ দিনে মনের মতো বাসা দিতে না পারলে টাকা ফেরতের স্পষ্ট গ্যারান্টি আছে।\n\nআপনি কি সার্ভিসটা নিয়ে ঝামেলামুক্ত হতে চান?`;
  }

  // Stage 5: READY TO BOOK — Unlock Booking Button ONLY after user confirms!
  if (intent === 'team_book_yes') {
    const summaryPart = state.area ? ` (${loc} • ${tLabel})` : '';
    return `অসাধারণ সিদ্ধান্ত!${summaryPart} আপনার পছন্দের তথ্যগুলো আমি নিচের বুকিং ফর্মে গুছিয়ে দিয়েছি। নিচের বাটনে ক্লিক করে কনফার্ম করলেই আমাদের টিম আপনার মনের মতো বাসা খোঁজার কাজ শুরু করে দেবে!`;
  }

  // Respectful Back-off when user declines
  if (intent === 'team_decline') {
    return `একদম ঠিক আছে, কোনো তাড়াহুড়ো নেই! আমি আপনার চাহিদাটা নোট করে রাখলাম — আমাদের টিম প্রতিদিন ঢাকার নতুন নতুন খালি বাসা যুক্ত করছে, নতুন বাসা এলেই আমরাই আপনাকে জানিয়ে দেবো। অন্য কোনো এলাকায় বাসা দেখতে চাইলে আমাকে বলবেন!`;
  }

  // User answered Move Month -> show ONLY that month's houses FIRST, then gently guide!
  if (intent === 'move_month') {
    const mTxt = state.moveDate ? `${state.moveDate} মাসের ` : '';
    if (properties.length > 0) {
      if (!state.teamDeclined) {
        return `${loc} এলাকায় ${mTxt}${totalMatched}টি ${tLabel} পেয়েছি — উপরেরগুলো শুধু ${state.moveDate || 'আপনার পছন্দের'} মাসের! এর মধ্যে কোনোটা পছন্দ হলো, নাকি অফিস/ব্যস্ততার কারণে নিজের মতো বাসা খুঁজতে কষ্ট হচ্ছে?`;
      }
      return `${loc} এলাকায় ${mTxt}${totalMatched}টি ${tLabel} উপরে দিলাম! এর মধ্যে কোনোটা পছন্দ হলো?`;
    }
    if (!state.teamDeclined) {
      return `একদম চিন্তা করবেন না! ${loc} এলাকায় ${mTxt}খালি বাসা এই মুহূর্তে এখনো ওঠেনি, তবে আমি আপনার ${mTxt}চাহিদাটা নোট করে রাখলাম — আমাদের টিম প্রতিদিন ঢাকার নতুন নতুন বাসা যুক্ত করছে, উঠলেই আমরাই আপনাকে জানিয়ে দেবো!\n\nআচ্ছা, আপনার কি অফিস/ব্যস্ততার কারণে হাতে সময় কম, নাকি বাসা খুঁজতে অনেক কষ্ট হচ্ছে?`;
    }
    return `${loc} এলাকায় ${mTxt}বাসা এখন খালি নেই, তবে নোট করে রাখলাম — নতুন বাসা এলেই আমরাই জানাব। অন্য কোনো এলাকা দেখতে চাইলে বলবেন!`;
  }

  if (allExhausted) {
    if (!state.teamDeclined) {
      return `${loc} এলাকায় আপনার দেওয়া শর্তে (${monthPrefix}${tLabel}) আমাদের কাছে থাকা সব বাসাই আপনি ইতিমধ্যে দেখে ফেলেছেন! কোনোটা কি মনের মতো হয়নি, নাকি ব্যস্ততার কারণে বাসা খুঁজতে কষ্ট হচ্ছে?`;
    }
    return `${loc} এলাকায় এই শর্তের সব বাসাই আপনি দেখে ফেলেছেন — আমি চাহিদাটা নোট করে রাখলাম, নতুন বাসা এলেই আমরাই জানাব। চাইলে অন্য কোনো এলাকাও দেখতে পারেন!`;
  }

  if (intent === 'new_today') {
    if (properties.length > 0 && todayOtherAreasFallback && originalArea) {
      const origBn = AREA_BANGLA_LABELS[originalArea] || originalArea;
      return `আজকে ${origBn} এলাকায় এখনো নতুন বাসা ওঠেনি, তবে উপরের ${totalMatched}টি নতুন বাসা আজ ঢাকায় যুক্ত হয়েছে! আপনি কোন মাসের মধ্যে উঠবেন?`;
    }
    if (properties.length > 0) {
      return `আজকে ${state.area ? `${loc} এলাকায় ` : ''}নতুন ${totalMatched}টি বাসা যুক্ত হয়েছে! উপরের বাসাগুলো দেখুন — এর মধ্যে কোনোটা পছন্দ হলো?`;
    }
    return `আজকে এখনো ${state.area ? `${loc} এলাকায় ` : ''}নতুন বাসা ওঠেনি, তবে চিন্তা করবেন না! আমাদের টিম প্রতিদিন নতুন খালি বাসা যুক্ত করছে — এলেই আমরাই আপনাকে জানাব। আপনার কি বাসাটা খুব জরুরি লাগবে?`;
  }

  if (intent === 'greeting') {
    if (state.area) {
      return `আসসালামু আলাইকুম! কেমন আছেন? বলুন, এখন আপনাকে কীভাবে সাহায্য করতে পারি — নতুন কোনো এলাকায় বাসা খুঁজছেন নাকি ${loc}-এর বাসা নিয়েই কথা বলব?`;
    }
    return 'আসসালামু আলাইকুম! আমি বাসাবন্ধু থেকে বলছি। এই ডিজিটাল যুগে আর রোদে ঘুরে বাসা খুঁজতে হবে না — আপনার কোন এলাকায় এবং কেমন বাসা (ফ্যামিলি, ব্যাচেলর নাকি সাবলেট) লাগবে বলুন, আমি এখনই দেখে দিচ্ছি!';
  }

  if (properties.length > 0) {
    const budgetText = state.budgetMax && !clearedStaleBudget ? ` (${state.budgetMax.toLocaleString('en-US')}৳ বাজেটে)` : '';
    const bedText = state.bedrooms ? `${state.bedrooms} রুমের ` : '';
    const staleAsk = clearedStaleBudget
      ? 'আপনার বাজেট কত টাকার মধ্যে হলে ভালো হয় বলবেন? '
      : '';
    const followUpQ = !state.tenantType && state.isMess !== true
      ? 'উপরের বাসাগুলো দেখুন — আপনার কি ফ্যামিলি, ব্যাচেলর নাকি সাবলেট লাগবে বললে আরও নিখুঁতভাবে বাছাই করে দেবো!'
      : clearedStaleBudget
      ? `${staleAsk}আর কোন মাসের মধ্যে উঠতে চাচ্ছেন?`
      : !state.moveDate
      ? 'উপরের বাসাগুলোর মধ্যে কোনোটা পছন্দ হলো? আর আপনি কোন মাসের মধ্যে উঠবেন?'
      : !state.teamDeclined
      ? 'উপরের কোনোটা কি মনের মতো হলো? নাকি অফিস/ব্যস্ততার কারণে নিজের মতো বাসা খুঁজতে কষ্ট হচ্ছে?'
      : 'উপরের বাসাগুলো দেখে জানান — আরও নতুন বাসা বা অন্য এলাকা দেখতে চাইলে বলবেন!';

    if (broadenedFromSubArea) {
      return `ঠিক ওই ব্লকে এখন খালি নেই, তবে ${AREA_BANGLA_LABELS[state.area] || state.area}-এর আশেপাশে ${monthPrefix}${bedText}${tLabel} হিসেবে ${totalMatched}টি বাসা পেয়েছি (উপরে দেখুন)। ${followUpQ}`;
    }
    return `${loc} এলাকায় ${monthPrefix}${bedText}${tLabel}${budgetText} হিসেবে ${totalMatched}টি নতুন বাসা পেয়েছি — সেরাগুলো উপরে দিলাম! ${followUpQ}`;
  }

  if (!state.area && state.tenantType) {
    return `বুঝেছি, আপনার ${tLabel} লাগবে। ঢাকায় কোন এলাকায় বাসা খুঁজছেন? নিচের যেকোনো একটায় চাপ দিন বা এলাকার নাম লিখুন।`;
  }

  if (state.area && !state.tenantType && state.isMess !== true) {
    const extraInfo = [
      state.bedrooms ? `${state.bedrooms} রুম` : '',
      state.budgetMax ? `${state.budgetMax.toLocaleString('en-US')}৳ বাজেট` : '',
      state.moveDate ? `${state.moveDate} মাস` : '',
    ].filter(Boolean).join(', ');
    return `${loc} এলাকায়${extraInfo ? ` (${extraInfo})` : ''} বাসা খুঁজছেন — বুঝতে পেরেছি! আপনার কি ফ্যামিলি বাসা, ব্যাচেলর, সাবলেট নাকি মেস সিট লাগবে? নিচে চাপ দিলেই এখনই ম্যাচিং বাসা দেখাচ্ছি।`;
  }

  // Zero match: NEVER push ৳1,000 or Alert CTA! Assure warmly & gently ask pain/urgency!
  if (!state.teamDeclined) {
    return `একদম চিন্তা করবেন না! ${loc} এলাকায় এই মুহূর্তে ${monthPrefix}ঠিক এই শর্তে খালি বাসা না থাকলেও আমি আপনার চাহিদাটা নোট করে রাখলাম। আমাদের টিম প্রতিদিন ঢাকার নতুন নতুন খালি বাসা যুক্ত করছে — এই ডিজিটাল যুগে আর দেয়ালে দেয়ালে টু-লেট খুঁজতে হবে না, নতুন বাসা এলেই আমরাই আপনাকে জানিয়ে দেবো!\n\nআচ্ছা, আপনার কি বাসা খুঁজতে অনেক কষ্ট হচ্ছে বা হাতে সময় একদমই কম?`;
  }

  return `একদম চিন্তা করবেন না! ${loc}-এ আপনার ${monthPrefix}চাহিদাটা নোট করা আছে — নতুন খালি বাসা যুক্ত হলেই আমরাই আপনাকে জানিয়ে দেবো। চাইলে আশেপাশের অন্য কোনো এলাকাও দেখতে পারেন!`;
}

class ChatService {
  _normalizeSessionId(sessionId, user) {
    const clean = typeof sessionId === 'string' ? sessionId.trim().slice(0, 120) : '';
    if (clean) return clean;
    if (user && user._id) return `user_${user._id.toString()}`;
    return `anon_${crypto.randomUUID()}`;
  }

  async _findExistingSession({ sessionId, user }) {
    const clean = typeof sessionId === 'string' ? sessionId.trim().slice(0, 120) : '';
    if (user && user._id && clean) {
      return ChatSession.findOne({
        $or: [{ sessionId: clean }, { userId: user._id }],
      }).sort({ lastMessageAt: -1 });
    }
    if (user && user._id) {
      return ChatSession.findOne({ userId: user._id }).sort({ lastMessageAt: -1 });
    }
    if (clean) {
      return ChatSession.findOne({ sessionId: clean });
    }
    return null;
  }

  async recordSearchDemand({
    source = 'app_search',
    sessionId = '',
    deviceId = '',
    user = null,
    queryText = '',
    area = '',
    subArea = '',
    tenantType = '',
    isMess = null,
    minPrice = null,
    budgetMax = null,
    bedrooms = null,
    matchedCount = 0,
    broadenedFromSubArea = false,
  } = {}) {
    try {
      const cleanArea = String(area || '').trim();
      const cleanSubArea = String(subArea || '').trim();
      const cleanTenant = String(tenantType || '').trim();
      const cleanQuery = String(queryText || '').trim();
      const hasBudget = budgetMax !== null && budgetMax !== undefined && Number(budgetMax) > 0;
      const hasMinPrice = minPrice !== null && minPrice !== undefined && Number(minPrice) > 0;
      const hasBeds = bedrooms !== null && bedrooms !== undefined && Number(bedrooms) > 0;

      if (!cleanArea && !cleanSubArea && !cleanTenant && !cleanQuery && !hasBudget && !hasMinPrice && !hasBeds && isMess !== true) {
        return null;
      }

      const cleanSid = String(sessionId || '').trim().slice(0, 120);
      const cleanDid = String(deviceId || '').trim().slice(0, 120);
      const resolvedUserId = user && user._id ? user._id : null;

      if (resolvedUserId && cleanDid) {
        SearchDemandLog.updateMany(
          { deviceId: cleanDid, $or: [{ userId: null }, { userId: { $exists: false } }] },
          { $set: { userId: resolvedUserId, userName: user.name || '', userPhone: user.phoneNumber || '' } }
        ).catch(() => {});
      }

      // Avoid logging duplicate retries of the exact same search within 2 minutes
      const dedupeWindow = new Date(Date.now() - 2 * 60 * 1000);
      const actorOr = [];
      if (resolvedUserId) actorOr.push({ userId: resolvedUserId });
      if (cleanSid) actorOr.push({ sessionId: cleanSid });
      if (cleanDid) actorOr.push({ deviceId: cleanDid });

      if (actorOr.length > 0) {
        const recent = await SearchDemandLog.findOne({
          source,
          $or: actorOr,
          area: cleanArea,
          subArea: cleanSubArea,
          tenantType: cleanTenant,
          queryText: cleanQuery,
          createdAt: { $gte: dedupeWindow },
        });
        if (recent) {
          recent.matchedCount = Number(matchedCount) || 0;
          recent.isUnmatched = (Number(matchedCount) || 0) === 0;
          recent.broadenedFromSubArea = Boolean(broadenedFromSubArea);
          if (hasBudget) recent.budgetMax = Math.round(Number(budgetMax));
          if (resolvedUserId && !recent.userId) {
            recent.userId = resolvedUserId;
            if (user.name) recent.userName = user.name;
            if (user.phoneNumber) recent.userPhone = user.phoneNumber;
          }
          await recent.save();
          return recent;
        }
      }

      const doc = await SearchDemandLog.create({
        source,
        sessionId: cleanSid,
        deviceId: cleanDid,
        userId: resolvedUserId,
        userName: user?.name || '',
        userPhone: user?.phoneNumber || '',
        queryText: cleanQuery.slice(0, 300),
        area: cleanArea,
        subArea: cleanSubArea,
        tenantType: cleanTenant,
        isMess: typeof isMess === 'boolean' ? isMess : null,
        minPrice: hasMinPrice ? Math.round(Number(minPrice)) : null,
        budgetMax: hasBudget ? Math.round(Number(budgetMax)) : null,
        bedrooms: hasBeds ? Math.round(Number(bedrooms)) : null,
        matchedCount: Number(matchedCount) || 0,
        isUnmatched: (Number(matchedCount) || 0) === 0,
        broadenedFromSubArea: Boolean(broadenedFromSubArea),
      });
      return doc;
    } catch (err) {
      console.warn('[ChatService] SearchDemandLog warning:', err.message);
      return null;
    }
  }

  async _saveExchange({ sessionId, deviceId = '', user, userText, assistantPayload, finalState, hadUnmatched = false }) {
    try {
      const resolvedId = this._normalizeSessionId(sessionId, user);
      const now = new Date();
      const newMessages = [];

      const trimmedUser = typeof userText === 'string' ? userText.trim() : '';
      if (trimmedUser) {
        newMessages.push({
          role: 'user',
          text: trimmedUser,
          createdAt: now,
        });
      }

      const propertyIds = Array.isArray(assistantPayload.properties)
        ? assistantPayload.properties.map((p) => p._id || p.id).filter(Boolean)
        : [];

      newMessages.push({
        role: 'assistant',
        text: assistantPayload.replyText,
        propertyIds,
        totalMatched: assistantPayload.totalMatched || 0,
        showAlertCta: Boolean(assistantPayload.showAlertCta),
        showHouseHunterCta: Boolean(assistantPayload.showHouseHunterCta),
        stateSnapshot: finalState || {},
        isAutoFollowUp: false,
        createdAt: new Date(now.getTime() + 1),
      });

      const INTEREST_RANK = { NONE: 0, WARM_PAIN: 1, ASKED_DETAILS: 2, READY_TO_BOOK: 3 };
      const incomingInterest = finalState?.teamInterestLevel || 'NONE';

      const existingSession = await ChatSession.findOne({ sessionId: resolvedId })
        .select('teamInterestLevel userPhone userName userId')
        .lean();
      const prevInterest = existingSession?.teamInterestLevel || 'NONE';
      const bestInterest =
        (INTEREST_RANK[incomingInterest] || 0) >= (INTEREST_RANK[prevInterest] || 0)
          ? incomingInterest
          : prevInterest;

      const setFields = {
        state: finalState || {},
        lastMessageAt: now,
        lastUserInteractionAt: now,
        lastChatSeenAt: now,
        unseenAutoMsgCount: 0,
        autoFollowUpPaused: false,
        foundHouseStatus: 'SEARCHING',
        hadUnmatchedSearch: Boolean(hadUnmatched),
        funnelStage: finalState?.funnelStage || 'DISCOVERY',
        teamInterestLevel: bestInterest,
      };
      if (bestInterest !== 'NONE' && bestInterest !== prevInterest) {
        setFields.teamInterestUpdatedAt = now;
      }
      if (deviceId) {
        setFields.deviceId = String(deviceId).trim().slice(0, 120);
      }
      if (trimmedUser) {
        setFields.lastUserMessage = trimmedUser;
      }
      if (user && user._id) {
        setFields.userId = user._id;
        if (user.name) setFields.userName = user.name;
        if (user.phoneNumber) setFields.userPhone = user.phoneNumber;
      }

      const updateDoc = {
        $setOnInsert: { sessionId: resolvedId },
        $set: setFields,
        $push: {
          messages: {
            $each: newMessages,
            $slice: -60,
          },
        },
        $inc: { messageCount: newMessages.length },
      };

      if (propertyIds.length > 0) {
        updateDoc.$addToSet = { sentPropertyIds: { $each: propertyIds } };
      }

      const updated = await ChatSession.findOneAndUpdate(
        { sessionId: resolvedId },
        updateDoc,
        { upsert: true, new: true }
      );

      // Auto-tag hot 1,000 Tk team-interested chatters in CrmLead so Admin can call & close!
      const resolvedPhone = String(user?.phoneNumber || existingSession?.userPhone || '').replace(/\D/g, '');
      if (bestInterest !== 'NONE' && /^01[3-9]\d{8}$/.test(resolvedPhone)) {
        const crmPriority = bestInterest === 'READY_TO_BOOK' || bestInterest === 'ASKED_DETAILS' ? 'URGENT' : 'HIGH';
        const tagToAdd =
          bestInterest === 'READY_TO_BOOK'
            ? '১০০০৳ বুকিং রেডি (চ্যাট)'
            : bestInterest === 'ASKED_DETAILS'
            ? '১০০০৳ আগ্রহী (চ্যাট)'
            : 'বাসা খুঁজতে ব্যস্ত (চ্যাট)';
        const areaTag = finalState?.area ? ` (${finalState.area})` : '';
        const autoNoteText =
          bestInterest === 'READY_TO_BOOK'
            ? `চ্যাটবটে ১,০০০৳ টিম সার্ভিস নিতে সম্মত হয়েছে${areaTag} — দ্রুত কল করে ক্লোজ করুন!`
            : bestInterest === 'ASKED_DETAILS'
            ? `চ্যাটবটে ১,০০০৳ টিম সার্ভিসের বিস্তারিত জেনেছে${areaTag} — কল দিলে সহজে ক্লোজ হবে।`
            : `চ্যাটবটে জানিয়েছে হাতে সময় কম / বাসা খুঁজতে কষ্ট হচ্ছে${areaTag}।`;

        CrmLead.findOne({ phoneNumber: resolvedPhone })
          .then(async (lead) => {
            if (!lead) {
              await CrmLead.create({
                phoneNumber: resolvedPhone,
                userId: user?._id || existingSession?.userId || null,
                userName: user?.name || existingSession?.userName || '',
                priority: crmPriority,
                leadStatus: 'INTERESTED',
                objectionTags: ['১০০০৳ আগ্রহী', tagToAdd],
                latestNote: autoNoteText,
                notes: [{ text: autoNoteText, adminName: 'চ্যাট অটো-ট্র্যাকার', createdAt: now }],
              });
            } else {
              const tags = Array.from(new Set([...(lead.objectionTags || []), '১০০০৳ আগ্রহী', tagToAdd]));
              lead.objectionTags = tags;
              if (crmPriority === 'URGENT' || lead.priority === 'LOW' || lead.priority === 'MEDIUM') {
                lead.priority = crmPriority;
              }
              if (lead.leadStatus === 'NEW') {
                lead.leadStatus = 'INTERESTED';
              }
              if (!lead.latestNote || lead.latestNote.startsWith('চ্যাটবটে')) {
                lead.latestNote = autoNoteText;
              }
              await lead.save();
            }
          })
          .catch(() => {});
      }

      if (updated && updated.winBackStatus === 'SENT_WHATSAPP') {
        await ChatSession.updateOne(
          { _id: updated._id },
          { $set: { winBackStatus: 'RECOVERED', winBackRecoveredAt: now } }
        ).catch(() => {});
      }
      return resolvedId;
    } catch (err) {
      console.warn('[ChatService] Persist warning:', err.message);
      return this._normalizeSessionId(sessionId, user);
    }
  }

  async assist({ message = '', history = [], state = {}, quickAction = null, sessionId = null, deviceId = '', user = null } = {}) {
    if (quickAction && quickAction.type === 'reset') {
      await this.clearHistory({ sessionId, user });
    }

    const parsed = parseLocalCriteria(message, state, quickAction);
    let finalState = parsed.state;
    let aiReply = null;
    let intent = parsed.intent;
    let aiWantsDbSearch = null;
    let aiPowered = false;
    let aiDiagnostic = parsed.usedAiNeeded ? 'not_run' : 'skipped_local';

    if (parsed.usedAiNeeded && intent !== 'reset') {
      const geminiOut = await callGeminiExtractor({
        message,
        history,
        currentState: finalState,
      });
      aiDiagnostic = geminiOut?.diagnostic || 'null';
      const aiResult = geminiOut?.result || null;

      if (aiResult && typeof aiResult === 'object') {
        aiPowered = true;
        if (aiResult.intent === 'reset') {
          return this.assist({
            message: '',
            history: [],
            state: {},
            quickAction: { type: 'reset' },
            sessionId,
            deviceId,
            user,
          });
        }

        if (aiResult.clearArea === true) {
          finalState.area = null;
          finalState.subArea = null;
        }
        if (aiResult.area && typeof aiResult.area === 'string' && !aiResult.clearArea) {
          finalState.area = aiResult.area.trim();
        }
        if (aiResult.subArea !== undefined && !aiResult.clearArea) {
          finalState.subArea = aiResult.subArea
            ? normalizeSubAreaValue(String(aiResult.subArea))
            : finalState.subArea;
        }
        if (
          aiResult.tenantType &&
          ['Family', 'Bachelor (Male)', 'Bachelor (Female)', 'Sublet', 'Hindu Mess'].includes(aiResult.tenantType)
        ) {
          finalState.tenantType = aiResult.tenantType;
        }
        if (typeof aiResult.isMess === 'boolean') {
          finalState.isMess = aiResult.isMess;
        }
        if (aiResult.budgetMax && !isNaN(Number(aiResult.budgetMax)) && Number(aiResult.budgetMax) >= 1000) {
          finalState.budgetMax = Math.round(Number(aiResult.budgetMax));
        }
        if (aiResult.bedrooms && !isNaN(Number(aiResult.bedrooms)) && Number(aiResult.bedrooms) >= 1) {
          finalState.bedrooms = Math.round(Number(aiResult.bedrooms));
        }
        if (aiResult.moveDate && typeof aiResult.moveDate === 'string') {
          const rm = resolveMonthTarget(aiResult.moveDate);
          finalState.moveDate = rm ? rm.canonicalBn : aiResult.moveDate.trim();
        }
        if (aiResult.intent && ['greeting', 'search', 'new_today', 'question', 'clarify', 'pain_yes', 'team_details_yes', 'team_book_yes'].includes(aiResult.intent)) {
          intent = aiResult.intent;
        }
        if (typeof aiResult.shouldSearchDatabase === 'boolean') {
          aiWantsDbSearch = aiResult.shouldSearchDatabase;
        }
        if (aiResult.replyText && typeof aiResult.replyText === 'string') {
          aiReply = aiResult.replyText.trim();
        }
      }
    }

    const isPureFunnelIntent = [
      'pain_yes',
      'team_details_yes',
      'team_objection',
      'team_book_yes',
      'team_decline',
    ].includes(intent);

    // Fetch already-shown property IDs for this session so we NEVER keep repeating the same 4 houses!
    let prevSentIds = [];
    if (intent !== 'reset') {
      const existingSess = await this._findExistingSession({ sessionId, user });
      if (existingSess && Array.isArray(existingSess.sentPropertyIds)) {
        prevSentIds = existingSess.sentPropertyIds.map((id) => String(id));
      }
    }

    const shouldQuery =
      !isPureFunnelIntent &&
      (intent === 'new_today' ||
        intent === 'more_results' ||
        (intent === 'move_month' && Boolean(finalState.area)) ||
        (intent === 'search' &&
          (aiWantsDbSearch === true || (!aiPowered && parsed.hasNewSearchSignal) || quickAction != null) &&
          Boolean(finalState.area || (finalState.tenantType && finalState.budgetMax))));

    let matchResult = { properties: [], broadenedFromSubArea: false, clearedStaleBudget: false, allExhausted: false, totalMatched: 0, matchedMonthBn: null };
    let todayOtherAreasFallback = false;
    const originalAreaForToday = finalState.area;

    if (intent === 'new_today') {
      matchResult = await findMatchingProperties(finalState, { onlyToday: true, excludeIds: prevSentIds });
      if (matchResult.properties.length === 0 && finalState.area) {
        const allTodayResult = await findMatchingProperties(
          { area: null, subArea: null, tenantType: finalState.tenantType, isMess: finalState.isMess, budgetMax: finalState.budgetMax },
          { onlyToday: true, excludeIds: prevSentIds }
        );
        if (allTodayResult.properties.length > 0) {
          matchResult = allTodayResult;
          todayOtherAreasFallback = true;
        }
      }
    } else if (shouldQuery) {
      matchResult = await findMatchingProperties(finalState, {
        excludeIds: prevSentIds,
        strictExclude: intent === 'more_results',
      });
      if (matchResult.clearedStaleBudget) {
        finalState.budgetMax = null;
      }
    }
    delete finalState._areaChanged;

    // ─── UPDATE 5-STAGE HUMAN CONSULTATIVE FUNNEL STATE & INTEREST LEVEL ───
    const rankInterest = { NONE: 0, WARM_PAIN: 1, ASKED_DETAILS: 2, READY_TO_BOOK: 3 };
    const setInterestAtLeast = (lvl) => {
      if ((rankInterest[lvl] || 0) > (rankInterest[finalState.teamInterestLevel] || 0)) {
        finalState.teamInterestLevel = lvl;
      }
    };

    if (intent === 'pain_yes') {
      finalState.funnelStage = 'TEAM_TEASER';
      finalState.teamDeclined = false;
      setInterestAtLeast('WARM_PAIN');
    } else if (intent === 'team_details_yes') {
      finalState.funnelStage = 'TEAM_EXPLAINED';
      finalState.teamDeclined = false;
      setInterestAtLeast('ASKED_DETAILS');
    } else if (intent === 'team_objection') {
      finalState.funnelStage = 'TEAM_EXPLAINED';
      setInterestAtLeast('ASKED_DETAILS');
    } else if (intent === 'team_book_yes') {
      finalState.funnelStage = 'READY_TO_BOOK';
      finalState.teamDeclined = false;
      setInterestAtLeast('READY_TO_BOOK');
    } else if (intent === 'team_decline') {
      finalState.funnelStage = 'DECLINED';
      finalState.teamDeclined = true;
    } else if (intent === 'move_month' && !finalState.teamDeclined) {
      finalState.funnelStage = 'EMPATHY_PAIN';
    } else if (shouldQuery && (matchResult.properties.length === 0 || matchResult.allExhausted) && finalState.area && !finalState.teamDeclined) {
      finalState.funnelStage = 'EMPATHY_PAIN';
    } else if (
      shouldQuery &&
      matchResult.properties.length > 0 &&
      finalState.moveDate &&
      !finalState.teamDeclined &&
      (finalState.tenantType === 'Family' || (finalState.budgetMax && finalState.budgetMax >= 12000) || finalState.turnCount >= 3)
    ) {
      finalState.funnelStage = 'EMPATHY_PAIN';
    } else if (intent === 'reset') {
      finalState.funnelStage = 'DISCOVERY';
      finalState.teamDeclined = false;
      finalState.teamInterestLevel = 'NONE';
    }

    let replyText = '';
    if (isPureFunnelIntent || intent === 'move_month' || intent === 'more_results') {
      replyText = buildFallbackReply({
        intent,
        state: finalState,
        properties: matchResult.properties,
        broadenedFromSubArea: matchResult.broadenedFromSubArea,
        clearedStaleBudget: matchResult.clearedStaleBudget,
        allExhausted: matchResult.allExhausted,
        totalMatched: matchResult.totalMatched,
      });
    } else if (intent === 'greeting') {
      replyText = aiReply || buildFallbackReply({
        intent: 'greeting',
        state: finalState,
        properties: [],
        broadenedFromSubArea: false,
        totalMatched: 0,
      });
    } else if (intent === 'question' || intent === 'clarify') {
      replyText = aiReply || buildSmartQuestionReply(message, finalState);
    } else if (intent === 'new_today') {
      replyText = buildFallbackReply({
        intent,
        state: finalState,
        properties: matchResult.properties,
        broadenedFromSubArea: false,
        totalMatched: matchResult.totalMatched,
        todayOtherAreasFallback,
        originalArea: originalAreaForToday,
      });
    } else if (shouldQuery && matchResult.properties.length > 0 && aiReply && !matchResult.broadenedFromSubArea && !matchResult.clearedStaleBudget) {
      const followQ = !finalState.moveDate
        ? 'আপনি কোন মাসের মধ্যে উঠবেন?'
        : !finalState.teamDeclined
        ? 'এর মধ্যে কোনোটা কি মনের মতো হলো?'
        : '';
      replyText = `${aiReply}${followQ ? ` ${followQ}` : ''}`;
    } else {
      replyText =
        shouldQuery || intent === 'reset' || !aiReply
          ? buildFallbackReply({
              intent,
              state: finalState,
              properties: matchResult.properties,
              broadenedFromSubArea: matchResult.broadenedFromSubArea,
              clearedStaleBudget: matchResult.clearedStaleBudget,
              allExhausted: matchResult.allExhausted,
              totalMatched: matchResult.totalMatched,
            })
          : aiReply;
    }

    const quickReplies = buildQuickReplies(finalState, matchResult.properties.length, intent);

    // NEVER push Alert button (we auto-track!) and ONLY show House Hunter booking button at Stage 5 (READY_TO_BOOK)!
    const showAlertCta = false;
    const showHouseHunterCta = finalState.funnelStage === 'READY_TO_BOOK';

    const responsePayload = {
      replyText,
      state: finalState,
      properties: matchResult.properties,
      totalMatched: matchResult.totalMatched,
      broadenedFromSubArea: matchResult.broadenedFromSubArea,
      quickReplies,
      showAlertCta,
      showHouseHunterCta,
      funnelStage: finalState.funnelStage,
      teamInterestLevel: finalState.teamInterestLevel,
      aiPowered,
      aiDiagnostic,
    };

    if (intent !== 'reset') {
      responsePayload.sessionId = await this._saveExchange({
        sessionId,
        deviceId,
        user,
        userText: message,
        assistantPayload: responsePayload,
        finalState,
        hadUnmatched: shouldQuery && (matchResult.totalMatched || 0) === 0,
      });

      if (shouldQuery || isPureFunnelIntent) {
        this.recordSearchDemand({
          source: 'chatbot',
          sessionId: responsePayload.sessionId,
          deviceId,
          user,
          queryText: message,
          area: finalState.area || '',
          subArea: finalState.subArea || '',
          tenantType: finalState.tenantType || '',
          isMess: finalState.isMess,
          budgetMax: finalState.budgetMax,
          bedrooms: finalState.bedrooms,
          matchedCount: matchResult.totalMatched || 0,
          broadenedFromSubArea: matchResult.broadenedFromSubArea,
        });
      }
    } else {
      responsePayload.sessionId = this._normalizeSessionId(sessionId, user);
    }

    return responsePayload;
  }

  async getHistory({ sessionId = null, user = null } = {}) {
    const existing = await this._findExistingSession({ sessionId, user });
    if (!existing) {
      return {
        sessionId: this._normalizeSessionId(sessionId, user),
        state: {},
        quickReplies: buildQuickReplies({}, 0, 'reset'),
        messages: [],
      };
    }

    await existing.populate({
      path: 'messages.propertyIds',
      populate: { path: 'owner', select: 'name phoneNumber avatar isPhoneVerified createdAt' },
    });

    const formattedMessages = (existing.messages || []).map((m) => {
      const populatedProps = Array.isArray(m.propertyIds)
        ? m.propertyIds
            .filter((p) => p && typeof p === 'object' && p._id)
            .map((doc) => propertyService.formatProperty(typeof doc.toObject === 'function' ? doc.toObject() : doc))
        : [];

      return {
        id: m._id ? m._id.toString() : `${existing.sessionId}_${Date.now()}`,
        isUser: m.role === 'user',
        text: m.text || '',
        properties: populatedProps,
        totalMatched: m.totalMatched || populatedProps.length,
        showAlertCta: false,
        showHouseHunterCta: Boolean(m.showHouseHunterCta),
        stateSnapshot: m.stateSnapshot || {},
        timestamp: m.createdAt ? new Date(m.createdAt).toISOString() : new Date().toISOString(),
      };
    });

    const restoredState = existing.state || {};
    const lastAssistantMsg = [...formattedMessages].reverse().find((m) => !m.isUser);
    const restoredQuickReplies = buildQuickReplies(
      restoredState,
      lastAssistantMsg?.properties?.length || 0,
      'history'
    );

    return {
      sessionId: existing.sessionId,
      state: restoredState,
      quickReplies: restoredQuickReplies,
      unseenAutoMsgCount: existing.unseenAutoMsgCount || 0,
      foundHouseStatus: existing.foundHouseStatus || 'SEARCHING',
      messages: formattedMessages,
    };
  }

  async clearHistory({ sessionId = null, user = null } = {}) {
    const clean = typeof sessionId === 'string' ? sessionId.trim().slice(0, 120) : '';
    const conditions = [];
    if (clean) conditions.push({ sessionId: clean });
    if (user && user._id) conditions.push({ userId: user._id });
    if (conditions.length === 0) return;

    await ChatSession.updateMany(
      { $or: conditions },
      {
        $set: {
          messages: [],
          state: {},
          sentPropertyIds: [],
          funnelStage: 'DISCOVERY',
          teamInterestLevel: 'NONE',
        },
      }
    );
  }

  async getAdminSessions({ page = 1, limit = 20, area = '', tenantType = '' } = {}) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const filter = { messageCount: { $gt: 0 } };
    if (area && typeof area === 'string' && area.trim()) {
      filter['state.area'] = new RegExp(area.trim(), 'i');
    }
    if (tenantType && typeof tenantType === 'string' && tenantType.trim()) {
      filter['state.tenantType'] = tenantType.trim();
    }

    const [sessions, total] = await Promise.all([
      ChatSession.find(filter)
        .sort({ lastMessageAt: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean(),
      ChatSession.countDocuments(filter),
    ]);

    return {
      sessions,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }
}

module.exports = new ChatService();
