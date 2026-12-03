const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const env = require('./env');

// Automatically enable Cloudinary whenever valid credentials are configured
// (unless explicitly disabled with ENABLE_CLOUDINARY=false).
const isCloudinaryConfigured = Boolean(
  process.env.ENABLE_CLOUDINARY !== 'false' &&
  env.CLOUDINARY_CLOUD_NAME &&
  env.CLOUDINARY_API_KEY &&
  env.CLOUDINARY_API_SECRET &&
  !String(env.CLOUDINARY_CLOUD_NAME).includes('your_')
);

let cloudinaryPingStatus = isCloudinaryConfigured ? 'checking' : 'disabled';

if (isCloudinaryConfigured) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
  });

  // Non-blocking startup health verification (never exposes secrets)
  cloudinary.api
    .ping()
    .then((res) => {
      cloudinaryPingStatus = res && res.status === 'ok' ? 'active' : 'unknown';
      console.log(`[Cloudinary] Status: ${cloudinaryPingStatus}`);
    })
    .catch((err) => {
      const msg = err?.error?.message || err?.message || 'ping_failed';
      cloudinaryPingStatus = `error:${msg}`;
      console.warn(`[Cloudinary] Key verification failed (${msg}) — safe local fallback enabled`);
    });
}

const getCloudinaryStatus = () => cloudinaryPingStatus;

const createCloudinaryStorage = (folder = 'basha_lagbe/properties') => {
  if (!isCloudinaryConfigured) return null;

  return new CloudinaryStorage({
    cloudinary,
    params: {
      folder,
      allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
      transformation: [{ width: 1280, crop: 'limit', quality: 'auto' }],
    },
  });
};

module.exports = {
  cloudinary,
  isCloudinaryConfigured,
  createCloudinaryStorage,
  getCloudinaryStatus,
};
