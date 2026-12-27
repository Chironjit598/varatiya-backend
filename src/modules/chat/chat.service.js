const env = require('../../config/env');
const crypto = require('crypto');
const Property = require('../property/property.model');
const propertyService = require('../property/property.service');
const locationHelper = require('../../utils/locationHelper');
const ChatSession = require('./chatSession.model');
const SearchDemandLog = require('./searchDemandLog.model');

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
  };

  let intent = 'search';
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
        },
        usedAiNeeded: false,
      };
    }
    if (quickAction.area !== undefined) {
      state.area = quickAction.area || null;
      state.subArea = quickAction.subArea !== undefined ? (quickAction.subArea || null) : null;
      hasNewSearchSignal = true;
    }
    if (quickAction.tenantType !== undefined) {
      state.tenantType = quickAction.tenantType || null;
      hasNewSearchSignal = true;
    }
    if (quickAction.isMess !== undefined) {
      state.isMess = quickAction.isMess;
      hasNewSearchSignal = true;
    }
    if (quickAction.budgetMax !== undefined) {
      state.budgetMax = quickAction.budgetMax ? Number(quickAction.budgetMax) : null;
      hasNewSearchSignal = true;
    }
    if (quickAction.intent) {
      intent = quickAction.intent;
    }
    return { intent, state, hasNewSearchSignal, usedAiNeeded: false };
  }

  // 1. Check explicit reset / team help / greeting intents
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
      },
      usedAiNeeded: false,
    };
  }

  if (/(টিম দিয়ে|টিম কীভাবে|1000|১০০০|অর্ডার করতে|সময় নেই|somoy nei|khuje pachi na|খুঁজে পাচ্ছি না)/i.test(normalized)) {
    if (/(কিভাবে|কীভাবে|kivabe|কি ভাবে|কী ভাবে|কেমন|koto|কত|\?)/i.test(normalized)) {
      intent = 'question';
    } else {
      intent = 'human_help';
    }
  } else if (/^(hi|hello|assalam|আসসালামু|হ্যালো|হাই|kemon achen|কেমন আছেন)/i.test(normalized) && normalized.length < 28) {
    intent = 'greeting';
  }

  const asksTodayNew =
    /(আজকে|আজ|ajke|ajk|today|নতুন|notun|new|latest|সম্প্রতি|এইমাত্র)/i.test(normalized) &&
    /(আসছে|এসেছে|esece|asche|asece|উঠেছে|uthece|পোস্ট|post|বাসা|basa|রুম|room|সিট|seat|ফ্ল্যাট|flat|টু-লেট|tolet|অপশন)/i.test(normalized) &&
    !/(কীভাবে পোস্ট|পোস্ট করব|পোস্ট করতে|post korbo)/i.test(normalized);

  if (asksTodayNew && intent !== 'human_help') {
    intent = 'new_today';
  }

  if (/(সব এলাকা|পুরো ঢাকা|সারা ঢাকা|অন্য এলাকা|all area|sob elaka|onno elaka)/i.test(normalized)) {
    state.area = null;
    state.subArea = null;
    hasNewSearchSignal = true;
  }

  // 2. Check specific subArea keywords first (e.g., Mirpur 10, Shekhertek, Kazipara)
  let detectedArea = null;
  let detectedSubArea = null;

  for (const item of EXTRA_AREA_KEYWORDS) {
    if (item.keywords.some((kw) => normalized.includes(kw.toLowerCase()))) {
      detectedArea = item.area;
      detectedSubArea = item.subArea || null;
      break;
    }
  }

  // 3. Fallback to BD_AREAS dictionary from locationHelper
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
    state.area = detectedArea;
    state.subArea = detectedSubArea;
    hasNewSearchSignal = true;
  }

  // 4. Tenant type & mess detection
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

  // 5. Budget parsing (avoid treating "100 tk package" / "1000 tk service" as house rent!)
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

  // 6. Bedrooms count
  const bedMatch = cleanNumText.match(/(\d+)\s*(?:bed|bedroom|বেড|বেডরুম|রুম|room)/i);
  if (bedMatch) {
    const beds = Number(bedMatch[1]);
    if (beds >= 1 && beds <= 8) {
      state.bedrooms = beds;
      hasNewSearchSignal = true;
    }
  }

  if (/(খুঁজে দাও|খুঁজে দিন|দেখাও|দেখান|আরেকটা|আরও দেখাও|basa lagbe|room lagbe|flat lagbe|seat lagbe|বাসা লাগবে|রুম লাগবে|সিট লাগবে)/i.test(normalized)) {
    hasNewSearchSignal = true;
  }

  // If user didn't give any new search signal, OR asked an advisory/comparative question ("mirpur naki dhanmondi konta valo?") without explicitly asking to fetch listings -> let AI answer as a question
  const isAdvisoryOrComparative =
    /(নাকি|naki|কোনটা|konta|ভালো হবে|valo hobe|bhalo hobe|কি করব|কী করব|ki korbo|kivabe|কীভাবে|কিভাবে|কেন|kno|keno|মানুষের মত|মানুষের মতো|manuser moto)/i.test(
      normalized
    ) && !/(বাজেট|budget|খুঁজে দাও|খুঁজে দিন|দেখাও|দেখান|basa lagbe|room lagbe|বাসা লাগবে|সিট লাগবে)/i.test(normalized);

  const looksLikeQuestionOrChat =
    isAdvisoryOrComparative ||
    /(কত|koto|কোথায়|kothay|\?|প্যাকেজ|package|নাম্বার|নম্বর|number|কল|call|পেমেন্ট|payment|বিকাশ|bkash|নগদ|nagad|পোস্ট করব|পোস্ট করতে|post korbo|ধন্যবাদ|thanks|thank you|ওকে|ok|আচ্ছা|accha|ভালো|valo|তুমি কে|tumi ke|নাম কি|সাহায্য)/i.test(
      normalized
    );

  if (isAdvisoryOrComparative) {
    intent = 'question';
    hasNewSearchSignal = false;
  } else if (intent === 'search' && !hasNewSearchSignal && (looksLikeQuestionOrChat || text.length > 0)) {
    intent = 'question';
  }

  // Decide if Gemini should analyze the message
  const hasKey = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 10);
  const usedAiNeeded = hasKey && text.length >= 2 && intent !== 'greeting' && intent !== 'reset';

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
    'You are "বাসাবন্ধু সহকারী" (BasaBondhu Assistant), a warm, witty, genuinely helpful Bangladeshi human-like house-rental advisor.',
    'Talk naturally like a real friendly Bangladeshi person in clean, polite Bengali (using "আপনি" / warm conversational tone). Understand Bengali, Banglish, and English effortlessly.',
    'APP FACTS (use naturally when asked):',
    '- BasaBondhu helps people find Family flats, Bachelor seats/rooms, Sublets, and Messes across Dhaka and Bangladesh.',
    '- Users browse listings and get free starter owner contacts; for unlimited landlord numbers for 1 month, there is a 100 Tk/month package (bKash/Nagad).',
    '- For busy users or urgent needs, our House Hunter field team physically finds and finalizes a home in 7 days for 1,000 Tk.',
    '- Users can set Free Alerts ("ফ্রি এলার্ট") for instant notifications, search by Post ID (#123456), or post To-Let ads for free.',
    `Known area enum names (use exact English name when user asks to search): ${validAreaNames}`,
    'Allowed tenantType values: "Family", "Bachelor (Male)", "Bachelor (Female)", "Sublet", "Hindu Mess", or null.',
    `Current session state: ${JSON.stringify(currentState)}`,
    'CRITICAL INSTRUCTIONS:',
    '1. Answer EVERY question thoughtfully like a human advisor! If user asks a comparison ("Mirpur naki Dhanmondi student der jonno valo?"), newcomer advice ("Dhakay notun aschi ki korbo?"), pricing/package questions, or general chat, set intent="question", shouldSearchDatabase=false, and write a warm, genuinely helpful 2-4 sentence Bengali answer in replyText. Do NOT dump properties unless they asked to see listings!',
    '2. If user asks whether new houses came today ("ajke ki new basa esece?"), set intent="new_today", shouldSearchDatabase=true.',
    '3. If user asks to see another area without naming one, set clearArea=true, intent="clarify", shouldSearchDatabase=false, and ask which area they prefer.',
    '4. Only set intent="search" and shouldSearchDatabase=true when user asks to find/show listings or gives area/budget/room criteria to search.',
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
    '  "intent": "search"|"new_today"|"question"|"clarify"|"human_help"|"reset",',
    '  "shouldSearchDatabase": boolean,',
    '  "replyText": "Warm, human-like Bengali reply directly answering the user."',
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
async function findMatchingProperties(state, { onlyToday = false } = {}) {
  if (!onlyToday && !state.area && !state.subArea && !state.tenantType && state.isMess !== true) {
    return { properties: [], broadenedFromSubArea: false, totalMatched: 0 };
  }

  const startToday = onlyToday ? getStartOfTodayBST() : null;

  const buildQuery = ({ includeSubArea = true, includeBedrooms = true } = {}) => {
    const filter = {
      isActive: true,
      isCommunityPaused: { $ne: true },
      ...(startToday ? { createdAt: { $gte: startToday } } : {}),
    };
    const andConditions = [];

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

    if (state.budgetMax && state.budgetMax > 0) {
      const softCeiling = Math.round(state.budgetMax * 1.15);
      // Include negotiable listings only when budget is realistic (>= 4000 Tk for mess/sublet or >= 6000 Tk for family)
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
  let candidates = await Property.find(buildQuery({ includeSubArea: true, includeBedrooms: true }))
    .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
    .sort({ createdAt: -1 })
    .limit(24)
    .lean();

  if (candidates.length === 0 && state.subArea && state.area) {
    candidates = await Property.find(buildQuery({ includeSubArea: false, includeBedrooms: true }))
      .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
      .sort({ createdAt: -1 })
      .limit(24)
      .lean();
    if (candidates.length > 0) {
      broadenedFromSubArea = true;
    }
  }

  if (candidates.length === 0 && state.bedrooms && state.area) {
    candidates = await Property.find(buildQuery({ includeSubArea: false, includeBedrooms: false }))
      .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
      .sort({ createdAt: -1 })
      .limit(24)
      .lean();
  }

  // Rank candidates so exact budget matches & non-default-banner posts with real photos appear first
  const maxBudget = state.budgetMax || 0;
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

  const formatted = candidates.slice(0, 6).map((doc) => propertyService.formatProperty(doc));
  return {
    properties: formatted,
    broadenedFromSubArea,
    totalMatched: candidates.length,
  };
}

function buildQuickReplies(state, matchCount, intent) {
  if (intent === 'reset') {
    return [
      { label: 'ফ্যামিলি বাসা', action: { tenantType: 'Family', isMess: false } },
      { label: 'ব্যাচেলর (ছেলে)', action: { tenantType: 'Bachelor (Male)' } },
      { label: 'ব্যাচেলর (মেয়ে)', action: { tenantType: 'Bachelor (Female)' } },
      { label: 'সাবলেট / সিঙ্গেল রুম', action: { tenantType: 'Sublet', isMess: false } },
      { label: 'মেস সিট', action: { tenantType: 'Bachelor (Male)', isMess: true } },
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
      { label: 'ফ্যামিলি', action: { tenantType: 'Family', isMess: false } },
      { label: 'ব্যাচেলর (ছেলে)', action: { tenantType: 'Bachelor (Male)' } },
      { label: 'ব্যাচেলর (মেয়ে)', action: { tenantType: 'Bachelor (Female)' } },
      { label: 'সাবলেট', action: { tenantType: 'Sublet', isMess: false } },
      { label: 'মেস সিট', action: { tenantType: 'Bachelor (Male)', isMess: true } },
    ];
  }

  if (matchCount > 0) {
    const chips = [];
    if (!state.budgetMax) {
      chips.push(
        { label: '৫–১০ হাজার', action: { budgetMax: 10000 } },
        { label: '১০–১৫ হাজার', action: { budgetMax: 15000 } },
        { label: '১৫–২৫ হাজার', action: { budgetMax: 25000 } }
      );
    }
    chips.push(
      { label: 'অন্য এলাকা দেখব', action: { area: null, subArea: null } },
      { label: 'নতুন করে খুঁজুন', action: { type: 'reset' } }
    );
    return chips;
  }

  return [
    { label: 'সব এলাকা দেখান', action: { area: null, subArea: null } },
    { label: 'নতুন করে খুঁজুন', action: { type: 'reset' } },
  ];
}

function buildSmartQuestionReply(message = '', state = {}) {
  const low = toEnglishDigits(String(message || '')).toLowerCase();

  if (/(নাম্বার|নম্বর|number|কল|call|contact|যোগাযোগ|মালিক|বাড়িওয়ালা)/i.test(low)) {
    return 'যেকোনো বাসার বিস্তারিত পেজে গিয়ে **"বাড়িওয়ালার নম্বর দেখুন"** বাটনে চাপ দিলেই নম্বর দেখতে পারবেন। প্রথম কয়েকটি বাসার নম্বর ফ্রি দেখার পর আনলিমিটেড বাসার নম্বর দেখতে **১০০ টাকা/মাস** প্যাকেজ নিতে পারেন।';
  }
  if (/(100|১০০|প্যাকেজ|package|সাবস্ক্রিপশন|subscription|পেমেন্ট|payment|বিকাশ|bkash|নগদ|nagad)/i.test(low) && !/(1000|১০০০)/i.test(low)) {
    return 'বাসাবন্ধু অ্যাপে **১০০ টাকা/মাস** প্যাকেজ নিলে পুরো ১ মাস আনলিমিটেড টু-লেট ও বাড়িওয়ালার নম্বর দেখতে পারবেন। আর আপনার সময় কম থাকলে **১,০০০ টাকায় (৭ দিন)** আমাদের ফিল্ড টিম সরাসরি আপনার চাহিদামতো বাসা খুঁজে ঠিক করে দেবে।';
  }
  if (/(1000|১০০০|টিম|team|house hunter)/i.test(low)) {
    return 'আমাদের **১,০০০ টাকার টিম সার্ভিসে** আপনার এলাকা, ধরন ও বাজেট অনুযায়ী ফিল্ড এজেন্টরা সরাসরি এলাকায় গিয়ে বাসা খুঁজে ৭ দিনের মধ্যে ব্যবস্থা করে দেয়। নিচের **"টিম দিয়ে বাসা খুঁজে নিন"** বাটনে চাপ দিয়ে অর্ডার করতে পারবেন।';
  }
  if (/(পোস্ট করব|পোস্ট করতে|বিজ্ঞাপন|post korbo|ad dibo)/i.test(low)) {
    return 'অ্যাপের নিচের মেনুতে **"পোস্ট দিন"** বাটনে চাপ দিয়ে বাসার ছবি, ভাড়া ও ঠিকানা দিলে ফ্রিতেই টু-লেট পোস্ট করতে পারবেন!';
  }
  if (/(পোস্ট আইডি|post id|id দিয়ে|আইডি দিয়ে)/i.test(low)) {
    return 'অ্যাপের হোম স্ক্রিনের সার্চ বক্সে যেকোনো বাসার **পোস্ট আইডি** (যেমন: 458848) লিখে সার্চ করলেই সরাসরি সেই বাসাটি চলে আসবে।';
  }
  if (/(ধন্যবাদ|thanks|thank you|ওকে|ok|আচ্ছা|accha|ভালো|good|জি|ji)/i.test(low)) {
    return 'জি, অবশ্যই! আপনার আর কোনো এলাকায় বাসা খুঁজতে হলে বা কোনো প্রশ্ন থাকলে নির্দ্বিধায় লিখুন।';
  }
  if (/(তুমি কে|tumi ke|আপনি কে|কে বলছেন)/i.test(low)) {
    return 'আমি **বাসাবন্ধু সহকারী**। ঢাকার যেকোনো এলাকার ফ্যামিলি, ব্যাচেলর, সাবলেট বা মেস সিট খুঁজে দেওয়া এবং অ্যাপের যেকোনো প্রশ্নে সাহায্য করতে পারি!';
  }

  const areaHint = state?.area ? ` (${getAreaDisplayName(state.area, state.subArea)} ছাড়াও অন্য কোনো এলাকায় দেখতে চাইলে এলাকার নাম লিখুন)` : '';
  return `আমি আপনার প্রশ্নটি বুঝতে পেরেছি—দয়া করে আরেকটু স্পষ্ট করে বলুন আপনি অ্যাপের কোন সুবিধা (যেমন: মালিকের নম্বর, ১০০/১০০০ টাকার প্যাকেজ, পোস্ট আইডি) জানতে চাচ্ছেন, নাকি নতুন কোনো এলাকার বাসা খুঁজছেন?${areaHint}`;
}

function buildFallbackReply({
  intent,
  state,
  properties,
  broadenedFromSubArea,
  totalMatched,
  todayOtherAreasFallback = false,
  originalArea = null,
}) {
  if (intent === 'reset') {
    return 'চলুন নতুন করে শুরু করি! আপনার কোন লোকেশনে এবং কেমন বাসা (ফ্যামিলি, ব্যাচেলর, সাবলেট নাকি মেস সিট) লাগবে? নিচের বাটনে চাপ দিন অথবা লিখে জানান।';
  }

  if (intent === 'new_today') {
    if (properties.length > 0 && todayOtherAreasFallback && originalArea) {
      const origBn = AREA_BANGLA_LABELS[originalArea] || originalArea;
      return `আজকে ${origBn} এলাকায় এখনো নতুন কোনো বাসা পোস্ট হয়নি, তবে আজকে ঢাকায় মোট ${totalMatched}টি নতুন বাসা পোস্ট হয়েছে। নিচে দেখুন:`;
    }
    if (properties.length > 0) {
      const locText = state.area ? `${getAreaDisplayName(state.area, state.subArea)} এলাকায় ` : '';
      return `আজকে ${locText}নতুন ${totalMatched}টি বাসা পোস্ট হয়েছে! নিচের কার্ডগুলো দেখুন:`;
    }
    const locText = state.area ? `${getAreaDisplayName(state.area, state.subArea)} এলাকায় ` : '';
    return `আজকে এখনো ${locText}নতুন কোনো বাসা পোস্ট হয়নি। আপনি চাইলে ফ্রি এলার্ট চালু রাখতে পারেন—নতুন বাসা উঠলেই সাথে সাথে নোটিফিকেশন পাবেন!`;
  }

  if (intent === 'human_help') {
    return 'কোনো চিন্তা নেই! আপনার সময় কম থাকলে বা নির্দিষ্ট চাহিদামতো বাসা না পেলে আমাদের ফিল্ড টিম ৭ দিনের মধ্যে আপনার লোকেশনে বাসা খুঁজে দেবে (সার্ভিস চার্জ ১,০০০ টাকা)। নিচের বাটনে চাপ দিয়ে সরাসরি রিকোয়েস্ট দিতে পারেন।';
  }

  if (intent === 'greeting' && !state.area && !state.tenantType) {
    return 'আসসালামু আলাইকুম! আপনার কোন লোকেশনে বাসা লাগবে? ফ্যামিলি নাকি ব্যাচেলর (বা সাবলেট/মেস) এবং বাজেটসহ বিস্তারিত বলুন, আমি আপনার জন্য সেরা বাসা খুঁজে দিচ্ছি।';
  }

  if (!state.area && state.tenantType) {
    const tLabel = TENANT_LABELS_BN[state.tenantType] || state.tenantType;
    return `বুঝেছি, আপনার ${tLabel} বাসা প্রয়োজন। এবার কোন এলাকায় (যেমন: মিরপুর, ধানমন্ডি, মোহাম্মদপুর, উত্তরা, বাড্ডা) বাসা খুঁজছেন তা লিখুন বা নিচের অপশন থেকে বেছে নিন।`;
  }

  if (state.area && !state.tenantType && state.isMess !== true) {
    const loc = getAreaDisplayName(state.area, state.subArea);
    return `${loc} এলাকায় বাসা খুঁজছেন—দারুণ! আপনার কোন ধরনের বাসা লাগবে: ফ্যামিলি, ব্যাচেলর (ছেলে/মেয়ে), সাবলেট নাকি মেস সিট? জানালে এখনই ম্যাচিং বাসা দেখাচ্ছি।`;
  }

  if (properties.length > 0) {
    const loc = getAreaDisplayName(state.area, state.subArea);
    const tLabel = state.isMess
      ? 'মেস/সিট'
      : TENANT_LABELS_BN[state.tenantType] || 'বাসা';
    const budgetText = state.budgetMax ? ` (${state.budgetMax.toLocaleString('en-US')} টাকার আশেপাশে)` : '';

    if (broadenedFromSubArea) {
      return `ঠিক ওই নির্দিষ্ট ব্লকে এই মুহূর্তে খালি বাসা পাইনি, তবে ${AREA_BANGLA_LABELS[state.area] || state.area} এলাকার কাছাকাছি ${totalMatched}টি ${tLabel} পাওয়া গেছে। নিচের কার্ডগুলোতে ক্লিক করে বিস্তারিত দেখতে পারেন:`;
    }
    return `${loc} এলাকায় ${tLabel}${budgetText} হিসেবে ${totalMatched}টি অপশন পেয়েছি! নিচের কার্ডগুলো দেখুন — চাইলে বাজেট বা এলাকা পরিবর্তন করে আরও খুঁজতে পারেন।`;
  }

  const loc = getAreaDisplayName(state.area, state.subArea);
  return `এই মুহূর্তে ${loc}-এ আপনার দেওয়া শর্তে কোনো সক্রিয় বিজ্ঞাপন পাওয়া যায়নি। তবে আপনি চাইলে ফ্রি এলার্ট চালু রাখতে পারেন (নতুন বাসা এলেই নোটিফিকেশন পাবেন) অথবা আমাদের টিম দিয়ে ১,০০০ টাকায় সরাসরি বাসা খুঁজে নিতে পারেন।`;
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

      const setFields = {
        state: finalState || {},
        lastMessageAt: now,
        lastUserInteractionAt: now,
        lastChatSeenAt: now,
        unseenAutoMsgCount: 0,
        autoFollowUpPaused: false,
        foundHouseStatus: 'SEARCHING',
        hadUnmatchedSearch: Boolean(hadUnmatched),
      };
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
          finalState.moveDate = aiResult.moveDate.trim();
        }
        if (aiResult.intent && ['search', 'new_today', 'question', 'clarify', 'human_help'].includes(aiResult.intent)) {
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

    const shouldQuery =
      intent === 'new_today' ||
      (intent === 'search' &&
        (aiWantsDbSearch === true || (!aiPowered && parsed.hasNewSearchSignal) || quickAction != null) &&
        Boolean(finalState.area || (finalState.tenantType && finalState.budgetMax)));

    let matchResult = { properties: [], broadenedFromSubArea: false, totalMatched: 0 };
    let todayOtherAreasFallback = false;
    const originalAreaForToday = finalState.area;

    if (intent === 'new_today') {
      matchResult = await findMatchingProperties(finalState, { onlyToday: true });
      if (matchResult.properties.length === 0 && finalState.area) {
        const allTodayResult = await findMatchingProperties(
          { area: null, subArea: null, tenantType: finalState.tenantType, isMess: finalState.isMess, budgetMax: finalState.budgetMax },
          { onlyToday: true }
        );
        if (allTodayResult.properties.length > 0) {
          matchResult = allTodayResult;
          todayOtherAreasFallback = true;
        }
      }
    } else if (shouldQuery) {
      matchResult = await findMatchingProperties(finalState);
    }

    let replyText = '';
    if (intent === 'question' || intent === 'clarify') {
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
    } else if (shouldQuery && matchResult.properties.length > 0 && aiReply && !matchResult.broadenedFromSubArea) {
      replyText = `${aiReply} (মোট ${matchResult.totalMatched}টি বাসা পাওয়া গেছে — নিচে দেখুন)`;
    } else {
      replyText =
        shouldQuery || intent === 'reset' || intent === 'human_help' || !aiReply
          ? buildFallbackReply({
              intent,
              state: finalState,
              properties: matchResult.properties,
              broadenedFromSubArea: matchResult.broadenedFromSubArea,
              totalMatched: matchResult.totalMatched,
            })
          : aiReply;
    }

    const quickReplies = buildQuickReplies(finalState, matchResult.properties.length, intent);

    const hasSearchedArea = Boolean(finalState.area);
    const showAlertCta =
      (shouldQuery || intent === 'new_today') &&
      hasSearchedArea &&
      matchResult.properties.length === 0;
    const showHouseHunterCta =
      intent === 'human_help' ||
      ((shouldQuery || intent === 'new_today') && hasSearchedArea && matchResult.properties.length === 0);

    const responsePayload = {
      replyText,
      state: finalState,
      properties: matchResult.properties,
      totalMatched: matchResult.totalMatched,
      broadenedFromSubArea: matchResult.broadenedFromSubArea,
      quickReplies,
      showAlertCta,
      showHouseHunterCta,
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

      if (shouldQuery || intent === 'human_help') {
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
        showAlertCta: Boolean(m.showAlertCta),
        showHouseHunterCta: Boolean(m.showHouseHunterCta),
        stateSnapshot: m.stateSnapshot || {},
        timestamp: m.createdAt ? new Date(m.createdAt).toISOString() : new Date().toISOString(),
      };
    });

    return {
      sessionId: existing.sessionId,
      state: existing.state || {},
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
      { $set: { messages: [], state: {} } }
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
