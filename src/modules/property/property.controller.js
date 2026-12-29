const propertyService = require('./property.service');
const notificationService = require('../notification/notification.service');
const chatService = require('../chat/chat.service');
const User = require('../auth/user.model');
const ApiResponse = require('../../utils/apiResponse');
const { resolveClientPlatform, touchUserPlatform } = require('../../utils/platformHelper');

class PropertyController {
  /**
   * Create Property Post (Protected)
   * POST /api/properties
   */
  async createProperty(req, res, next) {
    try {
      const property = await propertyService.createProperty(
        req.user._id,
        req.user,
        req.body
      );

      return ApiResponse.success(res, {
        statusCode: 201,
        message: 'বিজ্ঞাপনটি সফলভাবে পোস্ট হয়েছে',
        data: { property },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Get All Properties / Home Feed (Public)
   * GET /api/properties
   */
  async getAllProperties(req, res, next) {
    try {
      const result = await propertyService.getAllProperties(req.query);
      const platform = resolveClientPlatform(req);

      if (req.user && req.user._id) {
        touchUserPlatform(req.user._id, platform).catch(() => {});
      }

      const pageNum = parseInt(req.query?.page, 10) || 1;
      const q = req.query || {};
      const hasSearchOrFilter = Boolean(
        (q.search && String(q.search).trim()) ||
        (q.area && String(q.area).trim()) ||
        (q.subArea && String(q.subArea).trim()) ||
        (q.tenantType && String(q.tenantType).trim()) ||
        (q.maxPrice && Number(q.maxPrice) > 0) ||
        (q.minPrice && Number(q.minPrice) > 0) ||
        (q.minBedrooms && Number(q.minBedrooms) > 0) ||
        q.isMess === 'true' ||
        q.isMess === true
      );

      if (pageNum === 1 && hasSearchOrFilter) {
        const totalMatched = result?.pagination?.total ?? (Array.isArray(result?.properties) ? result.properties.length : 0);
        const deviceId = req.headers['x-device-id'] || q.deviceId || '';
        chatService.recordSearchDemand({
          source: 'app_search',
          deviceId,
          user: req.user || null,
          queryText: q.search ? String(q.search).trim() : '',
          area: q.area ? String(q.area).trim() : '',
          subArea: q.subArea ? String(q.subArea).trim() : '',
          tenantType: q.tenantType ? String(q.tenantType).trim() : '',
          isMess: q.isMess === 'true' ? true : (q.isMess === 'false' ? false : null),
          minPrice: q.minPrice ? Number(q.minPrice) : null,
          budgetMax: q.maxPrice ? Number(q.maxPrice) : null,
          bedrooms: q.minBedrooms ? Number(q.minBedrooms) : null,
          matchedCount: totalMatched,
        });
      }

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'বাসার তালিকা সফলভাবে লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Get Single Property Details (Public)
   * GET /api/properties/:id
   */
  async getPropertyById(req, res, next) {
    try {
      const property = await propertyService.getPropertyById(req.params.id);
      const platform = resolveClientPlatform(req);

      // Async record view tracking to build intelligent user interest profile
      const userId = req.user ? req.user._id : null;
      const deviceId = req.headers['x-device-id'] || req.query.deviceId || null;
      if (userId || deviceId) {
        notificationService
          .recordPropertyView({
            userId,
            deviceId,
            propertyId: property._id || req.params.id,
            platform,
          })
          .catch((err) => console.error('[TrackView Error]:', err.message));
      }
      if (userId) {
        touchUserPlatform(userId, platform).catch(() => {});
      }

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'বাসার বিস্তারিত পাওয়া গেছে',
        data: { property },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Get My Posted Properties (Protected)
   * GET /api/properties/my/posts
   */
  async getMyProperties(req, res, next) {
    try {
      const result = await propertyService.getMyProperties(req.user._id, req.query);

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'আপনার পোস্টসমূহ লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Toggle Property Active / Rented Status (Protected)
   * PATCH /api/properties/:id/toggle-status
   */
  async togglePropertyStatus(req, res, next) {
    try {
      const result = await propertyService.togglePropertyStatus(req.params.id, req.user._id);

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'বিজ্ঞাপনের স্ট্যাটাস সফলভাবে আপডেট করা হয়েছে',
        data: { property: result },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Edit / Update Property Post (Protected)
   * PUT /api/properties/:id
   */
  async updateProperty(req, res, next) {
    try {
      const property = await propertyService.updateProperty(
        req.params.id,
        req.user._id,
        req.body
      );

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'বিজ্ঞাপন সফলভাবে আপডেট করা হয়েছে',
        data: { property },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Delete Property Post (Protected)
   * DELETE /api/properties/:id
   */
  async deleteProperty(req, res, next) {
    try {
      await propertyService.deleteProperty(req.params.id, req.user._id);

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'বিজ্ঞাপনটি সফলভাবে মুছে ফেলা হয়েছে',
        data: {},
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Report Property (e.g. Already Rented Out) (Optional Auth / Device based)
   * POST /api/properties/:id/report
   */
  async reportProperty(req, res, next) {
    try {
      const userId = req.user ? req.user._id : null;
      const deviceId = req.headers['x-device-id'] || req.body.deviceId || null;
      const payload = { ...req.body, deviceId };

      const result = await propertyService.reportProperty(
        req.params.id,
        userId,
        payload
      );

      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * View / Unlock Contact Phone (3 free per device per month)
   * POST /api/properties/:id/view-contact
   */
  async viewContact(req, res, next) {
    try {
      const user = req.user || null;
      const deviceId = req.headers['x-device-id'] || req.body.deviceId || null;
      const platform = resolveClientPlatform(req);
      if (user && user._id) {
        touchUserPlatform(user._id, platform).catch(() => {});
      }

      const result = await propertyService.viewContact(req.params.id, user, deviceId);

      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Unlock Contact Phone by Watching a Rewarded Ad (Strict 3 per day per device)
   * POST /api/properties/:id/unlock-rewarded-ad
   */
  async unlockContactWithRewardedAd(req, res, next) {
    try {
      const user = req.user || null;
      const deviceId = req.headers['x-device-id'] || req.body.deviceId || null;

      const result = await propertyService.unlockContactWithRewardedAd(req.params.id, user, deviceId);

      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Get Rewarded Ad status for today on this device
   * GET /api/properties/:id/rewarded-ad-status
   */
  async getRewardedAdStatus(req, res, next) {
    try {
      const user = req.user || null;
      const deviceId = req.headers['x-device-id'] || req.query.deviceId || null;

      const result = await propertyService.getRewardedAdStatus(req.params.id, user, deviceId);

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'Rewarded Ad Status',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Reactivate Community-Paused Property (Protected, Owner Only)
   * PATCH /api/properties/:id/reactivate
   */
  async reactivateProperty(req, res, next) {
    try {
      const property = await propertyService.reactivateCommunityPausedProperty(
        req.params.id,
        req.user._id
      );

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'বিজ্ঞাপনটি সফলভাবে পুনরায় চালু (Active) করা হয়েছে',
        data: { property },
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new PropertyController();
