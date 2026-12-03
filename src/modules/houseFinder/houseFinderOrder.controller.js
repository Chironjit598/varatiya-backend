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
        message: 'অর্ডারটি আপনার নামে লক করা হয়েছে! এখন “লকড” ট্যাব থেকে কাজ শুরু করুন।',
        data: result,
      });
    } catch (error) {
      if (error.code === 'NID_RESUBMISSION_REQUIRED') {
        return res.status(error.statusCode || 403).json({
          success: false,
          code: 'NID_RESUBMISSION_REQUIRED',
          message: error.message,
        });
      }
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

  async extendOrderLockByFinder(req, res, next) {
    try {
      const { orderId } = req.params;
      const finderPhone = req.body.finderPhone || req.body.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.extendOrderLockByFinder(orderId, {
        finderPhone,
        reasonForAdmin: req.body.reasonForAdmin,
        clientMessage: req.body.clientMessage,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: `আপনার জন্য আরও ২৪ ঘণ্টা সময় বাড়ানো হয়েছে এবং ক্লায়েন্টকে আপডেট জানানো হয়েছে!`,
        data: result,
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

  async requestHouseReviewByClient(req, res, next) {
    try {
      const { submissionId } = req.params;
      const phone = req.body.phone || req.user?.phoneNumber || '';
      const reason = req.body.reason || '';
      const result = await houseFinderOrderService.requestHouseReviewByClient(submissionId, {
        phone,
        reason,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'আপনার অনুরোধ সাপোর্ট টিমের কাছে পাঠানো হয়েছে। ২৪ ঘণ্টার মধ্যে আমাদের টিম আপনার সাথে যোগাযোগ করবে।',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async rejectHouseByClient(req, res, next) {
    try {
      const { submissionId } = req.params;
      const phone = req.body.phone || req.query.phone || req.user?.phoneNumber || '';
      const result = await houseFinderOrderService.rejectHouseByClient(submissionId, {
        phone,
        reason: req.body.reason,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: 'বাসাটি তালিকা থেকে বাদ দেওয়া হয়েছে। আমাদের টিম এখন আপনার চাহিদামতো নতুন বাসা খুঁজে দেবে।',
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
        message: 'অভিনন্দন! বাসার পূর্ণ ঠিকানা ও বাড়ির মালিকের নম্বর আনলক করা হয়েছে। আমাদের এডমিন টিম শীঘ্রই কল দিয়ে তথ্য ভেরিফাই করে অর্ডারটি চূড়ান্ত সম্পন্ন করবে।',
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
        supportReviewStatus: req.query.supportReviewStatus,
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

  async adminVerifyApprovedDeal(req, res, next) {
    try {
      const result = await houseFinderOrderService.adminVerifyApprovedDeal(req.params.id, {
        verified: req.body.verified !== false,
        note: req.body.note,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: result.verified
          ? 'কল ভেরিফিকেশন সম্পন্ন! অর্ডার চূড়ান্ত সম্পন্ন ও ফাইন্ডারের ৫০০ ৳ অনুমোদিত হয়েছে।'
          : 'ভুয়া তথ্য হিসেবে বাতিল করা হয়েছে এবং অর্ডার পুনরায় চালু করা হয়েছে।',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async adminExtendFinderTime(req, res, next) {
    try {
      const result = await houseFinderOrderService.adminExtendFinderTime(req.params.orderId, {
        hours: req.body.hours,
        note: req.body.note,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: `ফাইন্ডারের সময় আরও +${result.hoursAdded} ঘণ্টা বাড়ানো হয়েছে`,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async adminExtendClientDeadline(req, res, next) {
    try {
      const result = await houseFinderOrderService.adminExtendClientDeadline(req.params.orderId, {
        days: req.body.days,
        note: req.body.note,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: `ক্লায়েন্টের সার্ভিস সময়সীমা আরও +${result.daysAdded} দিন বাড়ানো হয়েছে`,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async adminRefundCancelOrder(req, res, next) {
    try {
      const result = await houseFinderOrderService.adminRefundCancelOrder(req.params.orderId, {
        refundType: req.body.refundType,
        reason: req.body.reason,
      });
      return ApiResponse.success(res, {
        statusCode: 200,
        message: `অর্ডারটি রিফান্ড (${result.refundAmount} ৳) হিসেবে সম্পন্ন করা হয়েছে`,
        data: result,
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

  async adminResolveSupportReview(req, res, next) {
    try {
      const action = req.body.action || 'DISMISS';
      const result = await houseFinderOrderService.adminResolveSupportReview(
        req.params.id,
        action
      );
      return ApiResponse.success(res, {
        statusCode: 200,
        message:
          action === 'APPROVE_CHANGE'
            ? 'বাসাটি বাতিল করে ফাইন্ডারকে নতুন বাসা খুঁজতে নির্দেশ দেওয়া হয়েছে'
            : 'সাপোর্ট রিভিউ অনুরোধটি নিষ্পত্তি করা হয়েছে',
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
