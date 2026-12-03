const multer = require('multer');
const path = require('path');
const fs = require('fs');
const ApiResponse = require('../utils/apiResponse');

const { cloudinary, isCloudinaryConfigured } = require('../config/cloudinary');

// Ensure uploads directory exists for fallback local disk storage
const uploadDir = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Multer Disk Storage (used as staging before Cloudinary upload + resilient fallback if Cloudinary fails)
const diskStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `property-${uniqueSuffix}${ext}`);
  },
});

const storage = diskStorage;

const persistFileToCloudinaryIfReady = async (file, folder = 'basha_lagbe/uploads', resourceType = 'auto') => {
  if (!file || !isCloudinaryConfigured || !file.path || file.path.startsWith('http')) {
    return;
  }
  if (!fs.existsSync(file.path)) return;
  try {
    const uploadOpts = {
      folder,
      resource_type: resourceType,
    };
    if (resourceType === 'image') {
      uploadOpts.transformation = [
        { width: 1280, crop: 'limit', quality: 'auto:good', fetch_format: 'auto' },
      ];
    }
    const result = await cloudinary.uploader.upload(file.path, uploadOpts);
    if (result && result.secure_url) {
      const localPath = file.path;
      file.path = result.secure_url;
      fs.unlink(localPath, () => {});
    }
  } catch (err) {
    const reason = err?.error?.message || err?.message || 'upload_error';
    console.warn(`[Cloudinary] Upload failed (${reason}), keeping local fallback file`);
  }
};

const persistRequestFilesToCloudinary = async (req, folder = 'basha_lagbe/uploads', resourceType = 'auto') => {
  if (!isCloudinaryConfigured) return;
  const files = [];
  if (req.file) files.push(req.file);
  if (Array.isArray(req.files)) {
    files.push(...req.files);
  } else if (req.files && typeof req.files === 'object') {
    for (const key of Object.keys(req.files)) {
      if (Array.isArray(req.files[key])) {
        files.push(...req.files[key]);
      }
    }
  }
  await Promise.all(files.map((f) => persistFileToCloudinaryIfReady(f, folder, resourceType)));
};

// File type filter - allow only image files (checking both mimetype and file extension)
const fileFilter = (req, file, cb) => {
  const allowedExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];
  const ext = path.extname(file.originalname || '').toLowerCase();
  
  if (
    file.mimetype.startsWith('image/') ||
    file.mimetype === 'application/octet-stream' ||
    allowedExtensions.includes(ext)
  ) {
    cb(null, true);
  } else {
    cb(new Error('শুধুমাত্র ছবি (JPEG, JPG, PNG, WEBP) আপলোড করা যাবে'), false);
  }
};

const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // Max 10MB per image
  },
  fileFilter,
});

const extractFileUrl = (file, req) => {
  // If stored in Cloudinary, multer-storage-cloudinary provides file.path as the full secure URL
  if (file.path && (file.path.startsWith('http://') || file.path.startsWith('https://'))) {
    return file.path;
  }
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.get('host');
  return `${protocol}://${host}/uploads/${file.filename}`;
};

/**
 * Middleware for handling Property Post Creation / Update with multipart/form-data images
 * Allows uploading images and form fields simultaneously in a single HTTP request!
 */
const handlePropertyImageUpload = (req, res, next) => {
  const uploadHandler = upload.any();

  uploadHandler(req, res, async function (err) {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'প্রতিটি ছবির সাইজ সর্বোচ্চ ১০ মেগাবাইট (10MB) হতে পারবে',
        });
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'একবারে সর্বোচ্চ ১০টি ছবি আপলোড করা যাবে',
        });
      }
      return ApiResponse.error(res, {
        statusCode: 400,
        message: `ছবি আপলোড ত্রুটি: ${err.message}`,
      });
    } else if (err) {
      return ApiResponse.error(res, {
        statusCode: 400,
        message: err.message,
      });
    }

    // Persist newly uploaded images to Cloudinary when active
    if (req.files && req.files.length > 0) {
      await persistRequestFilesToCloudinary(req, 'basha_lagbe/properties', 'image');
      const uploadedUrls = req.files.map((file) => extractFileUrl(file, req));

      // Merge with any existing imageUrls if provided
      if (req.body.imageUrls) {
        let existing = [];
        try {
          existing =
            typeof req.body.imageUrls === 'string'
              ? JSON.parse(req.body.imageUrls)
              : req.body.imageUrls;
          if (!Array.isArray(existing)) existing = [existing];
        } catch {
          existing = [req.body.imageUrls];
        }
        req.body.imageUrls = [...existing, ...uploadedUrls];
      } else {
        req.body.imageUrls = uploadedUrls;
      }
    } else if (typeof req.body.imageUrls === 'string') {
      try {
        req.body.imageUrls = JSON.parse(req.body.imageUrls);
      } catch {
        req.body.imageUrls = [req.body.imageUrls];
      }
    }

    // Normalize types from multipart/form-data text strings
    const numericFields = [
      'bedrooms',
      'bathrooms',
      'balconies',
      'rentPrice',
      'maxOccupants',
      'singleBedRooms',
      'twoBedRooms',
      'threeBedRooms',
      'fourBedRooms',
      'fiveBedRooms',
      'totalSeats',
      'vacantSeats',
    ];
    for (const nf of numericFields) {
      if (req.body[nf] !== undefined && req.body[nf] !== '') {
        req.body[nf] = Number(req.body[nf]);
      }
    }

    const booleanFields = [
      'isNegotiable',
      'isMess',
      'isUtilitySeparate',
      'showUtilityAmountToSeekers',
      'isActive',
    ];
    for (const bf of booleanFields) {
      if (req.body[bf] !== undefined && req.body[bf] !== '') {
        req.body[bf] = req.body[bf] === 'true' || req.body[bf] === true;
      }
    }

    if (req.body.latitude !== undefined && req.body.latitude !== '') {
      req.body.latitude = Number(req.body.latitude);
    }
    if (req.body.longitude !== undefined && req.body.longitude !== '') {
      req.body.longitude = Number(req.body.longitude);
    }

    // Normalize JSON array fields (rooms, utilityBills)
    const jsonArrayFields = ['rooms', 'utilityBills'];
    for (const jf of jsonArrayFields) {
      if (typeof req.body[jf] === 'string') {
        try {
          req.body[jf] = JSON.parse(req.body[jf]);
        } catch {
          req.body[jf] = [];
        }
      }
    }

    // Normalize amenities array
    if (req.body.amenities) {
      if (typeof req.body.amenities === 'string') {
        try {
          req.body.amenities = JSON.parse(req.body.amenities);
        } catch {
          req.body.amenities = req.body.amenities
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        }
      }
    }

    // Normalize tenantTypes (support array or comma-separated or single string)
    if (req.body.tenantTypes || req.body.tenantType) {
      const raw = req.body.tenantTypes || req.body.tenantType;
      if (typeof raw === 'string') {
        try {
          req.body.tenantTypes = JSON.parse(raw);
        } catch {
          req.body.tenantTypes = raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        }
      } else if (Array.isArray(raw)) {
        req.body.tenantTypes = raw;
      }
      if (!Array.isArray(req.body.tenantTypes)) {
        req.body.tenantTypes = [req.body.tenantTypes];
      }
    }

    next();
  });
};

/**
 * Middleware handling single image upload
 */
const uploadSingleImage = (req, res, next) => {
  const uploadHandler = upload.single('image');
  uploadHandler(req, res, async function (err) {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'ছবির সাইজ সর্বোচ্চ ১০ মেগাবাইট (10MB) হতে পারবে',
        });
      }
      return ApiResponse.error(res, {
        statusCode: 400,
        message: `ছবি আপলোড ত্রুটি: ${err.message}`,
      });
    } else if (err) {
      return ApiResponse.error(res, {
        statusCode: 400,
        message: err.message,
      });
    }
    await persistRequestFilesToCloudinary(req, 'basha_lagbe/uploads', 'image');
    next();
  });
};

/**
 * Middleware handling multiple images upload (standalone)
 */
const uploadMultipleImages = (req, res, next) => {
  const uploadHandler = upload.array('images', 10);
  uploadHandler(req, res, async function (err) {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'প্রতিটি ছবির সাইজ সর্বোচ্চ ১০ মেগাবাইট (10MB) হতে পারবে',
        });
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'একবারে সর্বোচ্চ ১০টি ছবি আপলোড করা যাবে',
        });
      }
      return ApiResponse.error(res, {
        statusCode: 400,
        message: `ছবি আপলোড ত্রুটি: ${err.message}`,
      });
    } else if (err) {
      return ApiResponse.error(res, {
        statusCode: 400,
        message: err.message,
      });
    }
    await persistRequestFilesToCloudinary(req, 'basha_lagbe/uploads', 'image');
    next();
  });
};

/**
 * Middleware handling NID Front & Back photo upload
 */
const uploadNidImages = (req, res, next) => {
  const uploadHandler = upload.fields([
    { name: 'nidFront', maxCount: 1 },
    { name: 'nidBack', maxCount: 1 },
  ]);
  uploadHandler(req, res, async function (err) {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'প্রতিটি ছবির সাইজ সর্বোচ্চ ১০ মেগাবাইট (10MB) হতে পারবে',
        });
      }
      return ApiResponse.error(res, {
        statusCode: 400,
        message: `ছবি আপলোড ত্রুটি: ${err.message}`,
      });
    } else if (err) {
      return ApiResponse.error(res, {
        statusCode: 400,
        message: err.message,
      });
    }
    await persistRequestFilesToCloudinary(req, 'basha_lagbe/nid', 'image');
    next();
  });
};

/**
 * Middleware handling House Finder submission video (up to 60MB) + optional photos
 */
const houseMediaDiskStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase() || (file.fieldname === 'video' ? '.mp4' : '.jpg');
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `finder-${file.fieldname}-${uniqueSuffix}${ext}`);
  },
});

const houseMediaFileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (file.fieldname === 'video') {
    const videoExts = ['.mp4', '.mov', '.mkv', '.webm', '.m4v', '.3gp'];
    if (
      file.mimetype.startsWith('video/') ||
      file.mimetype === 'application/octet-stream' ||
      videoExts.includes(ext)
    ) {
      return cb(null, true);
    }
    return cb(new Error('শুধুমাত্র ভিডিও ফাইল (MP4, MOV, WEBM) আপলোড করা যাবে'), false);
  }

  const imageExts = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];
  if (
    file.mimetype.startsWith('image/') ||
    file.mimetype === 'application/octet-stream' ||
    imageExts.includes(ext)
  ) {
    return cb(null, true);
  }
  return cb(new Error('শুধুমাত্র ছবি বা ভিডিও আপলোড করা যাবে'), false);
};

const houseMediaUpload = multer({
  storage: houseMediaDiskStorage,
  limits: {
    fileSize: 60 * 1024 * 1024, // Max 60MB for house tour video
  },
  fileFilter: houseMediaFileFilter,
});

const uploadHouseSubmissionMedia = (req, res, next) => {
  const uploadHandler = houseMediaUpload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'photos', maxCount: 5 },
  ]);
  uploadHandler(req, res, function (err) {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'ভিডিও সাইজ সর্বোচ্চ ৬০ মেগাবাইট (60MB) হতে পারবে',
        });
      }
      return ApiResponse.error(res, {
        statusCode: 400,
        message: `ফাইল আপলোড ত্রুটি: ${err.message}`,
      });
    } else if (err) {
      return ApiResponse.error(res, {
        statusCode: 400,
        message: err.message,
      });
    }
    next();
  });
};

/**
 * Persists an uploaded house finder video/photo to Cloudinary when ENABLE_CLOUDINARY=true
 * (with automatic safe fallback to local disk URL if Cloudinary is not enabled or errors).
 */
const persistHouseMediaFile = async (file, req, resourceType = 'auto') => {
  if (!file) return '';
  await persistFileToCloudinaryIfReady(file, 'basha_lagbe/house_finder', resourceType);
  return extractFileUrl(file, req);
};

module.exports = {
  handlePropertyImageUpload,
  uploadSingleImage,
  uploadMultipleImages,
  uploadNidImages,
  uploadHouseSubmissionMedia,
  persistHouseMediaFile,
  extractFileUrl,
};
