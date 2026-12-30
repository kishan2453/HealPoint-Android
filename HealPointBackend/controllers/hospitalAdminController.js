import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import hospitalModel from "../models/hospitalModel.js";
import doctorModel from "../models/doctorModel.js";
import appointmentModel from "../models/appointmentModel.js";
import userModel from "../models/userModel.js";
import galleryModel from "../models/galleryModel.js";
import reviewModel from "../models/reviewModel.js";
import auditLogModel from "../models/auditLogModel.js";
import notificationModel from "../models/notificationModel.js";
import { isSuperAdminUser, isHospitalAdminUser } from "../middlewares/authMiddlewares.js";
import { broadcastAppointmentSync, dispatchNotification } from "../services/socketService.js";
import { normalizeHospitalRecord } from "./hospitalController.js";
import {
  sanitizeDoctorRecord,
  sanitizePatientRecord,
  sanitizeAppointmentRecord,
  sanitizeReviewRecord,
} from "../helpers/payloadSanitizer.js";

const normalizeAppointmentStatusValue = (value) => {
  const s = String(value || "").trim().toLowerCase();
  if (!s) return "";
  if (["cancelled", "canceled"].includes(s)) return "cancel";
  if (["rejected", "reject"].includes(s)) return "rejected";
  return s;
};

const normalizeDDMMYYYYInput = (value) => {
  const raw = String(value || "").trim().split("T")[0];
  const parts = raw.split(/[-/]/);
  if (parts.length !== 3) return raw;
  return parts[0].length === 4
    ? `${parts[2].padStart(2, "0")}-${parts[1].padStart(2, "0")}-${parts[0]}`
    : `${parts[0].padStart(2, "0")}-${parts[1].padStart(2, "0")}-${parts[2]}`;
};

const attachNormalizedHospitalToAppointment = (apt, fallbackHospital = null) => {
  const plain = typeof apt.toObject === "function" ? apt.toObject() : { ...apt };
  const rawHosp =
    plain.hospitalId && typeof plain.hospitalId === "object"
      ? normalizeHospitalRecord(plain.hospitalId)
      : fallbackHospital
      ? normalizeHospitalRecord(fallbackHospital)
      : null;
  const hospName = rawHosp?.name || plain.hospitalName || "";
  const hospPhone =
    rawHosp?.phone ||
    rawHosp?.contact?.reception ||
    rawHosp?.contact?.phone ||
    rawHosp?.contact?.emergency ||
    rawHosp?.emergencyPhone ||
    "";
  return {
    ...plain,
    hospitalId: rawHosp || plain.hospitalId,
    hospitalName: hospName,
    hospitalPhone: hospPhone,
  };
};

const JWT_SECRET =
  process.env.JWT_SECRET || "healpoint_dev_secret_jwt_key_2026";

// Helpers
export const toObjectId = (id) => {
  if (!id) return null;
  if (id instanceof mongoose.Types.ObjectId) return id;
  try {
    return new mongoose.Types.ObjectId(String(id));
  } catch {
    return null;
  }
};

export const resolveHospitalId = async (req) => {
  if (!req?.user) return null;
  if (isSuperAdminUser(req.user)) {
    if (req.query?.hospitalId) return toObjectId(req.query.hospitalId);
    if (req.body?.hospitalId) return toObjectId(req.body.hospitalId);
    if (req.user.hospitalId) return toObjectId(req.user.hospitalId);
    if (mongoose.connection.readyState === 1) {
      const first = await hospitalModel.findOne({});
      return first?._id ? toObjectId(first._id) : null;
    }
    return null;
  }
  if (req.hospitalId) return toObjectId(req.hospitalId);
  if (req.user.id && mongoose.connection.readyState === 1) {
    const user = await userModel.findById(req.user.id).select("hospitalId role isActive");
    if (user?.isActive === false) return null;
    if (user?.hospitalId) return toObjectId(user.hospitalId);
  }
  if (req.user.hospitalId) return toObjectId(req.user.hospitalId);
  return null;
};

export const parseSlotDate = (str) => {
  if (!str) return null;
  const match = String(str).trim().match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (match) {
    const day = parseInt(match[1], 10);
    const month = parseInt(match[2], 10) - 1;
    const year = parseInt(match[3], 10);
    return new Date(year, month, day);
  }
  const isoMatch = String(str).trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    return new Date(parseInt(isoMatch[1], 10), parseInt(isoMatch[2], 10) - 1, parseInt(isoMatch[3], 10));
  }
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
};

export const isSameDay = (d1, d2) => {
  if (!d1 || !d2) return false;
  return (
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()
  );
};

export const getISTTodayMid = () => {
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
};

export const hospitalAdminLogin = async (req, res) => {
  try {
    const { hospital: rawHospital, hospitalId: rawHospitalId, email, password } = req.body || {};
    const hospital = rawHospital || rawHospitalId;
    if (!hospital || !email || !password) {
      return res.status(400).json({
        success: false,
        message: "Hospital ID/name, email and password are required",
      });
    }

    const trimmedHospital = String(hospital).trim();
    const query = /^[a-f\d]{24}$/i.test(trimmedHospital)
      ? { _id: trimmedHospital }
      : {
          $or: [
            {
              name: new RegExp(
                `^${trimmedHospital.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
                "i",
              ),
            },
            { slug: trimmedHospital.toLowerCase() },
          ],
        };

    const hospitalDoc = await hospitalModel.findOne(query);
    if (!hospitalDoc) {
      return res
        .status(404)
        .json({ success: false, message: "Hospital not found" });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    // Strictly match ONLY a Hospital Admin permanently assigned to THIS hospitalDoc._id
    const admin = await userModel.findOne({
      email: normalizedEmail,
      isAdmin: true,
      hospitalId: hospitalDoc._id,
      role: { $in: ["hospital_admin", "Hospital Admin", "hospital-admin", "admin", "Admin"] },
    });

    if (admin && admin.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Account has been deactivated. Please contact Super Administrator.",
      });
    }

    if (!admin) {
      // Distinguish wrong hospital vs wrong account without leaking tenant details
      return res.status(401).json({
        success: false,
        message: "Invalid credentials or administrator is not assigned to this hospital",
      });
    }

    let isMatch = false;
    if (admin.password) {
      isMatch = await bcrypt
        .compare(String(password), admin.password)
        .catch(() => false);
    }

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    const now = new Date();
    const updatedAdmin = await userModel
      .findByIdAndUpdate(
        admin._id,
        {
          $set: { lastLoginAt: now },
          $push: {
            loginHistory: {
              $each: [
                {
                  loggedInAt: now,
                  ip: req.ip || "",
                  userAgent: String(req.headers["user-agent"] || "").slice(0, 160),
                  portal: "hospital_admin",
                },
              ],
              $position: 0,
              $slice: 20,
            },
          },
        },
        { new: true }
      )
      .select("-password");

    const token = jwt.sign(
      {
        id: admin._id,
        role: admin.role,
        isAdmin: true,
        hospitalId: hospitalDoc._id,
      },
      JWT_SECRET,
      { expiresIn: "7d" },
    );

    const adminData = (updatedAdmin || admin).toObject
      ? (updatedAdmin || admin).toObject()
      : { ...(updatedAdmin || admin) };
    delete adminData.password;

    await auditLogModel.create({
      hospitalId: hospitalDoc._id,
      action: "hospital_admin_login",
      category: "security",
      severity: "info",
      actor: { role: "Hospital Admin", name: admin.name, email: admin.email },
      resourceType: "User",
      resourceId: admin._id,
      title: "Hospital Admin Signed In",
      description: `${admin.name} signed in to ${hospitalDoc.name}.`,
      status: "success",
    }).catch(() => {});

    const normalizedHosp = normalizeHospitalRecord(
      hospitalDoc.toObject ? hospitalDoc.toObject() : hospitalDoc
    );

    res.status(200).json({
      success: true,
      token,
      mustChangePassword: Boolean(adminData.mustChangePassword),
      admin: adminData,
      hospital: {
        id: normalizedHosp._id,
        _id: normalizedHosp._id,
        name: normalizedHosp.name,
        slug: normalizedHosp.slug,
        phone: normalizedHosp.phone,
        emergencyPhone: normalizedHosp.emergencyPhone,
        email: normalizedHosp.email,
        address: normalizedHosp.location?.address || normalizedHosp.address,
        contact: normalizedHosp.contact,
        location: normalizedHosp.location,
        departments: normalizedHosp.departments,
        isActive: normalizedHosp.isActive,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const changeHospitalAdminPassword = async (req, res) => {
  try {
    const adminId = req.user?.id || req.user?._id;
    if (!adminId) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }
    const { currentPassword, oldPassword, newPassword } = req.body || {};
    const existingPwd = currentPassword || oldPassword;
    if (!existingPwd || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "Current password and new password are required",
      });
    }
    const strongRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
    if (!strongRegex.test(String(newPassword))) {
      return res.status(400).json({
        success: false,
        message: "New password must be at least 8 characters and include uppercase, lowercase, number, and symbol",
      });
    }
    if (String(existingPwd) === String(newPassword)) {
      return res.status(400).json({
        success: false,
        message: "New password must be different from your current password",
      });
    }

    const admin = await userModel.findById(adminId);
    if (!admin) {
      return res.status(404).json({ success: false, message: "Administrator account not found" });
    }
    if (admin.isActive === false) {
      return res.status(403).json({ success: false, message: "Account has been deactivated" });
    }

    const isMatch = await bcrypt.compare(String(existingPwd), admin.password).catch(() => false);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: "Current password is incorrect" });
    }

    admin.password = await bcrypt.hash(String(newPassword), 10);
    admin.mustChangePassword = false;
    admin.passwordChangedAt = new Date();
    await admin.save();

    await auditLogModel.create({
      hospitalId: admin.hospitalId || null,
      action: "hospital_admin_password_changed",
      category: "security",
      severity: "info",
      actor: { role: "Hospital Admin", name: admin.name, email: admin.email },
      resourceType: "User",
      resourceId: admin._id,
      title: "Hospital Admin Password Changed",
      description: `${admin.name} updated their portal password.`,
      status: "success",
    }).catch(() => {});

    return res.status(200).json({
      success: true,
      message: "Password updated successfully",
      mustChangePassword: false,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getDashboard = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    if (!hospitalId) {
      return res
        .status(403)
        .json({ success: false, message: "Forbidden: No hospital associated with this administrator" });
    }

    const rawHospital = await hospitalModel.findById(hospitalId);
    if (!rawHospital) {
      return res
        .status(404)
        .json({ success: false, message: "Hospital not found" });
    }
    const hospital = normalizeHospitalRecord(rawHospital);

    // Scoped doctors
    const rawDoctors = await doctorModel.find({ hospitalId }).select("-password");
    const doctors = rawDoctors.map((d) => sanitizeDoctorRecord(d));
    const doctorIds = doctors.map((d) => d._id);

    // Scoped appointments populated
    const rawAppointments = await appointmentModel
      .find({ hospitalId })
      .populate("doctorId", "name speciality department image fees available onlineStatus")
      .populate("hospitalId", "name phone emergencyPhone email address contact location logo")
      .populate("userId", "name phone email gender")
      .sort({ createdAt: -1 });
    const appointments = rawAppointments.map((a) =>
      sanitizeAppointmentRecord(attachNormalizedHospitalToAppointment(a, hospital))
    );

    // Distinct patients belonging to this hospital via appointment bookings
    const patientUserIds = [
      ...new Set(
        appointments
          .map((a) => a.userId?._id?.toString() || a.userId?.toString())
          .filter(Boolean)
      ),
    ];
    const rawPatients = await userModel
      .find({ _id: { $in: patientUserIds.map((id) => toObjectId(id)) } })
      .select("-password -loginHistory -familyMembers");
    const patients = rawPatients.map((p) => sanitizePatientRecord(p));

    // Scoped reviews
    const rawReviews = await reviewModel
      .find({
        $or: [{ hospitalId }, { doctorId: { $in: doctorIds } }],
      })
      .populate("doctorId", "name speciality department image")
      .populate("userId", "name phone email image")
      .sort({ createdAt: -1 })
      .lean();

    // Populate patientId on reviews if populated as patientId instead of userId
    for (const r of rawReviews) {
      if (r.patientId && !r.userId) {
        const pat = await userModel.findById(r.patientId).select("name email phone").lean();
        if (pat) r.patientId = pat;
      }
    }
    const reviews = rawReviews.map((r) => sanitizeReviewRecord(r));

    // Departments mapped with doctor count
    const rawDepartments = hospital.departments || [];
    const departments = rawDepartments.map((d, index) => {
      const deptName = typeof d === "string" ? d : d.name;
      const count = doctors.filter(
        (doc) => doc.department === deptName || doc.speciality === deptName
      ).length;
      return {
        id: String(index + 1),
        _id: String(index + 1),
        name: deptName,
        isActive: true,
        doctorCount: count,
      };
    });

    // Recent notifications (strictly hospital isolated)
    const rawNotifications = await notificationModel
      .find({ hospitalId })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    const notifications = rawNotifications.map((n) => ({
      ...n,
      read: Boolean(n.read),
      isRead: Boolean(n.read || n.isRead),
    }));

    // Metrics calculation
    const now = getISTTodayMid();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    let todayCount = 0;
    let upcomingCount = 0;
    let completedCount = 0;
    let pendingCount = 0;
    let confirmedCount = 0;
    let cancelledCount = 0;
    let realizedRevenue = 0;
    let pendingRevenue = 0;
    let refundedRevenue = 0;

    for (const a of appointments) {
      const parsedDate = parseSlotDate(a.slotDate);
      const isPaid =
        (a.payment === true ||
          a.paymentStatus === "paid" ||
          a.paymentStatus === "SUCCESS") &&
        a.paymentStatus !== "REFUNDED" &&
        a.paymentStatus !== "refunded" &&
        a.paymentStatus !== "FAILED" &&
        a.paymentStatus !== "CANCELLED";
      const isRefunded =
        a.paymentStatus === "REFUNDED" || a.paymentStatus === "refunded";
      const amt = Number(a.amount) || Number(a.billing?.totalAmount) || 0;

      if (isRefunded) {
        refundedRevenue += amt;
      } else if (isPaid) {
        realizedRevenue += amt;
      } else if (!["cancel", "cancelled", "rejected", "missed"].includes(a.status)) {
        pendingRevenue += amt;
      }

      const st = String(a.status || "pending").trim().toLowerCase();
      if (st === "completed") {
        completedCount++;
      } else if (st === "pending") {
        pendingCount++;
      } else if (st === "confirmed" || st === "rescheduled") {
        confirmedCount++;
      } else if (["cancel", "cancelled", "missed", "rejected"].includes(st)) {
        cancelledCount++;
      }

      if (parsedDate) {
        if (isSameDay(parsedDate, now)) {
          todayCount++;
        } else if (
          parsedDate > endOfToday &&
          ["pending", "confirmed", "scheduled", "rescheduled"].includes(st)
        ) {
          upcomingCount++;
        }
      }
    }

    const availableDoctors = doctors.filter(
      (d) => d.available && d.isActive !== false
    ).length;
    const pendingVerification = doctors.filter(
      (d) => d.verificationStatus && d.verificationStatus !== "Verified"
    ).length;

    // Analytics Trends (daily, weekly, monthly)
    const daily = [];
    for (let i = 6; i >= 0; i--) {
      const targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const label = targetDate.toLocaleDateString("en-IN", {
        weekday: "short",
        day: "numeric",
        month: "short",
      });
      let count = 0;
      let rev = 0;
      for (const a of appointments) {
        const pd = parseSlotDate(a.slotDate);
        if (pd && isSameDay(pd, targetDate)) {
          count++;
          if (a.payment === true || a.paymentStatus === "paid" || a.paymentStatus === "SUCCESS") {
            rev += Number(a.amount) || Number(a.billing?.totalAmount) || 0;
          }
        }
      }
      daily.push({ label, count, revenue: rev });
    }

    const weekly = [];
    for (let i = 3; i >= 0; i--) {
      const wEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i * 7, 23, 59, 59, 999);
      const wStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (i + 1) * 7 + 1, 0, 0, 0, 0);
      const label = `Week ${4 - i}`;
      let count = 0;
      let rev = 0;
      for (const a of appointments) {
        const pd = parseSlotDate(a.slotDate);
        if (pd && pd >= wStart && pd <= wEnd) {
          count++;
          if (a.payment === true || a.paymentStatus === "paid" || a.paymentStatus === "SUCCESS") {
            rev += Number(a.amount) || Number(a.billing?.totalAmount) || 0;
          }
        }
      }
      weekly.push({ label, count, revenue: rev });
    }

    const monthly = [];
    for (let i = 5; i >= 0; i--) {
      const mDate = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const label = mDate.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
      const mYear = mDate.getFullYear();
      const mMonth = mDate.getMonth();
      let count = 0;
      let rev = 0;
      for (const a of appointments) {
        const pd = parseSlotDate(a.slotDate);
        if (pd && pd.getFullYear() === mYear && pd.getMonth() === mMonth) {
          count++;
          if (a.payment === true || a.paymentStatus === "paid" || a.paymentStatus === "SUCCESS") {
            rev += Number(a.amount) || Number(a.billing?.totalAmount) || 0;
          }
        }
      }
      monthly.push({ label, count, revenue: rev, value: rev });
    }

    res.status(200).json({
      success: true,
      hospital,
      doctors,
      patients,
      appointments,
      recentAppointments: appointments.slice(0, 10),
      reviews,
      departments,
      notifications,
      dashboard: {
        totals: {
          doctors: doctors.length,
          availableDoctors,
          patients: patients.length,
          appointments: appointments.length,
          total: appointments.length,
          today: todayCount,
          upcoming: upcomingCount,
          completed: completedCount,
          pending: pendingCount,
          confirmed: confirmedCount,
          cancelled: cancelledCount,
          departments: rawDepartments.length,
          revenue: realizedRevenue,
          pendingRevenue,
          pendingVerification,
        },
        trends: {
          daily,
          weekly,
          monthly,
        },
        monthly,
      },
      stats: {
        totalDoctors: doctors.length,
        totalAppointments: appointments.length,
        totalPatients: patients.length,
        todayAppointments: todayCount,
        upcomingAppointments: upcomingCount,
        pendingAppointments: pendingCount,
        confirmedAppointments: confirmedCount,
        completedAppointments: completedCount,
        cancelledAppointments: cancelledCount,
        totalRevenue: realizedRevenue,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalSchedulingOverview = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    if (!hospitalId) {
      return res.status(403).json({ success: false, message: "Forbidden: No hospital associated with this administrator" });
    }

    const hospital = await hospitalModel.findById(hospitalId);
    const { search, department, scheduleStatus, availableToday, onLeave } = req.query || {};

    const doctors = await doctorModel.find({ hospitalId });

    const now = new Date();
    const todayDayName = now.toLocaleDateString("en-US", { weekday: "long" });
    const todayShort = todayDayName.slice(0, 3).toLowerCase();
    const todayStr = `${String(now.getDate()).padStart(2, "0")}-${String(now.getMonth() + 1).padStart(2, "0")}-${now.getFullYear()}`;

    // Get today's appointments for this hospital to calculate booked slots
    const todayAppointments = await appointmentModel.find({
      hospitalId,
      status: { $ne: "cancel" },
    });

    const doctorTodayApptCounts = {};
    for (const a of todayAppointments) {
      const pd = parseSlotDate(a.slotDate);
      if (pd && isSameDay(pd, now)) {
        const docId = a.doctorId?.toString();
        if (docId) {
          doctorTodayApptCounts[docId] = (doctorTodayApptCounts[docId] || 0) + 1;
        }
      }
    }

    const processedDoctors = doctors.map((doc) => {
      const docObj = doc.toObject ? doc.toObject() : { ...doc };
      const weekly = docObj.weeklySchedule || [];
      const todayWeekly = weekly.find((w) => w.day?.toLowerCase().startsWith(todayShort));
      const hasConfiguredSchedule = weekly.some((w) => w.enabled);
      const isOnLeave = Boolean(
        docObj.blockedSlots?.some(
          (b) => b.date === todayStr || b.date === todayStr.replace(/^0/, "")
        )
      );
      const isAvailableToday = Boolean(
        docObj.available !== false &&
        docObj.isActive !== false &&
        todayWeekly?.enabled &&
        !isOnLeave
      );

      let computedStatus = "active";
      if (docObj.available === false || docObj.isActive === false) {
        computedStatus = "paused";
      } else if (isOnLeave) {
        computedStatus = "on_leave";
      } else if (!hasConfiguredSchedule) {
        computedStatus = "not_configured";
      }

      const bookedSlotsCount = doctorTodayApptCounts[doc._id.toString()] || 0;
      // Default standard capacity if weekly OPD schedule is active
      const totalOpdCapacity = isAvailableToday
        ? Math.max(bookedSlotsCount, docObj.timeSlots?.filter((t) => t.isAvailable)?.length || 8)
        : 0;
      const availableSlotsCount = Math.max(0, totalOpdCapacity - bookedSlotsCount);

      let nextAvailableTime = "Check Schedule";
      if (isAvailableToday && todayWeekly) {
        nextAvailableTime = `Today at ${todayWeekly.startTime}`;
      } else if (hasConfiguredSchedule) {
        const nextDay = weekly.find((w) => w.enabled);
        if (nextDay) {
          nextAvailableTime = `${nextDay.day.slice(0, 3)}, ${nextDay.startTime}`;
        }
      }

      docObj.scheduleStatus = computedStatus;
      docObj.todayAvailability = {
        isAvailableToday,
        isOnLeave,
        workingHours:
          isAvailableToday && todayWeekly
            ? `${todayWeekly.startTime} - ${todayWeekly.endTime}`
            : isOnLeave
            ? "On Leave Today"
            : "Off Duty Today",
        availableSlotsCount,
        bookedSlotsCount,
      };
      docObj.nextAvailableTime = nextAvailableTime;

      return docObj;
    });

    // Compute hospital-wide stats
    const stats = {
      totalDoctors: doctors.length,
      activeSchedules: processedDoctors.filter((d) => d.scheduleStatus === "active").length,
      noScheduleDoctors: processedDoctors.filter((d) => d.scheduleStatus === "not_configured").length,
      availableToday: processedDoctors.filter((d) => d.todayAvailability.isAvailableToday).length,
      doctorsOnLeave: processedDoctors.filter((d) => d.todayAvailability.isOnLeave).length,
      todayAvailableSlots: processedDoctors.reduce(
        (sum, d) => sum + d.todayAvailability.availableSlotsCount,
        0
      ),
      todayBookedSlots: processedDoctors.reduce(
        (sum, d) => sum + d.todayAvailability.bookedSlotsCount,
        0
      ),
    };

    // Filter doctors for the returned response based on query params
    let filtered = processedDoctors;
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(
        (d) =>
          (d.name || "").toLowerCase().includes(q) ||
          (d.speciality || "").toLowerCase().includes(q) ||
          (d.specialization || "").toLowerCase().includes(q) ||
          (d.department || "").toLowerCase().includes(q)
      );
    }
    if (department && department !== "all") {
      const deptLower = department.toLowerCase();
      filtered = filtered.filter(
        (d) =>
          (d.department || "").toLowerCase() === deptLower ||
          (d.speciality || "").toLowerCase() === deptLower
      );
    }
    if (scheduleStatus && scheduleStatus !== "all") {
      filtered = filtered.filter((d) => d.scheduleStatus === scheduleStatus);
    }
    if (availableToday === "true") {
      filtered = filtered.filter((d) => d.todayAvailability.isAvailableToday);
    }
    if (onLeave === "true") {
      filtered = filtered.filter((d) => d.todayAvailability.isOnLeave);
    }

    res.status(200).json({
      success: true,
      hospitalName: hospital?.name || "Hospital Facility",
      todayStr,
      todayDayName,
      stats,
      count: filtered.length,
      doctors: filtered,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalDoctorAvailability = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const doctor = await doctorModel.findOne({ _id: id, hospitalId });
    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found in your hospital facility",
      });
    }

    const { available, weeklySchedule, availabilitySchedule } = req.body || {};
    if (typeof available === "boolean") doctor.available = available;
    if (Array.isArray(weeklySchedule)) doctor.weeklySchedule = weeklySchedule;
    if (typeof availabilitySchedule === "string") doctor.about = doctor.about; // preserve

    await doctor.save();
    res.status(200).json({
      success: true,
      message: "Doctor availability updated successfully",
      doctor,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const checkDoctorScheduleConflicts = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const doctor = await doctorModel.findOne({ _id: id, hospitalId });
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found" });
    }

    // Check future appointments that fall on disabled days
    const { weeklySchedule = [] } = req.body || {};
    const disabledDays = weeklySchedule
      .filter((s) => !s.enabled)
      .map((s) => s.day?.toLowerCase().slice(0, 3));

    const futureAppts = await appointmentModel.find({
      doctorId: id,
      hospitalId,
      status: { $in: ["pending", "confirmed", "scheduled"] },
    });

    const conflicts = [];
    const now = new Date();
    for (const a of futureAppts) {
      const pd = parseSlotDate(a.slotDate);
      if (pd && pd >= now) {
        const apptDay = pd.toLocaleDateString("en-US", { weekday: "short" }).toLowerCase();
        if (disabledDays.includes(apptDay)) {
          conflicts.push({
            appointmentId: a.appointmentId || a._id,
            patientName: a.patientName || a.userId?.name || "Patient",
            slotDate: a.slotDate,
            slotTime: a.slotTime,
            reason: `Doctor is set to OFF on ${apptDay.toUpperCase()}`,
          });
        }
      }
    }

    res.status(200).json({
      success: true,
      hasConflicts: conflicts.length > 0,
      conflicts,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const saveDoctorSchedule = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const doctor = await doctorModel.findOne({ _id: id, hospitalId });
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found" });
    }

    const {
      available,
      weeklySchedule,
      availabilitySchedule,
      slotDurationMinutes,
    } = req.body || {};

    if (typeof available === "boolean") doctor.available = available;
    if (Array.isArray(weeklySchedule)) doctor.weeklySchedule = weeklySchedule;
    if (slotDurationMinutes) doctor.slotDurationMinutes = Number(slotDurationMinutes);

    await doctor.save();
    res.status(200).json({
      success: true,
      message: "Weekly schedule successfully saved",
      doctor,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getDoctorCalendar = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const doctor = await doctorModel.findOne({ _id: id, hospitalId });
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found" });
    }

    const { month, year } = req.query || {};
    const targetMonth = month ? Number(month) : new Date().getMonth() + 1;
    const targetYear = year ? Number(year) : new Date().getFullYear();

    const appointments = await appointmentModel
      .find({ doctorId: id, hospitalId })
      .populate("userId", "name phone email")
      .sort({ createdAt: -1 });

    const monthAppointments = appointments.filter((a) => {
      const pd = parseSlotDate(a.slotDate);
      return pd && pd.getMonth() + 1 === targetMonth && pd.getFullYear() === targetYear;
    });

    const daysSummary = [];
    const daysInMonth = new Date(targetYear, targetMonth, 0).getDate();
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(targetYear, targetMonth - 1, day);
      const dateStr = `${String(day).padStart(2, "0")}-${String(targetMonth).padStart(2, "0")}-${targetYear}`;
      const dayAppts = monthAppointments.filter((a) => {
        const pd = parseSlotDate(a.slotDate);
        return pd && isSameDay(pd, d);
      });
      daysSummary.push({
        date: dateStr,
        dayNumber: day,
        totalAppointments: dayAppts.length,
        isAvailable: doctor.available,
      });
    }

    res.status(200).json({
      success: true,
      doctor,
      appointments: monthAppointments,
      daysSummary,
      leaves: doctor.blockedSlots || [],
      dateOverrides: [],
      holidays: [],
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const addDoctorLeave = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const doctor = await doctorModel.findOne({ _id: id, hospitalId });
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found" });
    }

    const { date, reason = "On Leave" } = req.body || {};
    if (!date) {
      return res.status(400).json({ success: false, message: "Leave date is required" });
    }

    doctor.blockedSlots = doctor.blockedSlots || [];
    doctor.blockedSlots.push({ date, reason, slotTime: "All Day" });
    await doctor.save();

    res.status(200).json({
      success: true,
      message: "Leave registered successfully",
      leaves: doctor.blockedSlots,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteDoctorLeave = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id, leaveId } = req.params;
    const doctor = await doctorModel.findOne({ _id: id, hospitalId });
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found" });
    }

    doctor.blockedSlots = (doctor.blockedSlots || []).filter(
      (b) => b._id?.toString() !== leaveId && b.date !== leaveId
    );
    await doctor.save();

    res.status(200).json({
      success: true,
      message: "Leave removed successfully",
      leaves: doctor.blockedSlots,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalAppointments = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    if (!hospitalId) {
      return res.status(403).json({ success: false, message: "Forbidden: No hospital associated with this administrator" });
    }

    const {
      status,
      paymentStatus,
      doctorId,
      department,
      dateFilter,
      startDate,
      endDate,
      sortBy = "newest",
      limit = 50,
      page = 1,
      search,
    } = req.query || {};

    const baseFilter = { hospitalId };
    const allAppointments = await appointmentModel
      .find(baseFilter)
      .populate("doctorId", "name speciality department image fees")
      .populate("hospitalId", "name phone emergencyPhone email address contact location logo")
      .populate("userId", "name email phone gender")
      .sort({ createdAt: -1 });

    const now = getISTTodayMid();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    // Compute stats across all hospital appointments
    let todayCount = 0;
    let arrivalsToday = 0;
    let upcomingCount = 0;
    let completedCount = 0;
    let pendingCount = 0;
    let confirmedCount = 0;
    let cancelledCount = 0;
    let totalRevenue = 0;
    let paidCount = 0;
    let unpaidCount = 0;

    for (const a of allAppointments) {
      const pd = parseSlotDate(a.slotDate);
      const isPaid =
        a.payment === true ||
        a.paymentStatus === "paid" ||
        a.paymentStatus === "SUCCESS";
      const amt = Number(a.amount) || Number(a.billing?.totalAmount) || 0;

      if (isPaid) {
        totalRevenue += amt;
        paidCount++;
      } else {
        unpaidCount++;
      }

      const st = String(a.status || "pending").trim().toLowerCase();
      if (st === "completed") completedCount++;
      else if (st === "pending") pendingCount++;
      else if (st === "confirmed" || st === "rescheduled") confirmedCount++;
      else if (["cancel", "cancelled", "missed", "rejected"].includes(st)) cancelledCount++;

      if (pd) {
        if (isSameDay(pd, now)) {
          todayCount++;
          if (a.checkedIn || a.queueStatus === "waiting" || a.queueStatus === "in_consultation") {
            arrivalsToday++;
          }
        } else if (
          pd > endOfToday &&
          ["pending", "confirmed", "scheduled", "rescheduled"].includes(st)
        ) {
          upcomingCount++;
        }
      }
    }

    const stats = {
      total: allAppointments.length,
      today: todayCount,
      arrivalsToday,
      upcoming: upcomingCount,
      completed: completedCount,
      pending: pendingCount,
      confirmed: confirmedCount,
      cancelled: cancelledCount,
      totalRevenue,
      paid: paidCount,
      unpaid: unpaidCount,
    };

    // Filter appointments according to request params
    let filtered = allAppointments;

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter((a) => {
        const pName = (a.patientName || a.userId?.name || "").toLowerCase();
        const pPhone = (a.patientPhone || a.userId?.phone || "").toLowerCase();
        const dName = (a.doctorId?.name || "").toLowerCase();
        const aptId = (a.appointmentId || a._id?.toString() || "").toLowerCase();
        return pName.includes(q) || pPhone.includes(q) || dName.includes(q) || aptId.includes(q);
      });
    }

    if (status && status !== "all") {
      filtered = filtered.filter((a) =>
        status === "cancel" || status === "cancelled"
          ? a.status === "cancel" || a.status === "cancelled"
          : a.status === status
      );
    }

    if (paymentStatus && paymentStatus !== "all") {
      const isPaidAppt = (a) => {
        const ps = String(a.paymentStatus || "").toLowerCase();
        return a.payment === true || ["paid", "success", "succeeded", "captured"].includes(ps);
      };
      if (paymentStatus.toLowerCase() === "paid") {
        filtered = filtered.filter(isPaidAppt);
      } else {
        filtered = filtered.filter((a) => !isPaidAppt(a));
      }
    }

    if (doctorId && doctorId !== "all") {
      filtered = filtered.filter((a) => a.doctorId?._id?.toString() === doctorId);
    }

    if (department && department !== "all") {
      const dLower = department.toLowerCase();
      filtered = filtered.filter(
        (a) =>
          (a.doctorId?.department || "").toLowerCase() === dLower ||
          (a.doctorId?.speciality || "").toLowerCase() === dLower
      );
    }

    if (dateFilter && dateFilter !== "all") {
      if (dateFilter === "today") {
        filtered = filtered.filter((a) => {
          const pd = parseSlotDate(a.slotDate);
          return pd && isSameDay(pd, now);
        });
      } else if (dateFilter === "arrivals") {
        filtered = filtered.filter((a) => {
          const pd = parseSlotDate(a.slotDate);
          return pd && isSameDay(pd, now) && Boolean(a.checkedIn || a.queueStatus === "waiting" || a.queueStatus === "in_consultation");
        });
      } else if (dateFilter === "tomorrow") {
        const tom = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        filtered = filtered.filter((a) => {
          const pd = parseSlotDate(a.slotDate);
          return pd && isSameDay(pd, tom);
        });
      } else if (dateFilter === "upcoming") {
        filtered = filtered.filter((a) => {
          const pd = parseSlotDate(a.slotDate);
          return pd && pd > endOfToday;
        });
      } else if (dateFilter === "past") {
        filtered = filtered.filter((a) => {
          const pd = parseSlotDate(a.slotDate);
          return pd && pd < startOfToday;
        });
      } else if (dateFilter === "custom" && startDate && endDate) {
        const s = parseSlotDate(startDate) || new Date(startDate);
        s.setHours(0, 0, 0, 0);
        const e = parseSlotDate(endDate) || new Date(endDate);
        e.setHours(23, 59, 59, 999);
        filtered = filtered.filter((a) => {
          const pd = parseSlotDate(a.slotDate);
          return pd && pd >= s && pd <= e;
        });
      }
    }

    // Sort
    if (sortBy === "oldest") {
      filtered.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    } else if (sortBy === "feeHigh" || sortBy === "amount_desc") {
      filtered.sort(
        (a, b) =>
          (Number(b.amount) || Number(b.billing?.totalAmount) || 0) -
          (Number(a.amount) || Number(a.billing?.totalAmount) || 0)
      );
    } else if (sortBy === "feeLow") {
      filtered.sort(
        (a, b) =>
          (Number(a.amount) || Number(a.billing?.totalAmount) || 0) -
          (Number(b.amount) || Number(b.billing?.totalAmount) || 0)
      );
    } else if (sortBy === "date_asc") {
      filtered.sort((a, b) => (parseSlotDate(a.slotDate)?.getTime() || 0) - (parseSlotDate(b.slotDate)?.getTime() || 0));
    } else if (sortBy === "date_desc") {
      filtered.sort((a, b) => (parseSlotDate(b.slotDate)?.getTime() || 0) - (parseSlotDate(a.slotDate)?.getTime() || 0));
    } else {
      // newest
      filtered.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }

    const totalCount = filtered.length;
    const pageNum = Math.max(1, Number(page));
    const pageSize = Math.max(1, Number(limit));
    const paginated = filtered
      .slice((pageNum - 1) * pageSize, pageNum * pageSize)
      .map((a) => sanitizeAppointmentRecord(attachNormalizedHospitalToAppointment(a)));

    res.status(200).json({
      success: true,
      total: totalCount,
      totalCount,
      totalPages: Math.ceil(totalCount / pageSize) || 1,
      count: paginated.length,
      appointments: paginated,
      appoinmtent: paginated,
      stats,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalAppointmentStatus = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const { status, note, queueStatus } = req.body || {};

    const appointment = await appointmentModel.findOne({ _id: id, hospitalId });
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found in this hospital" });
    }

    const prevStatus = appointment.status;
    const normalizedStatus = normalizeAppointmentStatusValue(status);
    if (normalizedStatus) appointment.status = normalizedStatus;
    if (queueStatus) appointment.queueStatus = queueStatus;
    if (note) appointment.medicalNotes = `${appointment.medicalNotes || ""}\n${note}`.trim();

    await appointment.save();
    try {
      broadcastAppointmentSync({
        hospitalId: appointment.hospitalId,
        doctorId: appointment.doctorId,
        userId: appointment.userId,
        appointmentId: appointment._id,
        status: appointment.status,
        paymentStatus: appointment.paymentStatus,
        slotDate: appointment.slotDate,
        slotTime: appointment.slotTime,
      });
    } catch {}

    // Log to audit log
    await auditLogModel.create({
      hospitalId,
      action: `appointment_${status || "updated"}`,
      category: "appointment",
      severity: "info",
      actor: { role: "Hospital Admin", name: req.user?.name || "Admin", email: req.user?.email || "" },
      resourceType: "Appointment",
      resourceId: appointment._id,
      title: `Appointment Status Changed`,
      description: `Appointment status updated from ${prevStatus} to ${status || prevStatus}.`,
      status: "success",
    }).catch(() => {});

    res.status(200).json({
      success: true,
      message: "Appointment status updated successfully",
      appointment,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const cancelHospitalAppointment = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const { reason = "Cancelled by hospital administration" } = req.body || {};

    const appointment = await appointmentModel.findOne({ _id: id, hospitalId });
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found in this hospital" });
    }

    appointment.status = "cancel";
    appointment.medicalNotes = `${appointment.medicalNotes || ""}\nCancellation reason: ${reason}`.trim();
    await appointment.save();
    try {
      broadcastAppointmentSync({
        hospitalId: appointment.hospitalId,
        doctorId: appointment.doctorId,
        userId: appointment.userId,
        appointmentId: appointment._id,
        status: appointment.status,
        paymentStatus: appointment.paymentStatus,
        slotDate: appointment.slotDate,
        slotTime: appointment.slotTime,
      });
    } catch {}

    await auditLogModel.create({
      hospitalId,
      action: "appointment_cancel",
      category: "appointment",
      severity: "warning",
      actor: { role: "Hospital Admin", name: req.user?.name || "Admin", email: req.user?.email || "" },
      resourceType: "Appointment",
      resourceId: appointment._id,
      title: "Appointment Cancelled",
      description: `Appointment ${appointment.appointmentId || appointment._id} cancelled. Reason: ${reason}`,
      status: "success",
    }).catch(() => {});

    res.status(200).json({
      success: true,
      message: "Appointment cancelled successfully",
      appointment,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const rescheduleHospitalAppointment = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const { slotDate, slotTime, reason = "Rescheduled by hospital admin" } = req.body || {};

    if (!slotDate || !slotTime) {
      return res.status(400).json({ success: false, message: "Slot date and slot time are required" });
    }

    const appointment = await appointmentModel.findOne({ _id: id, hospitalId });
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found in this hospital" });
    }

    const oldDate = appointment.slotDate;
    const oldTime = appointment.slotTime;
    const normalizedDate = normalizeDDMMYYYYInput(slotDate) || slotDate;

    appointment.slotDate = normalizedDate;
    appointment.slotTime = slotTime;
    appointment.status = "rescheduled";
    appointment.medicalNotes = `${appointment.medicalNotes || ""}\nRescheduled from ${oldDate} ${oldTime} to ${normalizedDate} ${slotTime}. Reason: ${reason}`.trim();
    await appointment.save();
    try {
      if (appointment.userId) {
        dispatchNotification({
          userId: appointment.userId,
          recipientRole: "patient",
          title: "Appointment Rescheduled",
          message: `Your appointment has been rescheduled to ${normalizedDate} at ${slotTime}.`,
          type: "appointment",
          category: "appointment",
          refId: appointment._id.toString(),
          refModel: "Appointment",
        }).catch(() => {});
      }
      if (appointment.doctorId) {
        dispatchNotification({
          doctorId: appointment.doctorId,
          recipientRole: "doctor",
          title: "Appointment Rescheduled",
          message: `Hospital admin rescheduled ${appointment.patientName || "patient"} to ${normalizedDate} at ${slotTime}.`,
          type: "appointment",
          category: "appointment",
          refId: appointment._id.toString(),
          refModel: "Appointment",
        }).catch(() => {});
      }
    } catch {}
    try {
      broadcastAppointmentSync({
        hospitalId: appointment.hospitalId,
        doctorId: appointment.doctorId,
        userId: appointment.userId,
        appointmentId: appointment._id,
        status: appointment.status,
        paymentStatus: appointment.paymentStatus,
        slotDate: appointment.slotDate,
        slotTime: appointment.slotTime,
      });
    } catch {}

    await auditLogModel.create({
      hospitalId,
      action: "appointment_rescheduled",
      category: "appointment",
      severity: "info",
      actor: { role: "Hospital Admin", name: req.user?.name || "Admin", email: req.user?.email || "" },
      resourceType: "Appointment",
      resourceId: appointment._id,
      title: "Appointment Rescheduled",
      description: `Appointment rescheduled to ${slotDate} ${slotTime}. Reason: ${reason}`,
      status: "success",
    }).catch(() => {});

    res.status(200).json({
      success: true,
      message: "Appointment rescheduled successfully",
      appointment,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalPatients = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    if (!hospitalId) {
      return res.status(403).json({ success: false, message: "Forbidden: No hospital associated with this administrator" });
    }

    const appointments = await appointmentModel
      .find({ hospitalId })
      .populate("doctorId", "name speciality")
      .sort({ createdAt: -1 });

    const patientMap = new Map();
    for (const a of appointments) {
      const uId = a.userId?._id?.toString() || a.userId?.toString();
      if (!uId) continue;
      if (!patientMap.has(uId)) {
        patientMap.set(uId, {
          totalVisits: 0,
          lastVisit: a.slotDate,
          lastDoctor: a.doctorId?.name || "",
          appointments: [],
        });
      }
      const pInfo = patientMap.get(uId);
      pInfo.totalVisits++;
      pInfo.appointments.push(a._id);
    }

    const userIds = Array.from(patientMap.keys()).map((id) => toObjectId(id)).filter(Boolean);
    const users = await userModel.find({ _id: { $in: userIds } }).select("-password -loginHistory -familyMembers");

    const patients = users.map((u) => {
      const uObj = sanitizePatientRecord(u);
      const extra = patientMap.get(u._id.toString()) || {};
      uObj.totalVisits = extra.totalVisits || 1;
      uObj.lastVisit = extra.lastVisit || "";
      uObj.lastDoctor = extra.lastDoctor || "";
      return uObj;
    });

    res.status(200).json({
      success: true,
      totalCount: patients.length,
      count: patients.length,
      patients,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalDepartments = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    if (!hospitalId) {
      return res.status(403).json({ success: false, message: "Forbidden: No hospital associated with this administrator" });
    }

    const hospital = await hospitalModel.findById(hospitalId);
    const rawDepartments = hospital?.departments || [];
    const doctors = await doctorModel.find({ hospitalId });

    const departments = rawDepartments.map((d, index) => {
      const name = typeof d === "string" ? d : d.name;
      const count = doctors.filter(
        (doc) => doc.department === name || doc.speciality === name
      ).length;
      return {
        id: String(index + 1),
        _id: String(index + 1),
        name,
        isActive: true,
        status: "active",
        doctorCount: count,
      };
    });

    const stats = {
      total: departments.length,
      active: departments.length,
      inactive: 0,
      withDoctors: departments.filter((d) => d.doctorCount > 0).length,
      withoutDoctors: departments.filter((d) => d.doctorCount === 0).length,
    };

    res.status(200).json({
      success: true,
      totalCount: departments.length,
      departments,
      stats,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const createHospitalDepartment = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { name } = req.body || {};
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: "Department name is required" });
    }

    const hospital = await hospitalModel.findById(hospitalId);
    if (!hospital) {
      return res.status(404).json({ success: false, message: "Hospital not found" });
    }

    const trimmed = name.trim();
    if (!hospital.departments) hospital.departments = [];
    if (!hospital.departments.includes(trimmed)) {
      hospital.departments.push(trimmed);
      await hospital.save();
    }

    res.status(201).json({
      success: true,
      message: "Department created successfully",
      department: {
        id: String(hospital.departments.length),
        _id: String(hospital.departments.length),
        name: trimmed,
        isActive: true,
        doctorCount: 0,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalDepartment = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const { name } = req.body || {};

    const hospital = await hospitalModel.findById(hospitalId);
    if (!hospital) {
      return res.status(404).json({ success: false, message: "Hospital not found" });
    }

    const idx = parseInt(id, 10) - 1;
    if (idx >= 0 && idx < (hospital.departments || []).length && name) {
      hospital.departments[idx] = name.trim();
      await hospital.save();
    }

    res.status(200).json({
      success: true,
      message: "Department updated successfully",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteHospitalDepartment = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const hospital = await hospitalModel.findById(hospitalId);
    if (!hospital) {
      return res.status(404).json({ success: false, message: "Hospital not found" });
    }

    const idx = parseInt(id, 10) - 1;
    if (idx >= 0 && idx < (hospital.departments || []).length) {
      hospital.departments.splice(idx, 1);
      await hospital.save();
    }

    res.status(200).json({
      success: true,
      message: "Department deleted successfully",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalDepartmentDoctors = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const hospital = await hospitalModel.findById(hospitalId);
    const idx = parseInt(id, 10) - 1;
    const deptName = hospital?.departments?.[idx] || "";

    const doctors = await doctorModel.find({
      hospitalId,
      $or: [{ department: deptName }, { speciality: deptName }],
    });

    res.status(200).json({ success: true, count: doctors.length, doctors });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalReviews = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    if (!hospitalId) {
      return res.status(403).json({ success: false, message: "Forbidden: No hospital associated with this administrator" });
    }

    const doctors = await doctorModel.find({ hospitalId }, { _id: 1 });
    const doctorIds = doctors.map((d) => d._id);

    const reviews = await reviewModel
      .find({
        $or: [{ hospitalId }, { doctorId: { $in: doctorIds } }],
      })
      .populate("doctorId", "name speciality department image")
      .populate("userId", "name phone email image")
      .sort({ createdAt: -1 })
      .lean();

    for (const r of reviews) {
      if (r.patientId && !r.userId) {
        const pat = await userModel.findById(r.patientId).select("name email phone").lean();
        if (pat) r.patientId = pat;
      }
    }

    res.status(200).json({
      success: true,
      totalCount: reviews.length,
      count: reviews.length,
      reviews,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalComplianceOverview = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    if (!hospitalId) {
      return res.status(403).json({ success: false, message: "Forbidden: No hospital associated with this administrator" });
    }

    const totalEvents = await auditLogModel.countDocuments({ hospitalId });
    const clinicalCount = await auditLogModel.countDocuments({
      hospitalId,
      category: { $in: ["clinical", "appointment", "doctor"] },
    });
    const securityAdminCount = await auditLogModel.countDocuments({
      hospitalId,
      $or: [
        { category: { $in: ["security", "administrative", "hospital"] } },
        { severity: { $in: ["warning", "critical"] } },
      ],
    });
    const criticalWarningCount = await auditLogModel.countDocuments({
      hospitalId,
      severity: { $in: ["warning", "critical"] },
    });

    res.status(200).json({
      success: true,
      complianceScore: 98,
      certifications: ["NABH", "JCI", "ISO 9001"],
      lastAudit: new Date(),
      status: "Compliant",
      metrics: {
        totalEvents,
        clinicalCount,
        securityAdminCount,
        criticalWarningCount,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalAuditTrail = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    if (!hospitalId) {
      return res.status(403).json({ success: false, message: "Forbidden: No hospital associated with this administrator" });
    }

    const {
      page = 1,
      limit = 12,
      search,
      range = "all",
      category,
      severity,
      actorRole,
    } = req.query || {};

    const filter = { hospitalId };

    if (search && search.trim()) {
      const q = search.trim();
      filter.$or = [
        { title: new RegExp(q, "i") },
        { description: new RegExp(q, "i") },
        { action: new RegExp(q, "i") },
        { "actor.name": new RegExp(q, "i") },
      ];
    }

    if (category && category !== "all") {
      filter.category = category;
    }

    if (severity && severity !== "all") {
      filter.severity = severity;
    }

    if (actorRole && actorRole !== "all") {
      filter["actor.role"] = new RegExp(`^${actorRole}$`, "i");
    }

    if (range && range !== "all") {
      const now = new Date();
      if (range === "today") {
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        filter.timestamp = { $gte: start };
      } else if (range === "7days") {
        const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        filter.timestamp = { $gte: start };
      } else if (range === "30days") {
        const start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        filter.timestamp = { $gte: start };
      }
    }

    const pageNum = Math.max(1, Number(page));
    const pageSize = Math.max(1, Number(limit));

    const total = await auditLogModel.countDocuments(filter);
    const events = await auditLogModel
      .find(filter)
      .sort({ timestamp: -1, createdAt: -1 })
      .skip((pageNum - 1) * pageSize)
      .limit(pageSize);

    res.status(200).json({
      success: true,
      events,
      pagination: {
        page: pageNum,
        limit: pageSize,
        total,
        totalPages: Math.ceil(total / pageSize) || 1,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalClinicalGovernance = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { page = 1, limit = 12, search, range = "all", severity, actorRole } = req.query || {};

    const filter = {
      hospitalId,
      category: { $in: ["clinical", "appointment", "doctor"] },
    };

    if (severity && severity !== "all") {
      filter.severity = severity;
    }

    if (actorRole && actorRole !== "all") {
      filter["actor.role"] = new RegExp(`^${actorRole}$`, "i");
    }

    if (range && range !== "all") {
      const now = new Date();
      if (range === "today") {
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        filter.timestamp = { $gte: start };
      } else if (range === "7days") {
        const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        filter.timestamp = { $gte: start };
      } else if (range === "30days") {
        const start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        filter.timestamp = { $gte: start };
      }
    }

    if (search && search.trim()) {
      const q = search.trim();
      filter.$or = [
        { title: new RegExp(q, "i") },
        { description: new RegExp(q, "i") },
        { action: new RegExp(q, "i") },
      ];
    }

    const pageNum = Math.max(1, Number(page));
    const pageSize = Math.max(1, Number(limit));

    const total = await auditLogModel.countDocuments(filter);
    const events = await auditLogModel
      .find(filter)
      .sort({ timestamp: -1, createdAt: -1 })
      .skip((pageNum - 1) * pageSize)
      .limit(pageSize);

    res.status(200).json({
      success: true,
      events,
      pagination: {
        page: pageNum,
        limit: pageSize,
        total,
        totalPages: Math.ceil(total / pageSize) || 1,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalSecurityEvents = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { page = 1, limit = 12, search, severity, range = "all" } = req.query || {};

    const filter = {
      hospitalId,
      $or: [
        { category: { $in: ["security", "administrative", "hospital"] } },
        { severity: { $in: ["warning", "critical"] } },
      ],
    };

    if (severity && severity !== "all") {
      filter.severity = severity;
    }

    if (range && range !== "all") {
      const now = new Date();
      if (range === "today") {
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        filter.timestamp = { $gte: start };
      } else if (range === "7days") {
        const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        filter.timestamp = { $gte: start };
      } else if (range === "30days") {
        const start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        filter.timestamp = { $gte: start };
      }
    }

    if (search && search.trim()) {
      const q = search.trim();
      filter.title = new RegExp(q, "i");
    }

    const pageNum = Math.max(1, Number(page));
    const pageSize = Math.max(1, Number(limit));

    const total = await auditLogModel.countDocuments(filter);
    const events = await auditLogModel
      .find(filter)
      .sort({ timestamp: -1, createdAt: -1 })
      .skip((pageNum - 1) * pageSize)
      .limit(pageSize);

    res.status(200).json({
      success: true,
      events,
      pagination: {
        page: pageNum,
        limit: pageSize,
        total,
        totalPages: Math.ceil(total / pageSize) || 1,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalDataAccessGovernance = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { page = 1, limit = 12, accessType } = req.query || {};

    let accessLogs = [];
    try {
      accessLogs = await mongoose.connection.db
        .collection("patientdataaccesslogs")
        .find({})
        .sort({ timestamp: -1 })
        .toArray();
    } catch {
      accessLogs = [];
    }

    if (accessType && accessType !== "all") {
      accessLogs = accessLogs.filter((l) => l.accessType === accessType);
    }

    const pageNum = Math.max(1, Number(page));
    const pageSize = Math.max(1, Number(limit));
    const total = accessLogs.length;
    const paginated = accessLogs.slice((pageNum - 1) * pageSize, pageNum * pageSize);

    const metrics = {
      totalAccessEvents: total,
      activeConsentsCount: accessLogs.filter((l) => l.result === "allowed").length,
      breakGlassEventsCount: accessLogs.filter((l) => l.accessType === "emergency").length,
      deniedAccessCount: accessLogs.filter((l) => l.result === "denied").length,
    };

    res.status(200).json({
      success: true,
      accessLogs: paginated,
      metrics,
      pagination: {
        page: pageNum,
        limit: pageSize,
        total,
        totalPages: Math.ceil(total / pageSize) || 1,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const exportHospitalComplianceCSV = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { search, range = "all", category, severity, actorRole } = req.query || {};

    const filter = { hospitalId };

    if (search && search.trim()) {
      const q = search.trim();
      filter.$or = [
        { title: new RegExp(q, "i") },
        { description: new RegExp(q, "i") },
        { action: new RegExp(q, "i") },
        { "actor.name": new RegExp(q, "i") },
      ];
    }

    if (category && category !== "all") {
      filter.category = category;
    }

    if (severity && severity !== "all") {
      filter.severity = severity;
    }

    if (actorRole && actorRole !== "all") {
      filter["actor.role"] = new RegExp(`^${actorRole}$`, "i");
    }

    if (range && range !== "all") {
      const now = new Date();
      if (range === "today") {
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        filter.timestamp = { $gte: start };
      } else if (range === "7days") {
        const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        filter.timestamp = { $gte: start };
      } else if (range === "30days") {
        const start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        filter.timestamp = { $gte: start };
      }
    }

    const events = await auditLogModel
      .find(filter)
      .sort({ timestamp: -1 })
      .limit(1000);

    const headers = [
      "Timestamp",
      "Action",
      "Category",
      "Severity",
      "Actor Role",
      "Actor Name",
      "Resource Type",
      "Status",
      "Title",
      "Description",
    ];

    const rows = events.map((e) => [
      `"${new Date(e.timestamp || e.createdAt).toISOString()}"`,
      `"${(e.action || "").replace(/"/g, '""')}"`,
      `"${(e.category || "").replace(/"/g, '""')}"`,
      `"${(e.severity || "").replace(/"/g, '""')}"`,
      `"${(e.actor?.role || "").replace(/"/g, '""')}"`,
      `"${(e.actor?.name || "").replace(/"/g, '""')}"`,
      `"${(e.resourceType || "").replace(/"/g, '""')}"`,
      `"${(e.status || "").replace(/"/g, '""')}"`,
      `"${(e.title || "").replace(/"/g, '""')}"`,
      `"${(e.description || "").replace(/"/g, '""')}"`,
    ]);

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");

    res.setHeader("Content-Type", "text/csv");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=healpoint-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`
    );
    res.status(200).send(csvContent);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalProfile = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const hospital = await hospitalModel.findById(hospitalId);
    if (!hospital) {
      return res.status(404).json({ success: false, message: "Hospital not found" });
    }
    res.status(200).json({ success: true, hospital: normalizeHospitalRecord(hospital) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalDoctors = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { department, status, availability, search } = req.query || {};

    let filter = { hospitalId };
    if (department) {
      filter.$or = [
        { department: new RegExp(`^${department}$`, "i") },
        { speciality: new RegExp(`^${department}$`, "i") },
      ];
    }
    if (status) {
      if (status === "active") filter.isActive = true;
      if (status === "inactive") filter.isActive = false;
    }
    if (availability) {
      filter.available = availability === "available";
    }
    if (search && search.trim()) {
      filter.name = new RegExp(search.trim(), "i");
    }

    const rawDoctors = await doctorModel.find(filter).select("-password");
    const doctors = rawDoctors.map((d) => sanitizeDoctorRecord(d));
    const totalDoctors = await doctorModel.countDocuments({ hospitalId });
    const allHospitalDocs = await doctorModel.find({ hospitalId }).select("isActive available verificationStatus").lean();

    const stats = {
      total: totalDoctors,
      active: allHospitalDocs.filter((d) => d.isActive !== false).length,
      inactive: allHospitalDocs.filter((d) => d.isActive === false).length,
      available: allHospitalDocs.filter((d) => d.available).length,
      pendingVerification: allHospitalDocs.filter((d) => d.verificationStatus !== "Verified").length,
    };

    res.status(200).json({
      success: true,
      totalCount: doctors.length,
      count: doctors.length,
      doctors,
      stats,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalGallery = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const galleries = await galleryModel.find(hospitalId ? { hospitalId } : {});
    res.status(200).json({
      success: true,
      totalCount: galleries.length,
      gallery: galleries,
      items: galleries,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalProfile = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    if (!hospitalId) {
      return res.status(404).json({ success: false, message: "Hospital not found" });
    }
    const existingHospital = await hospitalModel.findById(hospitalId);
    if (!existingHospital) {
      return res.status(404).json({ success: false, message: "Hospital not found" });
    }

    const parseJsonField = (val) => {
      if (typeof val !== "string") return val;
      try {
        return JSON.parse(val);
      } catch {
        return val;
      }
    };
    const parseListField = (val) => {
      const parsed = parseJsonField(val);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean);
      if (typeof parsed === "string") {
        return parsed
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      }
      return undefined;
    };

    const raw = { ...req.body };
    delete raw._id;
    const updateData = {};

    const scalarFields = ["name", "hospitalType", "about", "opdTimings", "website", "logo", "coverImage"];
    for (const f of scalarFields) {
      if (raw[f] !== undefined) updateData[f] = String(raw[f]).trim();
    }
    if (raw.beds !== undefined) updateData.beds = Number(raw.beds) || 0;
    if (raw.icuBeds !== undefined) updateData.icuBeds = Number(raw.icuBeds) || 0;
    if (raw.emergencyFacility !== undefined) {
      updateData.emergencyFacility = raw.emergencyFacility === true || raw.emergencyFacility === "true";
    }
    if (raw.departments !== undefined) updateData.departments = parseListField(raw.departments);
    if (raw.services !== undefined) updateData.services = parseListField(raw.services);

    const parsedLocation = parseJsonField(raw.location);
    if (parsedLocation && typeof parsedLocation === "object") {
      updateData.location = { ...(existingHospital.location?.toObject?.() || existingHospital.location || {}), ...parsedLocation };
      if (parsedLocation.address !== undefined) updateData.address = String(parsedLocation.address).trim();
    } else if (raw.address !== undefined) {
      updateData.address = String(raw.address).trim();
      updateData.location = { ...(existingHospital.location?.toObject?.() || existingHospital.location || {}), address: updateData.address };
    }

    const parsedContact = parseJsonField(raw.contact);
    const existingContact = existingHospital.contact?.toObject?.() || existingHospital.contact || {};
    const mergedContact = {
      ...existingContact,
      ...(parsedContact && typeof parsedContact === "object" ? parsedContact : {}),
    };
    if (raw.phone !== undefined) mergedContact.phone = String(raw.phone).trim();
    if (raw.emergencyPhone !== undefined) mergedContact.emergency = String(raw.emergencyPhone).trim();
    if (raw.email !== undefined) mergedContact.email = String(raw.email).trim().toLowerCase();

    const primaryPhone =
      mergedContact.reception ||
      mergedContact.phone ||
      raw.phone ||
      existingHospital.phone ||
      "";
    const emergencyPhoneVal =
      mergedContact.emergency ||
      raw.emergencyPhone ||
      existingHospital.emergencyPhone ||
      primaryPhone;
    const primaryEmail = mergedContact.email || raw.email || existingHospital.email || "";

    if (primaryPhone) {
      mergedContact.phone = mergedContact.phone || primaryPhone;
      mergedContact.reception = mergedContact.reception || primaryPhone;
      updateData.phone = primaryPhone;
    }
    if (emergencyPhoneVal) {
      mergedContact.emergency = emergencyPhoneVal;
      updateData.emergencyPhone = emergencyPhoneVal;
    }
    if (primaryEmail) {
      mergedContact.email = primaryEmail;
      updateData.email = primaryEmail;
    }
    updateData.contact = mergedContact;

    const parsedOpHours = parseJsonField(raw.operatingHours);
    if (Array.isArray(parsedOpHours)) updateData.operatingHours = parsedOpHours;

    const parsedFacilities = parseJsonField(raw.facilitiesInfo);
    if (parsedFacilities && typeof parsedFacilities === "object") updateData.facilitiesInfo = parsedFacilities;

    if (req.files?.logo?.[0]?.buffer) {
      const file = req.files.logo[0];
      updateData.logo = `data:${file.mimetype || "image/png"};base64,${file.buffer.toString("base64")}`;
    }
    if (req.files?.coverImage?.[0]?.buffer) {
      const file = req.files.coverImage[0];
      updateData.coverImage = `data:${file.mimetype || "image/png"};base64,${file.buffer.toString("base64")}`;
    }

    const hospital = await hospitalModel.findByIdAndUpdate(
      hospitalId,
      { $set: updateData },
      { new: true }
    );

    if (updateData.name && updateData.name !== existingHospital.name) {
      await Promise.all([
        doctorModel.updateMany({ hospitalId: hospital._id }, { $set: { hospitalName: updateData.name } }),
        appointmentModel.updateMany({ hospitalId: hospital._id }, { $set: { hospitalName: updateData.name } }),
        userModel.updateMany({ hospitalId: hospital._id }, { $set: { hospitalName: updateData.name } }),
      ]).catch(() => {});
    }

    res.status(200).json({
      success: true,
      message: "Hospital profile updated successfully",
      hospital: normalizeHospitalRecord(hospital),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const createHospitalDoctor = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const hospital = await hospitalModel.findById(hospitalId);
    const doctorData = { ...req.body };
    if (!doctorData.name || !doctorData.email) {
      return res.status(400).json({ success: false, message: "Name and email are required" });
    }
    if (!doctorData.password) {
      doctorData.password = "doctor123";
    }
    const salt = await bcrypt.genSalt(10);
    doctorData.password = await bcrypt.hash(doctorData.password, salt);
    doctorData.hospitalId = hospitalId;
    if (hospital) {
      doctorData.hospitalName = hospital.name;
    }
    const doctor = await doctorModel.create(doctorData);
    res.status(201).json({ success: true, message: "Doctor created successfully", doctor });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalDoctor = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const doctor = await doctorModel.findOne({ _id: id, hospitalId });
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found in this hospital" });
    }
    const updateData = { ...req.body };
    if (updateData.password) {
      const salt = await bcrypt.genSalt(10);
      updateData.password = await bcrypt.hash(updateData.password, salt);
    }
    const updated = await doctorModel.findByIdAndUpdate(id, updateData, { new: true });
    res.status(200).json({ success: true, message: "Doctor updated successfully", doctor: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalDoctorSlots = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const doctor = await doctorModel.findOne({ _id: id, hospitalId });
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found in this hospital" });
    }
    const { slots, weeklySchedule, timeSlots, slotDurationMinutes } = req.body || {};
    const updateFields = {};
    if (slots) updateFields.timeSlots = slots;
    if (timeSlots) updateFields.timeSlots = timeSlots;
    if (weeklySchedule) updateFields.weeklySchedule = weeklySchedule;
    if (slotDurationMinutes) updateFields.slotDurationMinutes = slotDurationMinutes;

    const updated = await doctorModel.findByIdAndUpdate(id, updateFields, { new: true });
    res.status(200).json({ success: true, message: "Doctor slots updated successfully", doctor: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalDoctorStatus = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const doctor = await doctorModel.findOne({ _id: id, hospitalId });
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found in this hospital" });
    }
    const { isActive, available, verificationStatus, status } = req.body || {};
    const updateFields = {};
    if (typeof isActive === "boolean") updateFields.isActive = isActive;
    if (typeof available === "boolean") updateFields.available = available;
    if (verificationStatus) updateFields.verificationStatus = verificationStatus;
    if (status) updateFields.verificationStatus = status;

    const updated = await doctorModel.findByIdAndUpdate(id, updateFields, { new: true });
    res.status(200).json({ success: true, message: "Doctor status updated successfully", doctor: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteHospitalDoctor = async (req, res) => {
  try {
    const hospitalId = await resolveHospitalId(req);
    const { id } = req.params;
    const doctor = await doctorModel.findOne({ _id: id, hospitalId });
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found in this hospital" });
    }
    const appointmentsCount = await appointmentModel.countDocuments({
      doctorId: id,
      hospitalId,
      status: { $in: ["pending", "confirmed", "scheduled"] },
    });
    if (appointmentsCount > 0) {
      return res.status(400).json({
        success: false,
        hasAppointments: true,
        message: "Cannot delete doctor with active appointments. Deactivate doctor instead.",
      });
    }
    await doctorModel.findByIdAndDelete(id);
    res.status(200).json({ success: true, message: "Doctor removed successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
