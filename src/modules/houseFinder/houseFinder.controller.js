const path = require('path');
const houseFinderService = require('./houseFinder.service');
const { extractFileUrl } = require('../../middlewares/upload.middleware');
const ApiResponse = require('../../utils/apiResponse');

class HouseFinderController {
  /**
   * Render public registration landing page
   */
  renderLandingPage(req, res) {
    const filePath = path.join(__dirname, 'houseFinder_registration.html');
    return res.sendFile(filePath);
  }

  /**
   * Submit new application (Public API)
   */
  async apply(req, res, next) {
    try {
      const {
        fullName,
        phoneNumber,
        currentArea,
        preferredWorkingAreas,
        profession,
        workingDays,
        dailyHours,
        hasSmartphoneAndInternet,
        nidNumber,
        paymentMethod,
        paymentNumber,
        termsAccepted,
      } = req.body;

      // Extract uploaded files
      let nidFrontPhoto = '';
      let nidBackPhoto = '';

      if (req.files) {
        if (req.files.nidFront && req.files.nidFront[0]) {
          nidFrontPhoto = extractFileUrl(req.files.nidFront[0], req);
        }
        if (req.files.nidBack && req.files.nidBack[0]) {
          nidBackPhoto = extractFileUrl(req.files.nidBack[0], req);
        }
      }

      // Fallback if URLs provided directly in body
      if (!nidFrontPhoto && req.body.nidFrontPhoto) {
        nidFrontPhoto = req.body.nidFrontPhoto;
      }
      if (!nidBackPhoto && req.body.nidBackPhoto) {
        nidBackPhoto = req.body.nidBackPhoto;
      }

      if (!nidFrontPhoto || !nidBackPhoto) {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'NID কার্ডের উভয় পাশের (সামনের ও পেছনের) ছবি প্রদান করা আবশ্যক',
        });
      }

      const application = await houseFinderService.createApplication({
        fullName,
        phoneNumber,
        currentArea,
        preferredWorkingAreas: preferredWorkingAreas || '',
        profession,
        workingDays,
        dailyHours,
        hasSmartphoneAndInternet: hasSmartphoneAndInternet === 'true' || hasSmartphoneAndInternet === true,
        nidNumber,
        nidFrontPhoto,
        nidBackPhoto,
        paymentMethod: paymentMethod || 'bKash',
        paymentNumber: paymentNumber || phoneNumber,
        termsAccepted: termsAccepted === 'true' || termsAccepted === true,
      });

      return ApiResponse.success(res, {
        statusCode: 201,
        message: 'ধন্যবাদ! আপনার আবেদনটি সফলভাবে জমা হয়েছে। ভেরিফিকেশন শেষে আমাদের প্রতিনিধি শীঘ্রই আপনাকে কল করবেন।',
        data: application,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Approved Finder: Re-submit NID front & back photos cleanly (stored permanently on Cloudinary)
   */
  async resubmitNid(req, res, next) {
    try {
      let nidFrontPhoto = '';
      let nidBackPhoto = '';

      if (req.files) {
        if (req.files.nidFront && req.files.nidFront[0]) {
          nidFrontPhoto = extractFileUrl(req.files.nidFront[0], req);
        }
        if (req.files.nidBack && req.files.nidBack[0]) {
          nidBackPhoto = extractFileUrl(req.files.nidBack[0], req);
        }
      }

      if (!nidFrontPhoto && req.body.nidFrontPhoto) {
        nidFrontPhoto = req.body.nidFrontPhoto;
      }
      if (!nidBackPhoto && req.body.nidBackPhoto) {
        nidBackPhoto = req.body.nidBackPhoto;
      }

      if (!nidFrontPhoto || !nidBackPhoto) {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'NID কার্ডের সামনের এবং পেছনের—উভয় পাশের ছবি আপলোড করা আবশ্যক',
        });
      }

      const phone = req.user?.phoneNumber || req.body.phoneNumber || req.body.phone || '';
      const applicationId = req.body.applicationId || req.body.id || '';

      const updated = await houseFinderService.resubmitNid({
        phone,
        applicationId,
        nidFrontPhoto,
        nidBackPhoto,
      });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'ধন্যবাদ! আপনার NID কার্ড সফলভাবে সংরক্ষিত হয়েছে। এখন থেকে আপনি কাজ করতে পারবেন।',
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Public: Get live application status by phone or application ID (for mobile app status view)
   */
  async checkStatus(req, res, next) {
    try {
      const { phone, id } = req.query;
      if ((!phone || !String(phone).trim()) && (!id || !String(id).trim())) {
        return ApiResponse.error(res, {
          statusCode: 400,
          message: 'মোবাইল নম্বর অথবা আবেদন আইডি প্রদান করুন',
        });
      }

      const application = await houseFinderService.getPublicStatus({ phone, id });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: application ? 'আবেদনের বর্তমান অবস্থা পাওয়া গেছে' : 'কোনো আবেদন পাওয়া যায়নি',
        data: {
          hasApplied: Boolean(application),
          application,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Admin: List applications
   */
  async getAll(req, res, next) {
    try {
      const { status, area, profession, search, page, limit } = req.query;
      const result = await houseFinderService.getAllApplications({
        status,
        area,
        profession,
        search,
        page,
        limit,
      });

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'আবেদনসমূহ সফলভাবে লোড হয়েছে',
        data: {
          applications: result.applications,
          pagination: result.pagination,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Admin: KPI Stats
   */
  async getStats(req, res, next) {
    try {
      const stats = await houseFinderService.getStats();
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'পরিসংখ্যান লোড হয়েছে',
        data: stats,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Admin: Single application
   */
  async getById(req, res, next) {
    try {
      const app = await houseFinderService.getApplicationById(req.params.id);
      return ApiResponse.success(res, {
        statusCode: 200,
        data: app,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Admin: Update status / notes
   */
  async updateStatus(req, res, next) {
    try {
      const { status, adminNotes } = req.body;
      const updated = await houseFinderService.updateStatus(
        req.params.id,
        { status, adminNotes },
        req.user
      );

      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'আবেদনের স্ট্যাটাস সফলভাবে আপডেট করা হয়েছে',
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Admin: Delete application
   */
  async deleteApplication(req, res, next) {
    try {
      await houseFinderService.deleteApplication(req.params.id);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'আবেদনটি সফলভাবে মুছে ফেলা হয়েছে',
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new HouseFinderController();
