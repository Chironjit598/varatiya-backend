/**
 * BasaBondhu Anti-Bypass / Anti-Circumvention Message & Field Guard
 *
 * Allows:
 *  - General area, road name, nearby landmark, floor, rent, service charge, utilities, room specs
 *
 * Blocks (send failed + concise Bengali rule explanation):
 *  1. PHONE_NUMBER: Any mobile/phone number (11-digit BD, +880, spaced digits, Bangla digits, spelled-out digits)
 *  2. OFF_PLATFORM: WhatsApp, IMO, Facebook, Messenger, Telegram, email, URLs, "call me / নম্বর দাও / বাইরে কথা"
 *  3. EXACT_ADDRESS: Exact house/holding/flat/apartment/plot number, exact building name, Google Maps link, landlord contact
 */

const BANGLA_DIGIT_MAP = {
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

function normalizeDigits(text) {
  return String(text || '').replace(/[০-৯]/g, (d) => BANGLA_DIGIT_MAP[d] || d);
}

// Convert spelled-out numbers (Bangla & English) into digits for obfuscation detection
const WORD_DIGIT_PATTERNS = [
  [/\b(zero|oh|শূন্য|শুন্য|জিরো)\b/gi, '0'],
  [/\b(one|এক|ওয়ান|ওয়ান)\b/gi, '1'],
  [/\b(two|দুই|টু)\b/gi, '2'],
  [/\b(three|তিন|থ্রি)\b/gi, '3'],
  [/\b(four|চার|ফোর)\b/gi, '4'],
  [/\b(five|পাঁচ|পাচ|ফাইভ)\b/gi, '5'],
  [/\b(six|ছয়|ছয়|সিক্স)\b/gi, '6'],
  [/\b(seven|সাত|সেভেন)\b/gi, '7'],
  [/\b(eight|আট|এইট)\b/gi, '8'],
  [/\b(nine|নয়|নয়|নাইন)\b/gi, '9'],
];

function extractSpelledDigits(text) {
  let converted = normalizeDigits(text);
  for (const [regex, digit] of WORD_DIGIT_PATTERNS) {
    converted = converted.replace(regex, digit);
  }
  return converted;
}

/**
 * Validate a chat message or public field against BasaBondhu safety rules.
 * @param {string} rawText
 * @returns {{ allowed: boolean, violationType: string|null, ruleTitle: string|null, reason: string|null }}
 */
function checkMessageCompliance(rawText) {
  const original = String(rawText || '').trim();
  if (!original) {
    return {
      allowed: false,
      violationType: 'EMPTY',
      ruleTitle: 'খালি মেসেজ',
      reason: 'অনুগ্রহ করে কিছু লিখে তারপর পাঠান।',
    };
  }

  const normalized = normalizeDigits(original);
  const lower = normalized.toLowerCase();

  // ---------------------------------------------------------------------------
  // 1. PHONE NUMBER DETECTION (Direct, spaced, dashed, +880, Bangla digits, spelled-out)
  // ---------------------------------------------------------------------------
  // Strip separators between digits (spaces, hyphens, dots, underscores, slashes, parens)
  const compactDigitsOnly = normalized.replace(/[^0-9]/g, '');
  // Standard BD mobile pattern with optional separators
  const bdPhoneLooseRegex = /(?:\+?88[\s\-._()]*)?0[\s\-._()]*1[\s\-._()]*[3-9](?:[\s\-._()]*\d){8}/;
  // Also catch 01[3-9] followed by 6+ digits (partial phone leak attempt like "01712345...")
  const partialPhoneRegex = /(?:\+?88[\s\-._()]*)?0[\s\-._()]*1[\s\-._()]*[3-9](?:[\s\-._()]*\d){5,}/;

  // Spelled-out phone detection (e.g. "zero one seven ...")
  const spelledConverted = extractSpelledDigits(original);
  const spelledCompact = spelledConverted.replace(/[^0-9]/g, '');

  // Note: Rent prices like "18000" have 5 digits; two prices "18000 2000" have 9 digits total
  // so only trigger compactDigitsOnly when >= 9 digits AND contains a BD mobile prefix "01[3-9]" or "8801"
  // OR there is a continuous 8+ digit numeric sequence.
  const continuousEightDigits = /\d{8,}/.test(normalized);
  const hasBdMobileInCompact = /(?:88)?01[3-9]\d{6,}/.test(compactDigitsOnly);
  const hasBdMobileInSpelled = /(?:88)?01[3-9]\d{5,}/.test(spelledCompact);

  if (
    bdPhoneLooseRegex.test(normalized) ||
    partialPhoneRegex.test(normalized) ||
    continuousEightDigits ||
    hasBdMobileInCompact ||
    hasBdMobileInSpelled
  ) {
    return {
      allowed: false,
      violationType: 'PHONE_NUMBER',
      ruleTitle: 'ব্যক্তিগত নম্বর শেয়ার নিষিদ্ধ',
      reason:
        'BasaBondhu-এর নিয়ম অনুযায়ী ডিল কনফার্ম হওয়ার আগে কোনো মোবাইল নম্বর বা যোগাযোগের নম্বর শেয়ার করা যাবে না।',
    };
  }

  // ---------------------------------------------------------------------------
  // 2. OFF-PLATFORM CONTACT / SOCIAL / LINKS / BYPASS ATTEMPTS
  // ---------------------------------------------------------------------------
  const offPlatformPatterns = [
    /\b(whatsapp|whats\s*app|wapp|wp\s*no|wa\.me)\b/i,
    /(হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ|হোয়াটস\s*অ্যাপ|হোয়াটস\s*অ্যাপ|হোয়াটস্যাপ|ওয়াটসঅ্যাপ)/i,
    /\b(imo|viber|telegram|t\.me|messenger|facebook|fb\.com|fb\s*id|instagram|insta|snapchat|skype)\b/i,
    /(ইমো|টেলিগ্রাম|মেসেঞ্জার|ফেসবুক|এফবি\s*আইডি|ভাইবার|ইনস্টাগ্রাম)/i,
    /([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i,
    /(https?:\/\/|www\.|\.com\b|\.net\b|\.org\b|maps\.app|goo\.gl)/i,
    /(কল\s*(দাও|দিন|করুন|করেন|দিয়েন)|ফোন\s*(দাও|দিন|করুন|নম্বর|নাম্বার)|নাম্বার\s*(দাও|দিন|দেন|পাঠাও|পাঠান)|নম্বর\s*(দাও|দিন|দেন|পাঠাও|পাঠান))/i,
    /\b(call\s*me|give\s*(me\s*)?(your\s*)?number|phone\s*number|mobile\s*number|contact\s*number|my\s*number|inbox\s*me|outside\s*app|direct\s*deal)\b/i,
    /(বাইরে\s*(কথা|ডিল|দেখা)|প্ল্যাটফর্মের\s*বাইরে|অ্যাপের\s*বাইরে|সরাসরি\s*মালিকের|মালিকের\s*(নম্বর|নাম্বার|ফোন)|কেয়ারটেকারের\s*(নম্বর|নাম্বার|ফোন)|দালাল\s*ছাড়া\s*আলাদা)/i,
    /(লাইভ\s*লোকেশন|গুগল\s*ম্যাপ|ম্যাপ\s*লিংক|live\s*location|google\s*map|location\s*pin)/i,
  ];

  for (const pattern of offPlatformPatterns) {
    if (pattern.test(lower) || pattern.test(original)) {
      return {
        allowed: false,
        violationType: 'OFF_PLATFORM',
        ruleTitle: 'প্ল্যাটফর্মের বাইরে যোগাযোগ নিষিদ্ধ',
        reason:
          'নিরাপত্তার স্বার্থে BasaBondhu অ্যাপের বাইরে (WhatsApp, IMO, Facebook, ফোন কল বা লিংক) যোগাযোগ করার চেষ্টা করা যাবে না। সব কথা এই চ্যাটেই বলুন।',
      };
    }
  }

  // ---------------------------------------------------------------------------
  // 3. EXACT HOUSE / HOLDING / FLAT / BUILDING / PLOT NUMBER DETECTION
  // (Road name & general area ARE allowed, e.g. "মিরপুর ১০, রোড ৭", "মহাখালী ওয়্যারলেস")
  // ---------------------------------------------------------------------------
  const exactAddressPatterns = [
    // Bangla exact house/holding/flat/plot numbers
    /(বাড়ি|বাড়ী|বাড়ী|বাসা|হাউজ|হাউস|হোল্ডিং|প্লট|ভবন|বিল্ডিং|ফ্ল্যাট|অ্যাপার্টমেন্ট)\s*(নং|নম্বর|নাম্বার|নংঃ|নং:|-|#|:)?\s*[0-9]+[a-zA-Zক-হ/\\-]*/i,
    /(বাড়ির|বাসার|হোল্ডিং|প্লট|ফ্ল্যাটের|বিল্ডিংয়ের|বিল্ডিংএর|ভবনের)\s*(নম্বর|নাম্বার|নং|নাম)/i,
    /(হুবহু\s*ঠিকানা|সঠিক\s*বাসা\s*নম্বর|বাসা\s*নম্বর|বাড়ি\s*নম্বর|বাড়ির\s*নাম|বিল্ডিংয়ের\s*নাম|মালিকের\s*নাম)/i,
    // English / Banglish exact house / holding / flat / plot numbers
    /\b(house|bari|basa|holding|plot|flat|apt|apartment|building|bldg|tower|villa|mansion|manzil)\s*(no\.?|num\.?|number|#|:|-)?\s*[0-9]+[a-z0-9/\\-]*/i,
    /\b(h\s*#|h\s*no\.?|h-\d+|f-\d+|apt\s*#|flat\s*#)\s*[a-z0-9]*/i,
    /\b(house\s*no|house\s*number|holding\s*no|holding\s*number|flat\s*no|flat\s*number|plot\s*no|basa\s*no|basa\s*number|bari\s*no|bari\s*number|exact\s*address)\b/i,
    // Common BD address slash notation like "12/A", "45/B", "23/3/A" (not dates like 01/05 or 1/2)
    /(?:^|[\s,])\d{1,4}\s*\/\s*[a-zA-Zক-হ]\b/,
  ];

  for (const pattern of exactAddressPatterns) {
    if (pattern.test(normalized) || pattern.test(original)) {
      return {
        allowed: false,
        violationType: 'EXACT_ADDRESS',
        ruleTitle: 'সুনির্দিষ্ট বাসা/হোল্ডিং নম্বর শেয়ার নিষিদ্ধ',
        reason:
          'নিয়ম অনুযায়ী আপনি এলাকার নাম ও রাস্তার তথ্য বলতে পারবেন, কিন্তু ডিল কনফার্ম হওয়ার আগে সুনির্দিষ্ট বাসা নম্বর, হোল্ডিং, ফ্ল্যাট নম্বর বা বাড়ির নাম শেয়ার করা যাবে না।',
      };
    }
  }

  return {
    allowed: true,
    violationType: null,
    ruleTitle: null,
    reason: null,
  };
}

module.exports = {
  checkMessageCompliance,
  normalizeDigits,
};
