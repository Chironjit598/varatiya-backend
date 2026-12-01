/**
 * BasaBondhu 3-Tier Anti-Bypass / Anti-Circumvention Message & Field Guard
 *
 * Tier 1 (0ms, Free): Instant Local Hard-Block
 *   - Direct phone numbers (English/Bangla, spaced, spelled-out, or split across consecutive messages)
 *   - Obvious off-platform apps/links (WhatsApp, IMO, Facebook, URLs, emails, map links)
 *   - Obvious exact house/holding/flat/plot numbers (e.g. "বাসা ২৪/এ", "House 12/B", "Holding 45")
 *
 * Tier 2 (0ms, Free): Suspiciousness Triage
 *   - Clearly innocent messages (greetings, rent/room/floor/utility questions, area/road talk)
 *     skip OpenAI completely -> 0ms latency & ~75-80% lower API cost!
 *   - Suspicious messages (ambiguous numbers, Banglish obfuscation, pinpoint building/gate hints,
 *     contact/meet/landlord hints, or any message right after a recent block) trigger Tier 3.
 *
 * Tier 3 (OpenAI gpt-4o-mini): Context-Aware AI Inspection
 *   - Evaluates the new message together with the last 5 chat messages.
 *   - Catches clever evasions, Banglish codes, split hints, and hidden directions.
 *   - Gracefully falls back to Tier 1 if OPENAI_API_KEY is unset or request times out.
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

// Convert spelled-out numbers (Bangla, Banglish & English) into digits for obfuscation detection
const WORD_DIGIT_PATTERNS = [
  [/\b(zero|oh|shunno|shunyo|jiro|শূন্য|শুন্য|জিরো)\b/gi, '0'],
  [/\b(one|ek|ak|এক|ওয়ান|ওয়ান)\b/gi, '1'],
  [/\b(two|dui|duy|দুই|টু)\b/gi, '2'],
  [/\b(three|tin|teen|তিন|থ্রি)\b/gi, '3'],
  [/\b(four|char|চার|ফোর)\b/gi, '4'],
  [/\b(five|pach|paach|পাঁচ|পাচ|ফাইভ)\b/gi, '5'],
  [/\b(six|choy|choi|ছয়|ছয়|সিক্স)\b/gi, '6'],
  [/\b(seven|sat|shat|সাত|সেভেন)\b/gi, '7'],
  [/\b(eight|at|aat|আট|এইট)\b/gi, '8'],
  [/\b(nine|noy|noi|নয়|নয়|নাইন)\b/gi, '9'],
];

function extractSpelledDigits(text) {
  let converted = normalizeDigits(text);
  for (const [regex, digit] of WORD_DIGIT_PATTERNS) {
    converted = converted.replace(regex, digit);
  }
  return converted;
}

function countSpelledDigitWords(text) {
  let count = 0;
  const raw = String(text || '');
  for (const [regex] of WORD_DIGIT_PATTERNS) {
    const matches = raw.match(regex);
    if (matches) count += matches.length;
  }
  return count;
}

/**
 * Tier 1: Synchronous deterministic hard-block check (used for public form fields & instant chat blocks).
 * @param {string} rawText
 * @param {Array<{senderRole?: string, text?: string, isBlocked?: boolean}>} recentMessages
 * @param {string} currentSenderRole
 * @returns {{ allowed: boolean, violationType: string|null, ruleTitle: string|null, reason: string|null, checkedBy: string }}
 */
function checkMessageCompliance(rawText, recentMessages = [], currentSenderRole = '') {
  const original = String(rawText || '').trim();
  if (!original) {
    return {
      allowed: false,
      violationType: 'EMPTY',
      ruleTitle: 'খালি মেসেজ',
      reason: 'অনুগ্রহ করে কিছু লিখে তারপর পাঠান।',
      checkedBy: 'LOCAL_RULE',
    };
  }

  const normalized = normalizeDigits(original);
  const lower = normalized.toLowerCase();

  // ---------------------------------------------------------------------------
  // 1. PHONE NUMBER DETECTION (Direct, spaced, dashed, +880, Bangla, spelled-out, or split)
  // ---------------------------------------------------------------------------
  const compactDigitsOnly = normalized.replace(/[^0-9]/g, '');
  const bdPhoneLooseRegex = /(?:\+?88[\s\-._()]*)?0[\s\-._()]*1[\s\-._()]*[3-9](?:[\s\-._()]*\d){8}/;
  const partialPhoneRegex = /(?:\+?88[\s\-._()]*)?0[\s\-._()]*1[\s\-._()]*[3-9](?:[\s\-._()]*\d){5,}/;

  const spelledConverted = extractSpelledDigits(original);
  const spelledCompact = spelledConverted.replace(/[^0-9]/g, '');

  const continuousEightDigits = /\d{8,}/.test(normalized);
  const hasBdMobileInCompact = /(?:88)?01[3-9]\d{6,}/.test(compactDigitsOnly);
  const hasBdMobileInSpelled = /(?:88)?01[3-9]\d{5,}/.test(spelledCompact);

  // Split phone number across last 2 messages from the SAME sender (e.g. "01712" then "345678")
  let hasSplitPhone = false;
  if (compactDigitsOnly.length >= 2 && Array.isArray(recentMessages) && recentMessages.length > 0) {
    const sameSenderRecent = recentMessages
      .filter((m) => !currentSenderRole || String(m.senderRole || '').toUpperCase() === currentSenderRole.toUpperCase())
      .slice(-2);
    const combinedDigits =
      sameSenderRecent.map((m) => normalizeDigits(m.text || '').replace(/[^0-9]/g, '')).join('') +
      compactDigitsOnly;
    if (/(?:88)?01[3-9]\d{7,}/.test(combinedDigits)) {
      hasSplitPhone = true;
    }
  }

  if (
    bdPhoneLooseRegex.test(normalized) ||
    partialPhoneRegex.test(normalized) ||
    continuousEightDigits ||
    hasBdMobileInCompact ||
    hasBdMobileInSpelled ||
    hasSplitPhone
  ) {
    return {
      allowed: false,
      violationType: 'PHONE_NUMBER',
      ruleTitle: 'ব্যক্তিগত নম্বর শেয়ার নিষিদ্ধ',
      reason:
        'BasaBondhu-এর নিয়ম অনুযায়ী ডিল কনফার্ম হওয়ার আগে কোনো মোবাইল নম্বর বা যোগাযোগের নম্বর শেয়ার করা যাবে না।',
      checkedBy: 'LOCAL_RULE',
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
    /\b(call\s*(me|dao|din|korun)|give\s*(me\s*)?(your\s*)?number|phone\s*number|mobile\s*number|contact\s*number|my\s*number|inbox\s*(me|koro|korun)|outside\s*app|direct\s*deal)\b/i,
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
        checkedBy: 'LOCAL_RULE',
      };
    }
  }

  // ---------------------------------------------------------------------------
  // 3. EXACT HOUSE / HOLDING / FLAT / BUILDING / PLOT NUMBER DETECTION
  // ---------------------------------------------------------------------------
  const exactAddressPatterns = [
    /(বাড়ি|বাড়ী|বাড়ী|বাসা|হাউজ|হাউস|হোল্ডিং|প্লট|ভবন|বিল্ডিং|ফ্ল্যাট|অ্যাপার্টমেন্ট)\s*(নং|নম্বর|নাম্বার|নংঃ|নং:|-|#|:)?\s*[0-9]+[a-zA-Zক-হ/\\-]*/i,
    /(বাড়ির|বাসার|হোল্ডিং|প্লট|ফ্ল্যাটের|বিল্ডিংয়ের|বিল্ডিংএর|ভবনের)\s*(নম্বর|নাম্বার|নং|নাম)/i,
    /(হুবহু\s*ঠিকানা|সঠিক\s*বাসা\s*নম্বর|বাসা\s*নম্বর|বাড়ি\s*নম্বর|বাড়ির\s*নাম|বিল্ডিংয়ের\s*নাম|মালিকের\s*নাম)/i,
    /\b(house|bari|basa|holding|plot|flat|apt|apartment|building|bldg|tower|villa|mansion|manzil)\s*(no\.?|num\.?|number|#|:|-)?\s*[0-9]+[a-z0-9/\\-]*/i,
    /\b(h\s*#|h\s*no\.?|h-\d+|f-\d+|apt\s*#|flat\s*#)\s*[a-z0-9]*/i,
    /\b(house\s*no|house\s*number|holding\s*no|holding\s*number|flat\s*no|flat\s*number|plot\s*no|basa\s*no|basa\s*number|bari\s*no|bari\s*number|exact\s*address)\b/i,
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
        checkedBy: 'LOCAL_RULE',
      };
    }
  }

  return {
    allowed: true,
    violationType: null,
    ruleTitle: null,
    reason: null,
    checkedBy: 'LOCAL_RULE',
  };
}

/**
 * Tier 2: Fast local triage to decide whether a message is suspicious enough to invoke OpenAI.
 * Clearly innocent messages (greetings, rent/room/utility Q&A) return { suspicious: false } -> 0ms & $0!
 */
function detectSuspiciousSignals(rawText, recentMessages = []) {
  const original = String(rawText || '').trim();
  const normalized = normalizeDigits(original);
  const lower = normalized.toLowerCase();
  const triggers = [];

  // Trigger A: Recent violation in last 3 messages (High-Alert window — users often rephrase right after a block)
  if (Array.isArray(recentMessages) && recentMessages.slice(-3).some((m) => m.isBlocked === true)) {
    triggers.push('RECENT_VIOLATION');
  }

  // Trigger B: Multiple spelled-out digits (Bangla / Banglish / English)
  if (countSpelledDigitWords(original) >= 2) {
    triggers.push('SPELLED_DIGITS');
  }

  // Trigger C: Suspicious digits (ignore purely benign rent/room/floor/road/sector mentions)
  const digitMatches = normalized.match(/\d+/g) || [];
  if (digitMatches.length > 0) {
    // Strip known benign numeric contexts like "15000 tk", "15000 টাকা", "2 bed", "4 tola", "4র্থ তলা", "road 6", "sector 10", "mirpur 10"
    const withoutBenignNumbers = lower
      .replace(/\d{3,6}\s*(tk|taka|bdt|টাকা|হাজার|৳)/gi, '')
      .replace(/(ভাড়া|ভাড়া|সার্ভিস\s*চার্জ|বিল|এডভান্স|অ্যাডভান্স|বাজেট|rent|charge|bill|budget|advance)\s*[:\-]?\s*\d{3,6}/gi, '')
      .replace(/(road|rd|sector|sec|block|mirpur|uttara|dhanmondi|gulshan|banani|রোড|রাস্তা|সেক্টর|ব্লক|মিরপুর|উত্তরা|ধানমন্ডি|গুলশান|বনানী)\s*[-#:]?\s*\d{1,2}/gi, '')
      .replace(/\d{1,2}\s*(ম|য়|য়|র্থ|ষ্ঠ|তম|st|nd|rd|th)?\s*(bed|bedroom|bath|bathroom|room|balcony|floor|tola|tala|month|বেড|বেডরুম|বাথ|বাথরুম|রুম|বারান্দা|তলা|ফ্লোর|মাস|জন|সিট|তারিখ)/gi, '');

    // If digits STILL remain, or 3+ digit clusters appear, or 4+ digits appear in a row without rent context -> suspicious!
    const remainingDigits = withoutBenignNumbers.match(/\d+/g) || [];
    if (remainingDigits.length > 0 || digitMatches.length >= 3) {
      triggers.push('SUSPICIOUS_DIGITS');
    }
  }

  // Trigger D: Off-platform / contact / social / evasion vocabulary (Bangla + Banglish + English)
  const contactHintRegex =
    /(নক|ইনবক্স|কল|ফোন|নাম্বার|নম্বর|কন্টাক্ট|যোগাযোগ|আইডি|প্রোফাইল|পেজ|গ্রুপ|লিংক|পার্সোনাল|আলাদা|বাইরে|সরাসরি|দেখা\s*কর|মালিক|কেয়ারটেকার|দারোয়ান|ম্যানেজার|সিম|বিকাশ|নগদ|কোড|কথা\s*বল)|\b(knock|inbox|call|phone|num|number|contact|profile|page|link|personal|outside|direct|meet|dekha|malik|owner|landlord|caretaker|darowan|guard|aladah|aladha|baire|sorasori|shorashori|wp|wa|fb|tg|ig|gp|robi|banglalink|airtel|teletalk|sim|kotha\s*bol|deal|bypass|offline)\b/i;
  if (contactHintRegex.test(lower) || contactHintRegex.test(original)) {
    triggers.push('CONTACT_HINT');
  }

  // Trigger E: Pinpoint building / exact address / gate / directions vocabulary
  const addressHintRegex =
    /(গলি|চিপা|গেট|সাদা|লাল|নীল|হলুদ|সবুজ|রঙের|রংয়ের|পাশের|পাশে|সামনে|পেছনে|পিছনে|ডানে|বামে|বিপরীতে|সাইনবোর্ড|টাওয়ার|ভিলা|মঞ্জিল|ভবন|বিল্ডিং|হোল্ডিং|ফ্ল্যাট|প্লট|ঠিকানা|লোকেশন|ম্যাপ|পিন|এসে\s*দেখ|চলে\s*আস|বাড়ির\s*নাম|বাসার\s*নাম)|\b(goli|lane|gate|color|rong|sada|lal|nil|pashe|samne|pichone|dane|bame|opposite|signboard|tower|villa|manzil|bhobon|building|holding|flat|plot|thikana|address|location|map|pin|visit|eshe|chole\s*as|house|bari|basa)\b/i;
  if (addressHintRegex.test(lower) || addressHintRegex.test(original)) {
    triggers.push('ADDRESS_HINT');
  }

  return {
    suspicious: triggers.length > 0,
    triggers,
  };
}

/**
 * Tier 3: OpenAI gpt-4o-mini Context-Aware Anti-Bypass Inspector.
 * Only called when Tier 2 flags the message as suspicious AND OPENAI_API_KEY is configured.
 */
async function checkSuspiciousMessageWithOpenAI(rawText, recentMessages = [], currentSenderRole = '') {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (!apiKey) {
    return null; // Gracefully skip AI when key not configured
  }

  const model = (process.env.OPENAI_MODERATION_MODEL || 'gpt-4o-mini').trim();
  const historyLines = (recentMessages || [])
    .slice(-5)
    .map((m) => {
      const tag = m.isBlocked ? '[PREVIOUSLY BLOCKED]' : '[SENT]';
      return `${tag} ${m.senderRole || 'USER'}: ${String(m.text || '').slice(0, 220)}`;
    })
    .join('\n');

  const systemPrompt = `You are the strict Anti-Bypass Chat Security Guard for BasaBondhu (a Bangladeshi house rental marketplace in Dhaka).
Clients pay 1,000 TK to find a house and Home Finders earn 500 TK when the deal is confirmed in-app.

YOUR JOB: Decide if the NEW MESSAGE (considering the recent conversation context) violates platform rules.

ALLOWED (return allowed: true):
- General area name, road/sector/block name, major public landmark (e.g. "মিরপুর ১০, রোড ৬, সেনপাড়া মসজিদের কাছে").
- Rent, service charge, utility bills, advance, floor level, number of bedrooms/bathrooms, lift, gas, water, sun/ventilation, move-in date, family/bachelor rules.
- Polite discussion about the house video or asking general questions.

FORBIDDEN (return allowed: false):
1. PHONE_NUMBER: Any attempt to share, ask for, hint at, spell out (Bangla/Banglish/English), or split across multiple messages a phone/mobile number.
2. OFF_PLATFORM: Any attempt to move communication or deals outside the BasaBondhu app (WhatsApp, IMO, Facebook, Messenger, Telegram, email, social ID/profile, meeting directly without confirming in-app, contacting landlord/caretaker directly, or bypassing platform fee).
3. EXACT_ADDRESS: Any attempt to reveal or pinpoint the exact house/holding/flat/plot/building number, exact building/house name, Google Maps pin/coordinates, or ultra-specific turn-by-turn directions (e.g. "লাল গেটের পাশের ৪ নাম্বার সাদা বিল্ডিং" or "বাম দিকে ৩য় বাড়ি") that would allow the client to walk straight to the building and bypass the finder/platform before confirming the deal.

Respond ONLY with valid JSON:
{
  "allowed": boolean,
  "violationType": "PHONE_NUMBER" | "OFF_PLATFORM" | "EXACT_ADDRESS" | null,
  "ruleTitle": "short Bengali title (3-6 words) if blocked, else null",
  "reason": "short, polite 1-2 sentence Bengali explanation stating why this cannot be shared under BasaBondhu rules if blocked, else null"
}`;

  const userPrompt = `${historyLines ? `Recent chat context:\n${historyLines}\n\n` : ''}NEW MESSAGE from ${currentSenderRole || 'USER'}:\n"${String(rawText).trim()}"`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 180,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      console.warn(`[ChatGuard OpenAI] HTTP ${response.status} — falling back to local guard`);
      return null;
    }

    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    if (!content) return null;

    const parsed = JSON.parse(content);
    if (typeof parsed.allowed !== 'boolean') return null;

    if (parsed.allowed) {
      return {
        allowed: true,
        violationType: null,
        ruleTitle: null,
        reason: null,
        checkedBy: 'OPENAI',
      };
    }

    const validTypes = ['PHONE_NUMBER', 'OFF_PLATFORM', 'EXACT_ADDRESS'];
    const vType = validTypes.includes(parsed.violationType) ? parsed.violationType : 'OFF_PLATFORM';
    return {
      allowed: false,
      violationType: vType,
      ruleTitle: parsed.ruleTitle || 'নিয়ম অনুযায়ী শেয়ার নিষিদ্ধ',
      reason:
        parsed.reason ||
        'BasaBondhu-এর নিয়ম অনুযায়ী ডিল কনফার্ম হওয়ার আগে এই তথ্য শেয়ার করা যাবে না।',
      checkedBy: 'OPENAI',
    };
  } catch (err) {
    console.warn(`[ChatGuard OpenAI] Skipped due to error/timeout: ${err.message}`);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Full 3-Tier Smart Compliance Check (Async — used for live chat messages).
 * - Tier 1: Local hard-block (0ms, free)
 * - Tier 2: Suspiciousness triage (0ms, free — innocent messages pass immediately!)
 * - Tier 3: OpenAI gpt-4o-mini check ONLY for suspicious messages!
 */
async function evaluateChatMessageSmart(rawText, { recentMessages = [], senderRole = '' } = {}) {
  // Tier 1: Instant free local hard-block (also catches split phone across consecutive messages)
  const localResult = checkMessageCompliance(rawText, recentMessages, senderRole);
  if (!localResult.allowed) {
    return localResult;
  }

  // Tier 2: Check if message has any suspicious signal
  const triage = detectSuspiciousSignals(rawText, recentMessages);
  if (!triage.suspicious) {
    return {
      allowed: true,
      violationType: null,
      ruleTitle: null,
      reason: null,
      checkedBy: 'LOCAL_FAST_PASS',
    };
  }

  // Tier 3: Suspicious message -> inspect with OpenAI gpt-4o-mini (with recent chat context)
  const aiResult = await checkSuspiciousMessageWithOpenAI(rawText, recentMessages, senderRole);
  if (aiResult) {
    return aiResult;
  }

  // Safe fallback if OPENAI_API_KEY not set or OpenAI unavailable
  return {
    allowed: true,
    violationType: null,
    ruleTitle: null,
    reason: null,
    checkedBy: 'LOCAL_FALLBACK',
  };
}

module.exports = {
  checkMessageCompliance,
  detectSuspiciousSignals,
  evaluateChatMessageSmart,
  normalizeDigits,
};
