const mongoose = require('mongoose');
const Property = require('./property.model');
const PropertyReport = require('./propertyReport.model');
const GuestDeviceTracking = require('./guestDeviceTracking.model');
const DailyRewardedUnlock = require('./dailyRewardedUnlock.model');
const paymentService = require('../payment/payment.service');
const ManagedMess = require('../mess/mess.model');
const alertService = require('../alert/alert.service');
const notificationService = require('../notification/notification.service');
const locationHelper = require('../../utils/locationHelper');
const {
  buildMessRooms,
  normalizeRoomsArray,
  calculateSeatMetrics,
  extractRoomCountsFromRooms,
  normalizeUtilityBills,
} = require('../../utils/messHelper');

class PropertyService {
  formatProperty(doc) {
    if (!doc) return null;
    const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
    obj.id = (obj.id || obj._id || '').toString();
    obj._id = obj._id || obj.id;
    obj.isCommunityPaused = Boolean(obj.isCommunityPaused);
    obj.alreadyRentedReportCount = Number(obj.alreadyRentedReportCount) || 0;
    if (doc.locationTier !== undefined) {
      obj.locationTier = Number(doc.locationTier);
      obj.isNearby = obj.locationTier <= 2;
    }

    // Format displayPrice
    if (obj.isNegotiable || Number(obj.rentPrice) <= 0) {
      obj.displayPrice = 'আলোচনা সাপেক্ষে';
    } else if (obj.isMess) {
      obj.displayPrice = `৳ ${Number(obj.rentPrice).toLocaleString('en-US')} থেকে শুরু`;
    } else {
      obj.displayPrice = `৳ ${Number(obj.rentPrice).toLocaleString('en-US')} / মাস`;
    }

    obj.isDefaultBanner = Boolean(obj.isDefaultBanner);
    obj.defaultBannerType = obj.defaultBannerType || null;

    return obj;
  }

  /**
   * Create a new Property or Mess listing
   */
  async createProperty(userId, userData, payload) {
    const {
      title,
      buildingName,
      houseNumber,
      floorLevel,
      bedrooms,
      bathrooms,
      balconies,
      area,
      subArea,
      goliNumber,
      detailedAddress,
      rentPrice,
      isNegotiable,
      tenantType,
      tenantTypes,
      rentType,
      maxOccupants,
      description,
      isMess,
      singleBedRooms,
      twoBedRooms,
      threeBedRooms,
      fourBedRooms,
      fiveBedRooms,
      rooms: rawRooms,
      isUtilitySeparate,
      utilityBills: rawUtilityBills,
      showUtilityAmountToSeekers,
      availableMonth,
      imageUrls,
      amenities,
      latitude,
      longitude,
      contactPhone,
      landlordName,
      landlordPhone,
    } = payload;

    const isMessFlag = Boolean(isMess);
    let rooms = [];
    let totalSeats = 0;
    let vacantSeats = 0;
    let roomCounts = {
      singleBedRooms: Math.max(0, Number(singleBedRooms) || 0),
      twoBedRooms: Math.max(0, Number(twoBedRooms) || 0),
      threeBedRooms: Math.max(0, Number(threeBedRooms) || 0),
      fourBedRooms: Math.max(0, Number(fourBedRooms) || 0),
      fiveBedRooms: Math.max(0, Number(fiveBedRooms) || 0),
    };

    if (isMessFlag) {
      const hasCountInput =
        roomCounts.singleBedRooms +
          roomCounts.twoBedRooms +
          roomCounts.threeBedRooms +
          roomCounts.fourBedRooms +
          roomCounts.fiveBedRooms >
        0;

      if (hasCountInput) {
        const built = buildMessRooms(roomCounts, Array.isArray(rawRooms) ? rawRooms : []);
        rooms = built.rooms;
        totalSeats = built.totalSeats;
        vacantSeats = built.vacantSeats;
      } else if (Array.isArray(rawRooms) && rawRooms.length > 0) {
        rooms = normalizeRoomsArray(rawRooms);
        const metrics = calculateSeatMetrics(rooms);
        totalSeats = metrics.totalSeats;
        vacantSeats = metrics.vacantSeats;
        roomCounts = extractRoomCountsFromRooms(rooms);
      } else {
        // Default 1 two-bed room if no room counts or rooms were specified for a mess
        roomCounts.twoBedRooms = 1;
        const built = buildMessRooms(roomCounts, []);
        rooms = built.rooms;
        totalSeats = built.totalSeats;
        vacantSeats = built.vacantSeats;
      }
    }

    const totalMessRooms =
      roomCounts.singleBedRooms +
      roomCounts.twoBedRooms +
      roomCounts.threeBedRooms +
      roomCounts.fourBedRooms +
      roomCounts.fiveBedRooms;

    const utilityBills = normalizeUtilityBills(rawUtilityBills);
    const resolvedLandlordName = landlordName ? landlordName.trim() : userData.name || '';
    const resolvedLandlordPhone = landlordPhone
      ? landlordPhone.trim()
      : userData.phoneNumber || '';
    const resolvedContactPhone = contactPhone
      ? contactPhone.trim()
      : resolvedLandlordPhone;

    const propertyData = {
      owner: userId,
      title: title.trim(),
      buildingName: buildingName ? buildingName.trim() : '',
      houseNumber: houseNumber ? houseNumber.trim() : '',
      floorLevel: floorLevel ? floorLevel.trim() : '',
      bedrooms: isMessFlag
        ? Number(bedrooms) || Math.max(1, totalMessRooms)
        : Number(bedrooms) || 1,
      bathrooms: isMessFlag
        ? bathrooms !== undefined
          ? Number(bathrooms)
          : 0
        : Number(bathrooms) || 1,
      balconies: balconies !== undefined ? Number(balconies) : 0,
      area: area.trim(),
      subArea: subArea.trim(),
      goliNumber: goliNumber ? goliNumber.trim() : '',
      detailedAddress: detailedAddress.trim(),
      rentPrice: Number(rentPrice),
      isNegotiable: Boolean(isNegotiable),
      tenantType: tenantType || (isMessFlag ? 'Bachelor (Male)' : 'Any'),
      tenantTypes:
        Array.isArray(tenantTypes) && tenantTypes.length > 0
          ? tenantTypes
          : [tenantType || (isMessFlag ? 'Bachelor (Male)' : 'Any')],
      rentType:
        rentType && ['entire_house', 'single_room'].includes(rentType)
          ? rentType
          : 'entire_house',
      maxOccupants: maxOccupants !== undefined ? Number(maxOccupants) : 1,
      description: description ? description.trim() : (payload.description ? payload.description.trim() : ''),

      isMess: isMessFlag,
      singleBedRooms: roomCounts.singleBedRooms,
      twoBedRooms: roomCounts.twoBedRooms,
      threeBedRooms: roomCounts.threeBedRooms,
      fourBedRooms: roomCounts.fourBedRooms,
      fiveBedRooms: roomCounts.fiveBedRooms,
      totalSeats,
      vacantSeats,
      rooms,
      isUtilitySeparate: Boolean(isUtilitySeparate),
      utilityBills,
      showUtilityAmountToSeekers:
        showUtilityAmountToSeekers !== undefined
          ? Boolean(showUtilityAmountToSeekers)
          : true,

      availableMonth: availableMonth.trim(),
      imageUrls: Array.isArray(imageUrls) ? imageUrls : [imageUrls],
      isDefaultBanner: Boolean(payload.isDefaultBanner),
      defaultBannerType: payload.defaultBannerType || null,
      amenities: Array.isArray(amenities) ? amenities : [],
      contactPhone: resolvedContactPhone,
      landlordName: resolvedLandlordName,
      landlordPhone: resolvedLandlordPhone,
      isActive: true,
    };

    if (latitude !== undefined && longitude !== undefined && latitude !== '' && longitude !== '') {
      propertyData.location = {
        type: 'Point',
        coordinates: [Number(longitude), Number(latitude)],
      };
    } else {
      propertyData.location = {
        type: 'Point',
        coordinates: locationHelper.getCoordinatesForArea(area, subArea),
      };
    }

    const property = await Property.create(propertyData);

    // Automatically create a linked ManagedMess document with the same _id when isMess == true
    if (isMessFlag) {
      const messName =
        property.buildingName && property.buildingName.trim().length > 0
          ? property.buildingName.trim()
          : property.title;

      const autoOperatingMode = locationHelper.isDhakaArea(
        property.area || property.detailedAddress
      )
        ? 'dhaka_centralized'
        : 'student_shared';

      await ManagedMess.findOneAndUpdate(
        { _id: property._id },
        {
          $setOnInsert: {
            _id: property._id,
            propertyId: property._id,
            name: messName,
            address: property.detailedAddress,
            area: property.area,
            operatingMode: autoOperatingMode,
            managerId: userId.toString(),
            managerName: resolvedLandlordName,
            managerPhone: resolvedContactPhone || resolvedLandlordPhone,
            defaultSeatRent: Number(property.rentPrice) || 3000,
            singleBedRooms: roomCounts.singleBedRooms,
            twoBedRooms: roomCounts.twoBedRooms,
            threeBedRooms: roomCounts.threeBedRooms,
            fourBedRooms: roomCounts.fourBedRooms,
            fiveBedRooms: roomCounts.fiveBedRooms,
            totalSeats,
            vacantSeats,
            rooms,
            isUtilitySeparate: property.isUtilitySeparate,
            utilityBills: property.utilityBills,
            showUtilityAmountToSeekers: property.showUtilityAmountToSeekers,
            sharedBills: property.isUtilitySeparate
              ? property.utilityBills.map((ub) => ({
                  id: ub.id,
                  title: ub.name,
                  category: 'other',
                  amount: ub.amount,
                  month: property.availableMonth || 'নভেম্বর ২০২৬',
                  dateAdded: new Date(),
                  note: '',
                }))
              : [],
            notices: [],
            bazarRoster: { schedule: [] },
            cleaningRoster: { schedule: [] },
            developmentFund: { monthlyFeePerMember: 0, collections: [], expenses: [] },
            members: [
              {
                id: userId.toString(),
                name: resolvedLandlordName || 'মেস ম্যানেজার',
                phone: resolvedContactPhone || resolvedLandlordPhone,
                isAdmin: true,
                isManager: true,
                role: 'controller',
                totalMealsConsumed: 0,
                totalMoneyDeposited: 0,
                paidRent: 0,
                paidUtility: 0,
                paidDevelopmentFee: 0,
                todayMealSlots: [true, true],
                customDateSlots: {},
              },
            ],
            bazarEntries: [],
            mealRequests: [],
            mealConfig: {
              messName,
              mealsPerDay: 2,
              slotNames: ['দুপুর (Lunch)', 'রাত (Dinner)'],
              managerId: userId.toString(),
              managerName: resolvedLandlordName || 'মেস ম্যানেজার',
              currentMonth: property.availableMonth || 'নভেম্বর ২০২৬',
            },
          },
        },
        { upsert: true, new: true }
      );
    }

    // Check active AlertSubscription records and increment matchCount
    try {
      await alertService.matchPropertyWithAlerts(property);
    } catch (err) {
      console.error('[Alert Match Warning]:', err.message);
    }

    return this.formatProperty(property);
  }

  /**
   * Get all properties for public feed with filtering, text search, and pagination
   */
  async getAllProperties(queryParams = {}) {
    const page = Math.max(1, parseInt(queryParams.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(queryParams.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter = { isActive: true };
    const andConditions = [];

    // Filter by isMess if passed
    if (queryParams.isMess !== undefined && queryParams.isMess !== '') {
      filter.isMess = queryParams.isMess === 'true' || queryParams.isMess === true;
    }

    // Filter by rentType if passed
    if (queryParams.rentType && queryParams.rentType.trim().length > 0) {
      filter.rentType = queryParams.rentType.trim();
    }

    // Text search or regex match
    if (queryParams.search && queryParams.search.trim().length > 0) {
      const trimmedSearch = queryParams.search.trim();
      const escapedSearch = trimmedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchRegex = new RegExp(escapedSearch, 'i');
      const orConditions = [
        { propertyCode: searchRegex },
        { title: searchRegex },
        { buildingName: searchRegex },
        { detailedAddress: searchRegex },
        { area: searchRegex },
        { subArea: searchRegex },
        { description: searchRegex },
      ];
      if (/^\d{6}$/.test(trimmedSearch)) {
        orConditions.unshift({ propertyCode: trimmedSearch });
      }
      andConditions.push({
        $or: orConditions,
      });
    }

    // Area filter
    if (queryParams.area && queryParams.area.trim().length > 0 && queryParams.area !== 'All') {
      const escapedArea = queryParams.area.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.area = new RegExp(escapedArea, 'i');
    }

    // Sub-area filter
    if (
      queryParams.subArea &&
      queryParams.subArea.trim().length > 0 &&
      queryParams.subArea !== 'All'
    ) {
      const escapedSubArea = queryParams.subArea
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.subArea = new RegExp(escapedSubArea, 'i');
    }

    // Tenant type filter
    if (
      queryParams.tenantType &&
      queryParams.tenantType.trim().length > 0 &&
      queryParams.tenantType !== 'All' &&
      queryParams.tenantType !== 'Any'
    ) {
      const selectedTenant = queryParams.tenantType.trim();
      const escapedTenant = selectedTenant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      andConditions.push({
        $or: [
          { tenantTypes: { $in: [selectedTenant, 'Any'] } },
          { tenantType: new RegExp(escapedTenant, 'i') },
          { tenantType: 'Any' },
        ],
      });
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    // Price range filters
    if (queryParams.minPrice || queryParams.maxPrice) {
      filter.rentPrice = {};
      if (queryParams.minPrice && !isNaN(Number(queryParams.minPrice))) {
        filter.rentPrice.$gte = Number(queryParams.minPrice);
      }
      if (queryParams.maxPrice && !isNaN(Number(queryParams.maxPrice))) {
        filter.rentPrice.$lte = Number(queryParams.maxPrice);
      }
    }

    // Bedrooms filter
    if (queryParams.minBedrooms && !isNaN(Number(queryParams.minBedrooms))) {
      filter.bedrooms = { $gte: Number(queryParams.minBedrooms) };
    }

    // Geospatial radius filter ($centerSphere)
    if (queryParams.lat && queryParams.lng && queryParams.radiusKm) {
      const lat = Number(queryParams.lat);
      const lng = Number(queryParams.lng);
      const radiusKm = Number(queryParams.radiusKm);

      if (!isNaN(lat) && !isNaN(lng) && !isNaN(radiusKm)) {
        const radiusInRadians = radiusKm / 6378.1;
        filter.location = {
          $geoWithin: {
            $centerSphere: [[lng, lat], radiusInRadians],
          },
        };
      }
    }

    // Sorting base
    let baseSort = { createdAt: -1 };
    if (queryParams.sortBy === 'price_asc') {
      baseSort = { rentPrice: 1, createdAt: -1 };
    } else if (queryParams.sortBy === 'price_desc') {
      baseSort = { rentPrice: -1, createdAt: -1 };
    }

    // Smart location detection
    let targetArea = queryParams.userArea ? queryParams.userArea.trim() : '';
    let targetSubArea = queryParams.userSubArea ? queryParams.userSubArea.trim() : '';
    let detectedLocationMeta = null;

    if (!targetArea && queryParams.lat && queryParams.lng && !queryParams.radiusKm) {
      const detected = locationHelper.detectAreaFromCoordinates(
        queryParams.lat,
        queryParams.lng
      );
      if (detected) {
        targetArea = detected.area;
        if (!targetSubArea && detected.subArea) {
          targetSubArea = detected.subArea;
        }
        detectedLocationMeta = {
          isLocationAware: true,
          detectedFrom: 'gps',
          coordinates: [Number(queryParams.lng), Number(queryParams.lat)],
          detectedArea: detected.area,
          detectedBanglaArea: detected.banglaName,
          detectedSubArea: detected.subArea || null,
          distanceKm: detected.distanceKm,
        };
      }
    } else if (targetArea) {
      detectedLocationMeta = {
        isLocationAware: true,
        detectedFrom: 'query',
        detectedArea: targetArea,
        detectedSubArea: targetSubArea || null,
      };
    }

    const isLocationAware = Boolean(targetArea || targetSubArea);
    let total = 0;
    let rawProperties = [];

    if (isLocationAware) {
      const areaRegexPattern = targetArea
        ? locationHelper.buildAreaRegexPattern(targetArea)
        : '';
      const subAreaRegexPattern = targetSubArea
        ? locationHelper.buildSubAreaRegexPattern(targetSubArea)
        : '';

      const isAreaMatch = areaRegexPattern
        ? {
            $or: [
              {
                $regexMatch: {
                  input: { $ifNull: ['$area', ''] },
                  regex: areaRegexPattern,
                  options: 'i',
                },
              },
              {
                $regexMatch: {
                  input: { $ifNull: ['$detailedAddress', ''] },
                  regex: areaRegexPattern,
                  options: 'i',
                },
              },
            ],
          }
        : null;

      const isSubAreaMatch = subAreaRegexPattern
        ? {
            $or: [
              {
                $regexMatch: {
                  input: { $ifNull: ['$subArea', ''] },
                  regex: subAreaRegexPattern,
                  options: 'i',
                },
              },
              {
                $regexMatch: {
                  input: { $ifNull: ['$detailedAddress', ''] },
                  regex: subAreaRegexPattern,
                  options: 'i',
                },
              },
              {
                $regexMatch: {
                  input: { $ifNull: ['$area', ''] },
                  regex: subAreaRegexPattern,
                  options: 'i',
                },
              },
            ],
          }
        : null;

      let locationTierExpr = 3;

      if (isAreaMatch && isSubAreaMatch) {
        locationTierExpr = {
          $cond: {
            if: { $and: [isAreaMatch, isSubAreaMatch] },
            then: 1, // Tier 1: Exact Sub-area & Area match
            else: {
              $cond: {
                if: isAreaMatch,
                then: 2, // Tier 2: Same general area
                else: 3, // Tier 3: Other posts
              },
            },
          },
        };
      } else if (isAreaMatch) {
        locationTierExpr = {
          $cond: {
            if: isAreaMatch,
            then: 1, // Matches area
            else: 2, // Other posts
          },
        };
      } else if (isSubAreaMatch) {
        locationTierExpr = {
          $cond: {
            if: isSubAreaMatch,
            then: 1, // Matches sub-area
            else: 2, // Other posts
          },
        };
      }

      const sort = { locationTier: 1, ...baseSort };

      const [facetResult] = await Property.aggregate([
        { $match: filter },
        { $addFields: { locationTier: locationTierExpr } },
        { $sort: sort },
        {
          $facet: {
            data: [{ $skip: skip }, { $limit: limit }],
            totalCount: [{ $count: 'count' }],
          },
        },
      ]);

      total = facetResult?.totalCount?.[0]?.count || 0;
      rawProperties = facetResult?.data || [];

      if (rawProperties.length > 0) {
        await Property.populate(rawProperties, {
          path: 'owner',
          select: 'name phoneNumber avatar isPhoneVerified',
        });
      }
    } else {
      const [countResult, findResult] = await Promise.all([
        Property.countDocuments(filter),
        Property.find(filter)
          .sort(baseSort)
          .skip(skip)
          .limit(limit)
          .populate('owner', 'name phoneNumber avatar isPhoneVerified')
          .lean(),
      ]);

      total = countResult;
      rawProperties = findResult;
    }

    const properties = rawProperties.map((p) => this.formatProperty(p));
    const totalPages = Math.ceil(total / limit) || 1;

    return {
      properties,
      pagination: {
        total,
        page,
        limit,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
      userLocation: detectedLocationMeta || {
        isLocationAware: false,
      },
    };
  }

  /**
   * Get single property details by ID or 6-digit Post Code (Public)
   */
  async getPropertyById(id) {
    const cleanId = String(id).trim();
    let property = null;

    if (cleanId.length === 6 && /^\d{6}$/.test(cleanId)) {
      property = await Property.findOne({ propertyCode: cleanId })
        .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
        .lean();
    }

    if (!property && mongoose.Types.ObjectId.isValid(cleanId)) {
      property = await Property.findById(cleanId)
        .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
        .lean();
    }

    if (!property) {
      property = await Property.findOne({ propertyCode: cleanId })
        .populate('owner', 'name phoneNumber avatar isPhoneVerified createdAt')
        .lean();
    }

    if (!property) {
      const error = new Error('বিজ্ঞাপনটি পাওয়া যায়নি (Property not found)');
      error.statusCode = 404;
      throw error;
    }

    return this.formatProperty(property);
  }

  /**
   * Get properties posted by current logged in user
   */
  async getMyProperties(userId, queryParams = {}) {
    const page = Math.max(1, parseInt(queryParams.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(queryParams.limit, 10) || 50));
    const skip = (page - 1) * limit;

    const filter = { owner: userId };

    if (queryParams.status === 'active') {
      filter.isActive = true;
    } else if (queryParams.status === 'inactive') {
      filter.isActive = false;
    }

    const [totalPosts, rawProperties] = await Promise.all([
      Property.countDocuments(filter),
      Property.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    const properties = rawProperties.map((p) => this.formatProperty(p));

    return {
      properties,
      totalPosts,
    };
  }

  /**
   * Toggle Property Active / Rented status
   */
  async togglePropertyStatus(id, userId) {
    const property = await Property.findById(id);

    if (!property) {
      const error = new Error('বিজ্ঞাপনটি পাওয়া যায়নি');
      error.statusCode = 404;
      throw error;
    }

    if (property.owner.toString() !== userId.toString()) {
      const error = new Error('আপনার এই বিজ্ঞাপনটি পরিবর্তন করার অনুমতি নেই');
      error.statusCode = 403;
      throw error;
    }

    property.isActive = !property.isActive;
    await property.save();

    const formatted = this.formatProperty(property);
    formatted.statusText = property.isActive
      ? 'সক্রিয় বিজ্ঞাপন (চালু)'
      : 'ভাড়া হয়ে গেছে (অফ)';

    return formatted;
  }

  /**
   * Update an existing property post & sync linked ManagedMess
   */
  async updateProperty(id, userId, payload) {
    const property = await Property.findById(id);

    if (!property) {
      const error = new Error('বিজ্ঞাপনটি পাওয়া যায়নি');
      error.statusCode = 404;
      throw error;
    }

    if (property.owner.toString() !== userId.toString()) {
      const error = new Error('আপনার এই বিজ্ঞাপনটি পরিবর্তন করার অনুমতি নেই');
      error.statusCode = 403;
      throw error;
    }

    const simpleUpdatableFields = [
      'title',
      'buildingName',
      'houseNumber',
      'floorLevel',
      'bedrooms',
      'bathrooms',
      'balconies',
      'area',
      'subArea',
      'goliNumber',
      'detailedAddress',
      'rentPrice',
      'isNegotiable',
      'tenantType',
      'tenantTypes',
      'rentType',
      'maxOccupants',
      'description',
      'availableMonth',
      'imageUrls',
      'amenities',
      'contactPhone',
      'landlordName',
      'landlordPhone',
      'isMess',
      'isUtilitySeparate',
      'showUtilityAmountToSeekers',
      'isActive',
    ];

    simpleUpdatableFields.forEach((field) => {
      if (payload[field] !== undefined) {
        property[field] = payload[field];
      }
    });

    if (payload.utilityBills !== undefined) {
      property.utilityBills = normalizeUtilityBills(payload.utilityBills);
    }

    if (
      payload.latitude !== undefined &&
      payload.longitude !== undefined &&
      payload.latitude !== '' &&
      payload.longitude !== ''
    ) {
      property.location = {
        type: 'Point',
        coordinates: [Number(payload.longitude), Number(payload.latitude)],
      };
    } else if (payload.area !== undefined || payload.subArea !== undefined) {
      property.location = {
        type: 'Point',
        coordinates: locationHelper.getCoordinatesForArea(property.area, property.subArea),
      };
    }

    // Handle Mess room updates while preserving booked seats
    if (property.isMess) {
      const roomCountFields = [
        'singleBedRooms',
        'twoBedRooms',
        'threeBedRooms',
        'fourBedRooms',
        'fiveBedRooms',
      ];
      const countsUpdated = roomCountFields.some((f) => payload[f] !== undefined);

      if (countsUpdated) {
        const targetCounts = {
          singleBedRooms:
            payload.singleBedRooms !== undefined
              ? Number(payload.singleBedRooms)
              : property.singleBedRooms,
          twoBedRooms:
            payload.twoBedRooms !== undefined
              ? Number(payload.twoBedRooms)
              : property.twoBedRooms,
          threeBedRooms:
            payload.threeBedRooms !== undefined
              ? Number(payload.threeBedRooms)
              : property.threeBedRooms,
          fourBedRooms:
            payload.fourBedRooms !== undefined
              ? Number(payload.fourBedRooms)
              : property.fourBedRooms,
          fiveBedRooms:
            payload.fiveBedRooms !== undefined
              ? Number(payload.fiveBedRooms)
              : property.fiveBedRooms,
        };

        const built = buildMessRooms(targetCounts, property.rooms || []);
        property.rooms = built.rooms;
        property.totalSeats = built.totalSeats;
        property.vacantSeats = built.vacantSeats;
        property.singleBedRooms = built.counts.singleBedRooms;
        property.twoBedRooms = built.counts.twoBedRooms;
        property.threeBedRooms = built.counts.threeBedRooms;
        property.fourBedRooms = built.counts.fourBedRooms;
        property.fiveBedRooms = built.counts.fiveBedRooms;
      } else if (Array.isArray(payload.rooms) && payload.rooms.length > 0) {
        property.rooms = normalizeRoomsArray(payload.rooms);
        const metrics = calculateSeatMetrics(property.rooms);
        property.totalSeats = metrics.totalSeats;
        property.vacantSeats = metrics.vacantSeats;
        const derivedCounts = extractRoomCountsFromRooms(property.rooms);
        property.singleBedRooms = derivedCounts.singleBedRooms;
        property.twoBedRooms = derivedCounts.twoBedRooms;
        property.threeBedRooms = derivedCounts.threeBedRooms;
        property.fourBedRooms = derivedCounts.fourBedRooms;
        property.fiveBedRooms = derivedCounts.fiveBedRooms;
      }
    }

    await property.save();

    // Sync linked ManagedMess document if it exists (or create it if isMess == true)
    if (property.isMess) {
      const linkedMess = await ManagedMess.findOne({
        $or: [{ _id: property._id }, { propertyId: property._id }],
      });

      const messName =
        property.buildingName && property.buildingName.trim().length > 0
          ? property.buildingName.trim()
          : property.title;

      if (linkedMess) {
        linkedMess.name = messName;
        linkedMess.address = property.detailedAddress;
        linkedMess.area = property.area;
        linkedMess.defaultSeatRent = Number(property.rentPrice) || linkedMess.defaultSeatRent;
        linkedMess.singleBedRooms = property.singleBedRooms;
        linkedMess.twoBedRooms = property.twoBedRooms;
        linkedMess.threeBedRooms = property.threeBedRooms;
        linkedMess.fourBedRooms = property.fourBedRooms;
        linkedMess.fiveBedRooms = property.fiveBedRooms;
        linkedMess.rooms = property.rooms;
        linkedMess.totalSeats = property.totalSeats;
        linkedMess.vacantSeats = property.vacantSeats;
        linkedMess.isUtilitySeparate = property.isUtilitySeparate;
        linkedMess.utilityBills = property.utilityBills;
        linkedMess.showUtilityAmountToSeekers = property.showUtilityAmountToSeekers;
        if (linkedMess.mealConfig) {
          linkedMess.mealConfig.messName = messName;
        }
        await linkedMess.save();
      } else {
        const autoOperatingMode = locationHelper.isDhakaArea(
          property.area || property.detailedAddress
        )
          ? 'dhaka_centralized'
          : 'student_shared';

        await ManagedMess.create({
          _id: property._id,
          propertyId: property._id,
          name: messName,
          address: property.detailedAddress,
          area: property.area,
          operatingMode: autoOperatingMode,
          managerId: userId.toString(),
          managerName: property.landlordName || 'মেস ম্যানেজার',
          managerPhone: property.contactPhone || property.landlordPhone || '',
          defaultSeatRent: Number(property.rentPrice) || 3000,
          singleBedRooms: property.singleBedRooms,
          twoBedRooms: property.twoBedRooms,
          threeBedRooms: property.threeBedRooms,
          fourBedRooms: property.fourBedRooms,
          fiveBedRooms: property.fiveBedRooms,
          totalSeats: property.totalSeats,
          vacantSeats: property.vacantSeats,
          rooms: property.rooms,
          isUtilitySeparate: property.isUtilitySeparate,
          utilityBills: property.utilityBills,
          showUtilityAmountToSeekers: property.showUtilityAmountToSeekers,
          bazarRoster: { schedule: [] },
          cleaningRoster: { schedule: [] },
          developmentFund: { monthlyFeePerMember: 0, collections: [], expenses: [] },
          members: [
            {
              id: userId.toString(),
              name: property.landlordName || 'মেস ম্যানেজার',
              phone: property.contactPhone || property.landlordPhone || '',
              isAdmin: true,
              isManager: true,
              role: 'controller',
              totalMealsConsumed: 0,
              totalMoneyDeposited: 0,
              paidRent: 0,
              paidUtility: 0,
              paidDevelopmentFee: 0,
              todayMealSlots: [true, true],
              customDateSlots: {},
            },
          ],
          mealConfig: {
            messName,
            mealsPerDay: 2,
            slotNames: ['দুপুর (Lunch)', 'রাত (Dinner)'],
            managerId: userId.toString(),
            managerName: property.landlordName || 'মেস ম্যানেজার',
            currentMonth: property.availableMonth || 'নভেম্বর ২০২৬',
          },
        });
      }
    }

    return this.formatProperty(property);
  }

  /**
   * Delete a property post
   */
  async deleteProperty(id, userId) {
    const property = await Property.findById(id);

    if (!property) {
      const error = new Error('বিজ্ঞাপনটি পাওয়া যায়নি');
      error.statusCode = 404;
      throw error;
    }

    if (property.owner.toString() !== userId.toString()) {
      const error = new Error('আপনার এই বিজ্ঞাপনটি মুছে ফেলার অনুমতি নেই');
      error.statusCode = 403;
      throw error;
    }

    await property.deleteOne();
    await ManagedMess.deleteOne({
      $or: [{ _id: property._id }, { propertyId: property._id }],
    });

    return true;
  }

  /**
   * Report a property (e.g., 'ALREADY_RENTED', 'WRONG_NUMBER', etc.)
   * Triggers automatic pause if 2 unique users report ALREADY_RENTED
   */
  async reportProperty(propertyId, userId = null, payload = {}) {
    const property = await Property.findById(propertyId);
    if (!property) {
      const error = new Error('বিজ্ঞাপনটি পাওয়া যায়নি');
      error.statusCode = 404;
      throw error;
    }

    const deviceId = payload.deviceId || null;

    if (userId && property.owner.toString() === userId.toString()) {
      const error = new Error('নিজের বিজ্ঞাপনে রিপোর্ট করা যাবে না');
      error.statusCode = 400;
      throw error;
    }

    // Check if user or device already submitted an active report for this property
    const query = {
      propertyId: property._id,
      status: 'ACTIVE',
    };
    if (userId) {
      query.userId = userId;
    } else if (deviceId) {
      query.deviceId = deviceId;
    }

    const existingReport = await PropertyReport.findOne(query);

    if (existingReport) {
      const error = new Error('আপনি ইতোমধ্যে এই বিজ্ঞাপনে রিপোর্ট করেছেন। ধন্যবাদ!');
      error.statusCode = 400;
      throw error;
    }

    const reason = payload.reason || 'ALREADY_RENTED';
    const note = payload.note ? String(payload.note).trim() : '';

    const report = await PropertyReport.create({
      propertyId: property._id,
      userId: userId || null,
      deviceId: deviceId || null,
      reason,
      note,
      status: 'ACTIVE',
    });

    let autoPaused = false;

    // Check if reason is ALREADY_RENTED and evaluate auto-pause threshold (>= 2 reports)
    if (reason === 'ALREADY_RENTED') {
      const activeRentedReportsCount = await PropertyReport.countDocuments({
        propertyId: property._id,
        reason: 'ALREADY_RENTED',
        status: 'ACTIVE',
      });

      property.alreadyRentedReportCount = activeRentedReportsCount;

      if (activeRentedReportsCount >= 2 && property.isActive) {
        property.isActive = false;
        property.isCommunityPaused = true;
        property.communityPausedAt = new Date();
        autoPaused = true;

        // Send Notification to Property Landlord
        try {
          await notificationService.createAndSendNotification({
            userId: property.owner,
            title: 'আপনার বাসাটি কি ভাড়া হয়ে গেছে?',
            body: `ব্যবহারকারীরা রিপোর্ট করেছেন যে "${property.title}" বাসাটি ইতোমধ্যে ভাড়া হয়ে গেছে। তাই বিজ্ঞাপনটি সাময়িকভাবে বন্ধ (Pause) রাখা হয়েছে। বাসা এখনও ফাঁকা থাকলে আপনি পুনরায় চালু করতে পারবেন।`,
            type: 'SYSTEM',
            data: {
              propertyId: property._id,
              action: 'COMMUNITY_PAUSED_REACTIVATE',
            },
          });
        } catch (notifErr) {
          console.error('[Community Auto-Pause Notification Error]:', notifErr.message);
        }
      }

      await property.save();
    }

    return {
      success: true,
      report,
      alreadyRentedReportCount: property.alreadyRentedReportCount,
      isCommunityPaused: property.isCommunityPaused,
      autoPaused,
      message: autoPaused
        ? '২টি রিপোর্টের কারণে বিজ্ঞাপনটি সাময়িকভাবে বন্ধ করা হয়েছে এবং মালিককে জানানো হয়েছে।'
        : 'আপনার রিপোর্ট সফলভাবে জমা নেওয়া হয়েছে। ধন্যবাদ!',
    };
  }

  /**
   * Unlock & view contact phone (3 free per device per month for guests, unlimited for paid)
   */
  async viewContact(propertyId, user = null, deviceId = null) {
    const property = await Property.findById(propertyId);
    if (!property) {
      const error = new Error('বিজ্ঞাপনটি পাওয়া যায়নি');
      error.statusCode = 404;
      throw error;
    }

    const resolvedPhone = property.contactPhone || property.landlordPhone || '';
    const currentMonthYear = paymentService.getCurrentMonthYear();

    // 0. If in Google Review Mode: completely free, unlimited access, zero paywall
    if (!paymentService.isPaymentEnabled()) {
      return {
        unlocked: true,
        isPaid: true,
        isAlreadyUnlocked: true,
        isPaymentEnabled: false,
        contactPhone: resolvedPhone,
        landlordName: property.landlordName || 'বাড়িওয়ালা',
        remaining: 999,
        limitReached: false,
        message: 'Google Review Mode - সম্পূর্ণ ফ্রি এক্সেস',
      };
    }

    // 1. If user is logged in and paid for this month: UNLIMITED access
    if (user && user.isPaid && user.paidMonth === currentMonthYear) {
      return {
        unlocked: true,
        isPaid: true,
        isAlreadyUnlocked: true,
        contactPhone: resolvedPhone,
        landlordName: property.landlordName || 'বাড়িওয়ালা',
        remaining: 999,
        limitReached: false,
        message: 'চলতি মাসের কানেকশন সক্রিয় আছে',
      };
    }

    // 2. Check if this property was already unlocked today on this device via Rewarded Ad!
    const effectiveDevId = deviceId || (user ? `user_${user._id || user.id}` : null);
    const dateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    let todayRewardedCount = 0;

    if (effectiveDevId) {
      const rewardedRecord = await DailyRewardedUnlock.findOne({ deviceId: effectiveDevId, dateStr });
      if (rewardedRecord) {
        todayRewardedCount = rewardedRecord.count;
        const alreadyRewarded = rewardedRecord.unlockedPropertyIds.some(
          (id) => id.toString() === property._id.toString()
        );
        if (alreadyRewarded) {
          return {
            unlocked: true,
            isPaid: false,
            isAlreadyUnlocked: true,
            contactPhone: resolvedPhone,
            landlordName: property.landlordName || 'বাড়িওয়ালা',
            limitReached: false,
            remaining: Math.max(0, 3 - todayRewardedCount),
            remainingAdsToday: Math.max(0, 3 - todayRewardedCount),
            canWatchAd: todayRewardedCount < 3,
            message: 'এই বাসার নম্বর আজকের বিজ্ঞাপনে আনলক করা রয়েছে',
          };
        }
      }
    }

    // 3. Free / Quota check strictly against User Account (falls back to deviceId if not logged in)
    const identifier = user ? `user_${user._id || user.id}` : (deviceId || null);
    if (!identifier) {
      const error = new Error('ইউজার আইডি বা ডিভাইস আইডি পাওয়া যায়নি');
      error.statusCode = 400;
      throw error;
    }

    let tracking = await GuestDeviceTracking.findOne({
      deviceId: identifier,
      monthYear: currentMonthYear,
    });

    if (!tracking) {
      tracking = await GuestDeviceTracking.create({
        deviceId: identifier,
        monthYear: currentMonthYear,
        viewedPropertyIds: [],
        count: 0,
        phoneNumber: user?.phoneNumber || null,
        userName: user?.name || null,
        userId: user?._id || user?.id || null,
      });
    } else if (user && !tracking.phoneNumber) {
      tracking.phoneNumber = user.phoneNumber;
      tracking.userName = user.name;
      tracking.userId = user._id || user.id;
      await tracking.save();
    }

    const cachedLimit = paymentService.getCachedConfig()?.freeGuestLimit;
    const baseLimit = (cachedLimit !== undefined && cachedLimit !== null)
      ? Number(cachedLimit)
      : ((env.GUEST_FREE_CONTACT_LIMIT !== undefined && env.GUEST_FREE_CONTACT_LIMIT !== '')
          ? Number(env.GUEST_FREE_CONTACT_LIMIT)
          : 0);
    const maxLimit = (user?.customLimit !== undefined && user?.customLimit !== null)
      ? Number(user.customLimit)
      : ((tracking.customLimit !== undefined && tracking.customLimit !== null) ? Number(tracking.customLimit) : baseLimit);

    // If free limit is 0 (or less), immediately enforce connection fee or rewarded ad
    if (maxLimit <= 0) {
      const remainingAdsToday = Math.max(0, 3 - todayRewardedCount);
      return {
        unlocked: false,
        isPaid: false,
        limitReached: true,
        remaining: 0,
        contactPhone: null,
        remainingAdsToday,
        canWatchAd: remainingAdsToday > 0,
        message: remainingAdsToday > 0
          ? `ফ্রি ভিডিও দেখে আজকের নম্বরটি দেখুন (আজ বাকি: ${remainingAdsToday}/৩) অথবা ৫০ টাকায় পুরো মাস আনলিমিটেড নিন।`
          : 'বাড়িওয়ালার নম্বর সরাসরি দেখতে মাত্র ৫০ টাকার কানেকশন চার্জ দিয়ে পুরো মাস আনলিমিটেড এক্সেস নিন।',
        currentMonthName: paymentService.getBengaliMonthName(),
      };
    }

    // Check if this property was already viewed by this device this month
    const alreadyViewed = tracking.viewedPropertyIds.some(
      (id) => id.toString() === property._id.toString()
    );

    if (alreadyViewed) {
      return {
        unlocked: true,
        isAlreadyUnlocked: true,
        isPaid: false,
        contactPhone: resolvedPhone,
        landlordName: property.landlordName || 'বাড়িওয়ালা',
        remaining: Math.max(0, maxLimit - tracking.count),
        limitReached: false,
        message: 'এই বাসার নম্বর আপনি ইতোমধ্যেই দেখেছেন',
      };
    }

    // Quota exhausted
    if (tracking.count >= maxLimit) {
      const remainingAdsToday = Math.max(0, 3 - todayRewardedCount);
      const quotaMsg = remainingAdsToday > 0
        ? `ফ্রি ভিডিও দেখে আজকের নম্বরটি দেখুন (আজ বাকি: ${remainingAdsToday}/৩) অথবা ৫০ টাকায় পুরো মাস আনলিমিটেড নিন।`
        : (maxLimit > 0
            ? `আপনার এই মাসের ${maxLimit}টি ফ্রি নম্বর দেখার সুযোগ শেষ হয়েছে! পুরো মাস আনলিমিটেড দেখতে মাত্র ৫০ টাকার কানেকশন চার্জ দিন।`
            : 'বাড়িওয়ালার নম্বর সরাসরি দেখতে মাত্র ৫০ টাকার কানেকশন চার্জ দিয়ে পুরো মাস আনলিমিটেড এক্সেস নিন।');
      return {
        unlocked: false,
        isPaid: false,
        limitReached: true,
        remaining: 0,
        contactPhone: null,
        remainingAdsToday,
        canWatchAd: remainingAdsToday > 0,
        message: quotaMsg,
        currentMonthName: paymentService.getBengaliMonthName(),
      };
    }

    // Count this unlock
    tracking.viewedPropertyIds.push(property._id);
    tracking.count = tracking.viewedPropertyIds.length;
    tracking.lastViewedAt = new Date();
    if (user) {
      tracking.phoneNumber = user.phoneNumber;
      tracking.userName = user.name;
      tracking.userId = user._id || user.id;
    }
    await tracking.save();

    const remaining = Math.max(0, maxLimit - tracking.count);

    return {
      unlocked: true,
      isAlreadyUnlocked: false,
      isPaid: false,
      contactPhone: resolvedPhone,
      landlordName: property.landlordName || 'বাড়িওয়ালা',
      remaining,
      limitReached: false,
      message: `নম্বর আনলক হয়েছে! এই মাসে আপনার আর ${remaining}টি ফ্রি নম্বর দেখার সুযোগ বাকি আছে।`,
    };
  }

  /**
   * Reactivate a property that was community paused
   */
  async reactivateCommunityPausedProperty(propertyId, userId) {
    const property = await Property.findById(propertyId);
    if (!property) {
      const error = new Error('বিজ্ঞাপনটি পাওয়া যায়নি');
      error.statusCode = 404;
      throw error;
    }

    if (property.owner.toString() !== userId.toString()) {
      const error = new Error('আপনার এই বিজ্ঞাপনটি অ্যাক্টিভ করার অনুমতি নেই');
      error.statusCode = 403;
      throw error;
    }

    property.isActive = true;
    property.isCommunityPaused = false;
    property.communityPausedAt = null;
    property.alreadyRentedReportCount = 0;
    await property.save();

    // Mark previous active reports as resolved
    await PropertyReport.updateMany(
      { propertyId: property._id, status: 'ACTIVE' },
      { status: 'RESOLVED', resolvedAt: new Date() }
    );

    // Update associated community pause notifications as resolved & read
    try {
      const Notification = require('../notification/notification.model');
      await Notification.updateMany(
        {
          userId: property.owner,
          'data.propertyId': property._id,
          'data.action': 'COMMUNITY_PAUSED_REACTIVATE',
        },
        {
          $set: {
            isRead: true,
            readAt: new Date(),
            'data.metadata.isReactivated': true,
            'data.metadata.reactivatedAt': new Date(),
          },
        }
      );
    } catch (notifErr) {
      console.error('[Notification Update Error on Reactivate]:', notifErr.message);
    }

    return this.formatProperty(property);
  }

  /**
   * Get Rewarded Ad unlock status for today on this device (Daily limit: 3)
   */
  async getRewardedAdStatus(propertyId, user = null, deviceId = null) {
    const effectiveDevId = deviceId || (user ? `user_${user._id || user.id}` : null);
    if (!effectiveDevId) {
      return { count: 0, remainingToday: 3, canWatch: true, alreadyUnlocked: false };
    }

    const dateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    const record = await DailyRewardedUnlock.findOne({ deviceId: effectiveDevId, dateStr });

    const count = record ? record.count : 0;
    const remainingToday = Math.max(0, 3 - count);
    const alreadyUnlocked = record && propertyId
      ? record.unlockedPropertyIds.some((id) => id.toString() === propertyId.toString())
      : false;

    return {
      count,
      remainingToday,
      canWatch: remainingToday > 0,
      alreadyUnlocked,
      limitReached: remainingToday <= 0,
    };
  }

  /**
   * Unlock property contact via Rewarded Ad (Strict 3 per day per device)
   */
  async unlockContactWithRewardedAd(propertyId, user = null, deviceId = null) {
    const effectiveDevId = deviceId || (user ? `user_${user._id || user.id}` : null);
    if (!effectiveDevId || !effectiveDevId.trim()) {
      const err = new Error('ডিভাইস আইডি পাওয়া যায়নি');
      err.statusCode = 400;
      throw err;
    }

    const property = await Property.findById(propertyId);
    if (!property) {
      const err = new Error('বিজ্ঞাপনটি পাওয়া যায়নি');
      err.statusCode = 404;
      throw err;
    }

    const resolvedPhone = property.contactPhone || property.landlordPhone || '';
    const dateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

    let record = await DailyRewardedUnlock.findOne({ deviceId: effectiveDevId, dateStr });

    if (record) {
      // 1. Check if this property was already unlocked today on this device
      const alreadyUnlocked = record.unlockedPropertyIds.some(
        (id) => id.toString() === property._id.toString()
      );

      if (alreadyUnlocked) {
        return {
          success: true,
          unlocked: true,
          alreadyUnlocked: true,
          contactPhone: resolvedPhone,
          landlordName: property.landlordName || 'বাড়িওয়ালা',
          remainingToday: Math.max(0, 3 - record.count),
          message: 'এই বাসার নম্বর আপনি আজকের বিজ্ঞাপনে ইতোমধ্যে আনলক করেছেন',
        };
      }

      // 2. Check strict daily limit: 3 per day per device
      if (record.count >= 3) {
        const err = new Error('আজকের ৩টি ফ্রি বিজ্ঞাপন কোটা শেষ! আনলিমিটেড দেখতে মাত্র ৫০ টাকার কানেকশন প্যাক নিন।');
        err.statusCode = 403;
        err.limitReached = true;
        throw err;
      }

      // 3. Increment count and record property
      record.count += 1;
      record.unlockedPropertyIds.push(property._id);
      record.lastUnlockedAt = new Date();
      if (user) {
        record.userId = user._id || user.id;
        if (user.phoneNumber && !record.phoneNumbers.includes(user.phoneNumber)) {
          record.phoneNumbers.push(user.phoneNumber);
        }
      }
      await record.save();

      return {
        success: true,
        unlocked: true,
        contactPhone: resolvedPhone,
        landlordName: property.landlordName || 'বাড়িওয়ালা',
        remainingToday: Math.max(0, 3 - record.count),
        message: `বিজ্ঞাপন সফল হয়েছে! বাড়িওয়ালার নম্বর আনলক হয়েছে (আজ বাকি: ${Math.max(0, 3 - record.count)}/৩)`,
      };
    }

    // First rewarded unlock today for this device!
    record = await DailyRewardedUnlock.create({
      deviceId: effectiveDevId,
      dateStr,
      count: 1,
      unlockedPropertyIds: [property._id],
      userId: user?._id || user?.id || null,
      phoneNumbers: user?.phoneNumber ? [user.phoneNumber] : [],
      lastUnlockedAt: new Date(),
    });

    return {
      success: true,
      unlocked: true,
      contactPhone: resolvedPhone,
      landlordName: property.landlordName || 'বাড়িওয়ালা',
      remainingToday: 2,
      message: 'বিজ্ঞাপন সফল হয়েছে! বাড়িওয়ালার নম্বর আনলক হয়েছে (আজ বাকি: ২/৩)',
    };
  }
}

module.exports = new PropertyService();
