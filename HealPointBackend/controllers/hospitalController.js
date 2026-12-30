import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import hospitalModel from "../models/hospitalModel.js";
import doctorModel from "../models/doctorModel.js";
import appointmentModel from "../models/appointmentModel.js";
import userModel from "../models/userModel.js";
import { isSuperAdminUser } from "../middlewares/authMiddlewares.js";

export const isPlaceholderPhone = (value) => {
  const s = String(value || "").trim();
  if (!s) return true;
  return /^\+?91[\s-]?0{4,}/.test(s) || /^0{5,}/.test(s);
};

export const isPlaceholderEmail = (value) => {
  const s = String(value || "").trim().toLowerCase();
  if (!s) return true;
  return /demo\.healpoint\.example\.com$|^hospital\d+@|@.*\.demo$|example\.com$/i.test(s);
};

const pickNonEmpty = (predicate, ...values) => {
  for (const val of values) {
    const trimmed = String(val || "").trim();
    if (trimmed && !predicate(trimmed)) return trimmed;
  }
  return "";
};

export const normalizeHospitalRecord = (h) => {
  if (!h) return h;
  const plain = typeof h.toObject === "function" ? h.toObject() : h;
  const rawContact =
    plain.contact && typeof plain.contact === "object" ? plain.contact : {};
  const rawLocation =
    plain.location && typeof plain.location === "object" ? plain.location : {};

  const resolvedPhone = pickNonEmpty(
    isPlaceholderPhone,
    plain.phone,
    rawContact.reception,
    rawContact.phone,
    rawContact.emergency,
    plain.emergencyPhone
  );
  const resolvedEmergency =
    pickNonEmpty(
      isPlaceholderPhone,
      rawContact.emergency,
      plain.emergencyPhone,
      resolvedPhone
    ) || resolvedPhone;
  const resolvedEmail = pickNonEmpty(
    isPlaceholderEmail,
    plain.email,
    rawContact.email
  );
  const resolvedWebsite = String(rawContact.website || plain.website || "").trim();
  const resolvedAddress = String(plain.address || rawLocation.address || "").trim();

  return {
    ...plain,
    address: resolvedAddress,
    phone: resolvedPhone,
    emergencyPhone: resolvedEmergency,
    email: resolvedEmail,
    website: resolvedWebsite,
    contact: {
      ...rawContact,
      phone: pickNonEmpty(isPlaceholderPhone, rawContact.phone) || resolvedPhone,
      reception:
        pickNonEmpty(isPlaceholderPhone, rawContact.reception) || resolvedPhone,
      emergency: resolvedEmergency,
      email: pickNonEmpty(isPlaceholderEmail, rawContact.email) || resolvedEmail,
      website: resolvedWebsite,
    },
  };
};

/**
 * Get All Hospitals with Real Doctor Counts
 * GET /api/v1/hospital/public/get-all
 * GET /api/v1/hospital/get-all
 */
export const getAllHospitals = async (req, res) => {
  try {
    const { search, city, emergency, status } = req.query;
    const isSuper = isSuperAdminUser(req.user);
    const filter = isSuper ? {} : { isActive: true };
    if (isSuper && status === "active") filter.isActive = true;
    if (isSuper && status === "suspended") filter.isActive = false;

    if (search && String(search).trim()) {
      const q = String(search).trim();
      filter.$or = [
        { name: { $regex: q, $options: "i" } },
        { "location.city": { $regex: q, $options: "i" } },
        { "location.address": { $regex: q, $options: "i" } },
        { departments: { $in: [new RegExp(q, "i")] } },
      ];
    }

    if (city && String(city).trim()) {
      filter["location.city"] = { $regex: `^${String(city).trim()}$`, $options: "i" };
    }

    if (emergency === "true" || emergency === "1") {
      filter.emergencyFacility = true;
    }

    const hospitals = await hospitalModel.find(filter).sort({ rating: -1, name: 1 }).lean();

    // Aggregate real active verified doctors and appointment/patient metrics grouped by hospitalId
    const hospitalIds = hospitals.map((h) => h._id);

    const [doctorCounts, availableDoctorCounts, appointmentStats] = await Promise.all([
      doctorModel.aggregate([
        {
          $match: {
            hospitalId: { $in: hospitalIds },
            isActive: true,
            verificationStatus: { $ne: "Rejected" },
          },
        },
        {
          $group: {
            _id: "$hospitalId",
            count: { $sum: 1 },
          },
        },
      ]),
      doctorModel.aggregate([
        {
          $match: {
            hospitalId: { $in: hospitalIds },
            isActive: true,
            available: true,
            verificationStatus: { $ne: "Rejected" },
          },
        },
        {
          $group: {
            _id: "$hospitalId",
            count: { $sum: 1 },
          },
        },
      ]),
      appointmentModel.aggregate([
        {
          $match: {
            hospitalId: { $in: hospitalIds },
          },
        },
        {
          $group: {
            _id: "$hospitalId",
            appointmentCount: { $sum: 1 },
            patientIds: { $addToSet: "$userId" },
          },
        },
      ]),
    ]);

    const totalCountMap = new Map();
    doctorCounts.forEach((d) => {
      if (d._id) totalCountMap.set(d._id.toString(), d.count);
    });

    const availCountMap = new Map();
    availableDoctorCounts.forEach((d) => {
      if (d._id) availCountMap.set(d._id.toString(), d.count);
    });

    const apptStatsMap = new Map();
    appointmentStats.forEach((a) => {
      if (a._id) {
        apptStatsMap.set(a._id.toString(), {
          appointmentCount: a.appointmentCount || 0,
          patientCount: Array.isArray(a.patientIds) ? a.patientIds.filter(Boolean).length : 0,
        });
      }
    });

    const enrichedHospitals = hospitals.map((h) => {
      const hid = h._id.toString();
      const docCount = totalCountMap.get(hid) || 0;
      const availCount = availCountMap.get(hid) || 0;
      const aStats = apptStatsMap.get(hid) || { appointmentCount: 0, patientCount: 0 };

      return {
        ...normalizeHospitalRecord(h),
        doctorCount: docCount,
        availableDoctorCount: availCount,
        appointmentCount: aStats.appointmentCount,
        patientCount: aStats.patientCount,
      };
    });

    return res.status(200).json({
      success: true,
      count: enrichedHospitals.length,
      totalCount: enrichedHospitals.length,
      hospitals: enrichedHospitals,
    });
  } catch (error) {
    console.error("[getAllHospitals] Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Get Hospital Details with Real Doctor Roster
 * GET /api/v1/hospital/public/get-details/:id
 * GET /api/v1/hospital/get-details/:id
 */
export const getHospitalDetails = async (req, res) => {
  try {
    const { id } = req.params;
    let hospital = null;

    if (mongoose.Types.ObjectId.isValid(id)) {
      hospital = await hospitalModel.findById(id).lean();
    }
    if (!hospital) {
      hospital = await hospitalModel.findOne({ slug: String(id).toLowerCase() }).lean();
    }

    if (!hospital) {
      return res.status(404).json({ success: false, message: "Hospital not found" });
    }

    // Fetch active verified doctors affiliated with this hospital
    const doctors = await doctorModel
      .find({
        hospitalId: hospital._id,
        isActive: true,
        verificationStatus: { $ne: "Rejected" },
      })
      .select("-password")
      .sort({ rating: -1, name: 1 })
      .lean();

    const availableDoctorCount = doctors.filter((d) => d.available).length;

    return res.status(200).json({
      success: true,
      hospital: {
        ...normalizeHospitalRecord(hospital),
        doctors,
        doctorCount: doctors.length,
        availableDoctorCount,
      },
    });
  } catch (error) {
    console.error("[getHospitalDetails] Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Compare Multiple Hospitals
 * GET /api/v1/hospital/compare?ids=id1,id2
 */
export const compareHospitals = async (req, res) => {
  try {
    const { ids } = req.query;
    if (!ids) {
      return res.status(400).json({ success: false, message: "Hospital IDs required" });
    }

    const idList = ids
      .split(",")
      .map((s) => s.trim())
      .filter((s) => mongoose.Types.ObjectId.isValid(s));

    const hospitals = await hospitalModel
      .find({ _id: { $in: idList } })
      .lean();

    const hospitalIds = hospitals.map((h) => h._id);

    const doctorCounts = await doctorModel.aggregate([
      {
        $match: {
          hospitalId: { $in: hospitalIds },
          isActive: true,
          verificationStatus: { $ne: "Rejected" },
        },
      },
      {
        $group: {
          _id: "$hospitalId",
          count: { $sum: 1 },
        },
      },
    ]);

    const countMap = new Map();
    doctorCounts.forEach((d) => {
      if (d._id) countMap.set(d._id.toString(), d.count);
    });

    const enriched = hospitals.map((h) => ({
      ...normalizeHospitalRecord(h),
      doctorCount: countMap.get(h._id.toString()) || 0,
    }));

    return res.status(200).json({
      success: true,
      count: enriched.length,
      hospitals: enriched,
    });
  } catch (error) {
    console.error("[compareHospitals] Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const toHospitalSlug = (name) =>
  String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

/**
 * Super Admin: Create Hospital + First Hospital Admin
 * POST /api/v1/hospital/create-with-admin
 */
export const createHospitalWithAdmin = async (req, res) => {
  try {
    const {
      name,
      address,
      city,
      state,
      pincode,
      mapsUrl,
      phone,
      emergencyPhone,
      email,
      website,
      logo,
      coverImage,
      about,
      departments,
      services,
      adminName,
      adminEmail,
      adminPassword,
    } = req.body || {};

    if (!name || !address || !city || !state || !pincode || !phone || !email) {
      return res.status(400).json({
        success: false,
        message: "Hospital name, address, city, state, pincode, phone, and email are required",
      });
    }
    if (!adminName || !adminEmail || !adminPassword || String(adminPassword).length < 6) {
      return res.status(400).json({
        success: false,
        message: "First hospital admin name, email, and password (min 6 chars) are required",
      });
    }

    const normalizedAdminEmail = String(adminEmail).trim().toLowerCase();
    const existingAdmin = await userModel.findOne({ email: normalizedAdminEmail });
    if (existingAdmin) {
      return res.status(409).json({
        success: false,
        message: "An account with this admin email already exists",
      });
    }

    let slug = toHospitalSlug(name);
    if (!slug) slug = `hospital-${Date.now()}`;
    const existingSlug = await hospitalModel.findOne({ slug });
    if (existingSlug) {
      slug = `${slug}-${Date.now().toString().slice(-4)}`;
    }

    const cleanPhone = String(phone).trim();
    const cleanEmergency = String(emergencyPhone || cleanPhone).trim();
    const cleanEmail = String(email).trim().toLowerCase();
    const cleanAddress = String(address).trim();

    const hospital = await hospitalModel.create({
      name: String(name).trim(),
      slug,
      logo: logo || "",
      coverImage: coverImage || "",
      about: about ? String(about).trim() : "",
      address: cleanAddress,
      phone: cleanPhone,
      emergencyPhone: cleanEmergency,
      email: cleanEmail,
      website: website ? String(website).trim() : "",
      location: {
        address: cleanAddress,
        city: String(city).trim(),
        state: String(state).trim(),
        pincode: String(pincode).trim(),
        mapsUrl: mapsUrl ? String(mapsUrl).trim() : "",
      },
      contact: {
        phone: cleanPhone,
        reception: cleanPhone,
        emergency: cleanEmergency,
        email: cleanEmail,
        website: website ? String(website).trim() : "",
      },
      departments: Array.isArray(departments) ? departments : [],
      services: Array.isArray(services) ? services : [],
      isActive: true,
    });

    const hashedPassword = await bcrypt.hash(String(adminPassword), 10);
    const adminUser = await userModel.create({
      name: String(adminName).trim(),
      email: normalizedAdminEmail,
      password: hashedPassword,
      phone: cleanPhone,
      designation: "Hospital Operations Administrator",
      role: "hospital_admin",
      isAdmin: true,
      isActive: true,
      hospitalId: hospital._id,
      hospitalName: hospital.name,
      permissions: [
        "dashboard",
        "reports",
        "hospitals",
        "settings",
        "doctors",
        "patients",
        "appointments",
        "notifications",
        "reviews",
        "gallery",
        "subscriptions",
        "support",
        "audit_logs",
        "system_health",
      ],
      mustChangePassword: false,
      provisionedBy: req.user?.id || undefined,
    });

    const adminSafe = adminUser.toObject();
    delete adminSafe.password;

    return res.status(201).json({
      success: true,
      message: "Hospital and first administrator created successfully",
      hospital: normalizeHospitalRecord(hospital),
      admin: adminSafe,
    });
  } catch (error) {
    console.error("[createHospitalWithAdmin] Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Super Admin: Update Hospital
 * PATCH /api/v1/hospital/:id
 */
export const updateHospital = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid hospital ID" });
    }
    const hospital = await hospitalModel.findById(id);
    if (!hospital) {
      return res.status(404).json({ success: false, message: "Hospital not found" });
    }

    const body = req.body || {};
    const prevName = hospital.name;
    if (body.name !== undefined) hospital.name = String(body.name).trim();
    if (body.about !== undefined) hospital.about = String(body.about).trim();
    if (body.logo !== undefined) hospital.logo = body.logo;
    if (body.coverImage !== undefined) hospital.coverImage = body.coverImage;
    if (Array.isArray(body.departments)) hospital.departments = body.departments;
    if (Array.isArray(body.services)) hospital.services = body.services;

    const cleanAddress = body.address !== undefined ? String(body.address).trim() : hospital.address;
    const cleanPhone = body.phone !== undefined ? String(body.phone).trim() : hospital.phone;
    const cleanEmail = body.email !== undefined ? String(body.email).trim().toLowerCase() : hospital.email;
    const cleanWebsite = body.website !== undefined ? String(body.website).trim() : hospital.website;

    hospital.address = cleanAddress;
    hospital.phone = cleanPhone;
    hospital.email = cleanEmail;
    hospital.website = cleanWebsite;
    hospital.location = {
      ...(hospital.location?.toObject ? hospital.location.toObject() : hospital.location || {}),
      address: cleanAddress,
      city: body.city !== undefined ? String(body.city).trim() : hospital.location?.city || "",
      state: body.state !== undefined ? String(body.state).trim() : hospital.location?.state || "",
      pincode: body.pincode !== undefined ? String(body.pincode).trim() : hospital.location?.pincode || "",
      mapsUrl: body.mapsUrl !== undefined ? String(body.mapsUrl).trim() : hospital.location?.mapsUrl || "",
    };
    hospital.contact = {
      ...(hospital.contact?.toObject ? hospital.contact.toObject() : hospital.contact || {}),
      phone: cleanPhone,
      reception: cleanPhone,
      email: cleanEmail,
      website: cleanWebsite,
    };

    await hospital.save();

    if (hospital.name && hospital.name !== prevName) {
      await Promise.all([
        doctorModel.updateMany({ hospitalId: hospital._id }, { $set: { hospitalName: hospital.name } }),
        userModel.updateMany({ hospitalId: hospital._id }, { $set: { hospitalName: hospital.name } }),
        appointmentModel.updateMany({ hospitalId: hospital._id }, { $set: { hospitalName: hospital.name } }),
      ]);
    }

    return res.status(200).json({
      success: true,
      message: "Hospital updated successfully",
      hospital: normalizeHospitalRecord(hospital),
    });
  } catch (error) {
    console.error("[updateHospital] Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Super Admin: Toggle Hospital Active/Suspended Status
 * PATCH /api/v1/hospital/:id/status
 */
export const updateHospitalStatus = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid hospital ID" });
    }
    const { isActive } = req.body || {};
    const hospital = await hospitalModel.findByIdAndUpdate(
      id,
      { $set: { isActive: Boolean(isActive) } },
      { new: true }
    );
    if (!hospital) {
      return res.status(404).json({ success: false, message: "Hospital not found" });
    }
    return res.status(200).json({
      success: true,
      message: `Hospital ${hospital.isActive ? "activated" : "suspended"}`,
      hospital: normalizeHospitalRecord(hospital),
    });
  } catch (error) {
    console.error("[updateHospitalStatus] Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Super Admin: Delete Hospital (only if no doctors or appointments reference it)
 * DELETE /api/v1/hospital/:id
 */
export const deleteHospital = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid hospital ID" });
    }
    const hospital = await hospitalModel.findById(id);
    if (!hospital) {
      return res.status(404).json({ success: false, message: "Hospital not found" });
    }

    const [docCount, apptCount] = await Promise.all([
      doctorModel.countDocuments({ hospitalId: hospital._id }),
      appointmentModel.countDocuments({ hospitalId: hospital._id }),
    ]);

    if (docCount > 0 || apptCount > 0) {
      return res.status(409).json({
        success: false,
        message: "Cannot delete a hospital with existing doctors or appointments. Suspend it instead.",
      });
    }

    await userModel.deleteMany({
      hospitalId: hospital._id,
      role: { $in: ["hospital_admin", "Hospital Admin", "hospital-admin"] },
    });
    await hospitalModel.deleteOne({ _id: hospital._id });

    return res.status(200).json({
      success: true,
      message: "Hospital deleted successfully",
    });
  } catch (error) {
    console.error("[deleteHospital] Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
