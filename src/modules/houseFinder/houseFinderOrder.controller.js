const houseFinderOrderService = require('./houseFinderOrder.service');
const { persistHouseMediaFile } = require('../../middlewares/upload.middleware');
const ApiResponse = require('../../utils/apiResponse');

class HouseFinderOrderController {
  async getActiveOrdersForFinder(req, res, next) {
    try {
      const phone = req.query.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.getActiveOrdersForFinder(phone);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'অ্যাক্টিভ অর্ডারসমূহ লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async claimOrderForFinder(req, res, next) {
    try {
      const { orderId } = req.params;
      const phone = req.body.finderPhone || req.body.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.claimOrderForFinder(orderId, phone);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'অর্ডারটি আপনার নামে ৪৮ ঘণ্টার জন্য লক করা হয়েছে! এখন বাসা খুঁজে ভিডিও জমা দিন।',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async releaseOrderByFinder(req, res, next) {
    try {
      const { orderId } = req.params;
      const phone = req.body.finderPhone || req.body.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.releaseOrderByFinder(orderId, phone);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'অর্ডারটি আনলক করা হয়েছে। এখন অন্য Home Finder এটি গ্রহণ করতে পারবেন।',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async submitHouseForOrder(req, res, next) {
    try {
      const { orderId } = req.params;
      const finderPhone = req.body.finderPhone || req.user?.phoneNumber || '';

      let videoUrl = req.body.videoUrl || '';
      const photoUrls = [];

      if (req.files) {
        if (req.files.video && req.files.video[0]) {
          videoUrl = await persistHouseMediaFile(req.files.video[0], req, 'video');
        }
        if (req.files.photos && Array.isArray(req.files.photos)) {
          for (const f of req.files.photos) {
            const url = await persistHouseMediaFile(f, req, 'image');
            if (url) photoUrls.push(url);
          }
        }
      }

      const submission = await houseFinderOrderService.submitHouseForOrder({
        orderId,
        finderPhone,
        publicArea: req.body.publicArea,
        publicRoadInfo: req.body.publicRoadInfo,
        rentPrice: req.body.rentPrice,
        serviceCharge: req.body.serviceCharge,
        floorLevel: req.body.floorLevel,
        bedrooms: req.body.bedrooms,
        bathrooms: req.body.bathrooms,
        highlights: req.body.highlights,
        videoUrl,
        photoUrls,
        privateExactAddress: req.body.privateExactAddress,
        landlordName: req.body.landlordName,
        landlordPhone: req.body.landlordPhone,
      });

      return ApiResponse.success(res, {
        statusCode: 201,
        message: 'বাসার ভিডিও ও তথ্য সফলভাবে জমা হয়েছে! ক্লায়েন্ট এখন ভিডিও দেখে আপনার সাথে চ্যাট করতে পারবেন।',
        data: submission,
      });
    } catch (error) {
      if (error.statusCode === 422) {
        return res.status(422).json({
          success: false,
          blocked: true,
          violationType: error.violationType || 'RULE_VIOLATION',
          ruleTitle: error.ruleTitle || 'নিয়ম ভঙ্গ',
          message: error.message,
        });
      }
      next(error);
    }
  }

  async getFinderSubmissionsAndEarnings(req, res, next) {
    try {
      const phone = req.query.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.getFinderSubmissionsAndEarnings(phone);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'সাবমিশন ও আয়ের তথ্য লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async getClientOffersForOrder(req, res, next) {
    try {
      const { orderId } = req.params;
      const phone = req.query.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.getClientOffersForOrder(orderId, phone);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'অর্ডারের বাসার তালিকা লোড হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async rejectFinderByClient(req, res, next) {
    try {
      const { orderId } = req.params;
      const phone = req.body.phone || req.query.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.rejectFinderByClient(orderId, phone);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'অর্ডারটি নতুন Home Finder-এর জন্য উন্মুক্ত করা হয়েছে। শীঘ্রই নতুন এজেন্ট আপনার জন্য বাসা খুঁজবেন।',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async confirmDealByClient(req, res, next) {
    try {
      const { submissionId } = req.params;
      const phone = req.body.phone || req.query.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.confirmDealByClient(submissionId, phone);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'অভিনন্দন! ডিল কনফার্ম হয়েছে এবং বাড়ির মালিকের তথ্য ও পূর্ণ ঠিকানা আনলক করা হয়েছে।',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async getOrderGuardedChatMessages(req, res, next) {
    try {
      const { orderId } = req.params;
      const role = req.query.role || 'CLIENT';
      const phone = req.query.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.getOrderGuardedChatMessages(orderId, { role, phone });
      return ApiResponse.success(res, {
        statusCode: 200,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async sendOrderGuardedChatMessage(req, res, next) {
    try {
      const { orderId } = req.params;
      const { role, text } = req.body;
      const phone = req.body.phone || req.user?.phoneNumber || '';

      const result = await houseFinderOrderService.sendOrderGuardedChatMessage(orderId, {
        role,
        phone,
        text,
      });

      if (result.blocked) {
        return res.status(422).json({
          success: false,
          blocked: true,
          violationType: result.violationType,
          ruleTitle: result.ruleTitle,
          message: result.reason,
        });
      }

      return ApiResponse.success(res, {
        statusCode: 201,
        message: 'মেসেজ পাঠানো হয়েছে',
        data: result.message,
      });
    } catch (error) {
      next(error);
    }
  }

  async getGuardedChatMessages(req, res, next) {
    try {
      const { submissionId } = req.params;
      const role = req.query.role || 'CLIENT';
      const phone = req.query.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.getGuardedChatMessages(submissionId, { role, phone });
      return ApiResponse.success(res, {
        statusCode: 200,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async sendGuardedChatMessage(req, res, next) {
    try {
      const { submissionId } = req.params;
      const { role, text } = req.body;
      const phone = req.body.phone || req.user?.phoneNumber || '';

      const result = await houseFinderOrderService.sendGuardedChatMessage(submissionId, {
        role,
        phone,
        text,
      });

      if (result.blocked) {
        return res.status(422).json({
          success: false,
          blocked: true,
          violationType: result.violationType,
          ruleTitle: result.ruleTitle,
          message: result.reason,
        });
      }

      return ApiResponse.success(res, {
        statusCode: 201,
        message: 'মেসেজ পাঠানো হয়েছে',
        data: result.message,
      });
    } catch (error) {
      next(error);
    }
  }

  // Admin Controllers
  async adminGetAllSubmissions(req, res, next) {
    try {
      const result = await houseFinderOrderService.adminGetAllSubmissions({
        status: req.query.status,
        payoutStatus: req.query.payoutStatus,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async adminUpdateSubmission(req, res, next) {
    try {
      const updated = await houseFinderOrderService.adminUpdateSubmission(req.params.id, req.body);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'সাবমিশন ও পেমেন্ট স্ট্যাটাস আপডেট হয়েছে',
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  }

  async adminGetSubmissionChat(req, res, next) {
    try {
      const result = await houseFinderOrderService.adminGetSubmissionChat(req.params.id);
      return ApiResponse.success(res, {
        statusCode: 200,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async adminSendChatMessage(req, res, next) {
    try {
      const msg = await houseFinderOrderService.adminSendChatMessage(req.params.id, req.body.text);
      return ApiResponse.success(res, {
        statusCode: 201,
        message: 'এডমিন বার্তা পাঠানো হয়েছে',
        data: msg,
      });
    } catch (error) {
      next(error);
    }
  }

  async adminGetOrderChat(req, res, next) {
    try {
      const result = await houseFinderOrderService.adminGetOrderChat(req.params.orderId);
      return ApiResponse.success(res, {
        statusCode: 200,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async adminSendOrderChatMessage(req, res, next) {
    try {
      const msg = await houseFinderOrderService.adminSendOrderChatMessage(
        req.params.orderId,
        req.body.text
      );
      return ApiResponse.success(res, {
        statusCode: 201,
        message: 'এডমিন বার্তা পাঠানো হয়েছে',
        data: msg,
      });
    } catch (error) {
      next(error);
    }
  }

  async adminUnlockOrder(req, res, next) {
    try {
      const result = await houseFinderOrderService.adminUnlockOrder(req.params.orderId);
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'অর্ডার লক আনলক করা হয়েছে',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async adminGetViolations(req, res, next) {
    try {
      const violations = await houseFinderOrderService.adminGetRecentViolations();
      return ApiResponse.success(res, {
        statusCode: 200,
        data: { violations },
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new HouseFinderOrderController();
