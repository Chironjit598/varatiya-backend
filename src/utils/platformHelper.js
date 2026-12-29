const User = require('../modules/auth/user.model');

/**
 * Determine whether an incoming request came from the website or mobile app.
 * Website sends header `X-Client-Platform: web` (or query/body `platform=web`).
 * Mobile app requests default to `app`.
 */
function resolveClientPlatform(req) {
  const raw =
    (req && req.headers && (req.headers['x-client-platform'] || req.headers['x-platform'])) ||
    (req && req.query && req.query.platform) ||
    (req && req.body && req.body.platform) ||
    '';

  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'web' || normalized === 'website' || normalized === 'browser') {
    return 'web';
  }
  return 'app';
}

/**
 * Record platform activity on a User document without blocking the response.
 */
async function touchUserPlatform(userId, platform = 'app') {
  if (!userId) return;
  const safePlatform = platform === 'web' ? 'web' : 'app';
  const now = new Date();
  const setFields = {
    lastPlatform: safePlatform,
    lastActiveAt: now,
  };
  if (safePlatform === 'web') {
    setFields.lastWebActiveAt = now;
  } else {
    setFields.lastAppActiveAt = now;
  }

  try {
    await User.updateOne(
      { _id: userId },
      {
        $addToSet: { platformsUsed: safePlatform },
        $set: setFields,
      }
    );
  } catch (err) {
    console.warn('[PlatformTrack Warning]:', err.message);
  }
}

/**
 * Compute consistent platform summary fields for Admin Dashboard / APIs.
 * Legacy records without `platformsUsed` default to `['app']`.
 */
function formatPlatformMeta(doc = {}, fallbackDoc = null) {
  const rawSet = new Set();
  const addFrom = (src) => {
    if (!src) return;
    if (Array.isArray(src.platformsUsed)) {
      src.platformsUsed.forEach((p) => {
        if (p === 'app' || p === 'web') rawSet.add(p);
      });
    }
    if (src.lastPlatform === 'app' || src.lastPlatform === 'web') {
      rawSet.add(src.lastPlatform);
    }
    if (src.lastWebActiveAt) rawSet.add('web');
    if (src.lastAppActiveAt) rawSet.add('app');
  };

  addFrom(doc);
  addFrom(fallbackDoc);

  if (rawSet.size === 0) {
    rawSet.add('app');
  }

  const platformsUsed = Array.from(rawSet);
  const hasApp = rawSet.has('app');
  const hasWeb = rawSet.has('web');

  let platformMode = 'app';
  let platformLabel = 'App';
  if (hasApp && hasWeb) {
    platformMode = 'both';
    platformLabel = 'App + Website';
  } else if (hasWeb) {
    platformMode = 'web';
    platformLabel = 'Website';
  }

  const lastPlatform =
    (doc && (doc.lastPlatform === 'web' || doc.lastPlatform === 'app') ? doc.lastPlatform : null) ||
    (fallbackDoc && (fallbackDoc.lastPlatform === 'web' || fallbackDoc.lastPlatform === 'app')
      ? fallbackDoc.lastPlatform
      : null) ||
    (hasWeb && !hasApp ? 'web' : 'app');

  return {
    platformsUsed,
    platformMode,
    platformLabel,
    lastPlatform,
    lastPlatformLabel: lastPlatform === 'web' ? 'Website' : 'App',
    lastAppActiveAt: doc?.lastAppActiveAt || null,
    lastWebActiveAt: doc?.lastWebActiveAt || null,
  };
}

module.exports = {
  resolveClientPlatform,
  touchUserPlatform,
  formatPlatformMeta,
};
