import mongoose from "mongoose";
import { isHospitalAdminUser, isSuperAdminUser } from "../middlewares/authMiddlewares.js";
import appointmentModel from "../models/appointmentModel.js";
import doctorModel from "../models/doctorModel.js";
import hospitalModel from "../models/hospitalModel.js";
import userModel from "../models/userModel.js";
import healthDocumentModel from "../models/healthDocumentModel.js";
import subscriptionModel from "../models/subscriptionModel.js";
import waitlistModel from "../models/waitlistModel.js";
import { createRazorpayOrder, verifyPaymentSignature } from "../services/razorpayService.js";
import { processAppointmentReminders } from "../services/reminderScheduler.js";
import { broadcastAppointmentSync, dispatchNotification } from "../services/socketService.js";
import { normalizeHospitalRecord } from "./hospitalController.js";
import {
  generateDoctorSlotsForDate,
  getHourlyBookingCount,
  MAX_HOURLY_CAPACITY,
  normalizeDateDDMMYYYY,
  parseDateString,
  getSmartSlotSuggestionsHelper,
} from "../helpers/slotHelper.js";

const isValidId = (id) => typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);

export const bookAppointment = async (req, res) => {
  try {
    const {
      doctorId,
      hospitalId,
      slotDate,
      slotTime,
      patientName,
      patientPhone,
      familyMemberId,
      familyRelationship,
      consultationType,
      paymentMethod,
    } = req.body || {};

    if (!doctorId || !slotDate || !slotTime || !patientName) {
      return res.status(400).json({ success: false, message: "Doctor, slot date, slot time, and patient name are required" });
    }

    const doctor = await doctorModel.findById(doctorId);
    if (!doctor) return res.status(404).json({ success: false, message: "Doctor not found" });

    if (!doctor.isActive || doctor.available === false) {
      return res.status(400).json({
        success: false,
        message: "This doctor is currently not accepting appointments",
      });
    }

    // Strict Asia/Kolkata (IST) past-date and past-slot validation
    const nowIST = new Date();
    const istDateParts = nowIST.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" }).split("/").map(Number);
    const todayMid = new Date(istDateParts[2], istDateParts[1] - 1, istDateParts[0], 0, 0, 0);
    const parsedTarget = parseDateString(slotDate);
    if (!parsedTarget) {
      return res.status(400).json({ success: false, message: "Invalid slot date format" });
    }
    const targetMid = new Date(parsedTarget.getFullYear(), parsedTarget.getMonth(), parsedTarget.getDate(), 0, 0, 0);
    if (targetMid.getTime() < todayMid.getTime()) {
      return res.status(400).json({
        success: false,
        code: "PAST_DATE_NOT_ALLOWED",
        message: "Cannot book appointments for past dates. Please select today or a future date.",
      });
    }

    if (targetMid.getTime() === todayMid.getTime()) {
      const istTimeStr = nowIST.toLocaleTimeString("en-GB", {
        timeZone: "Asia/Kolkata",
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
      });
      const [nowH, nowMin] = istTimeStr.split(":").map(Number);
      const currentMin = nowH * 60 + nowMin;

      const parseSlotToMinutes = (slot) => {
        const match = String(slot).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
        if (!match) return 0;
        let h = Number(match[1]);
        const m = Number(match[2]);
        const meridiem = (match[3] || "").toUpperCase();
        if (meridiem === "PM" && h !== 12) h += 12;
        if (meridiem === "AM" && h === 12) h = 0;
        return h * 60 + m;
      };

      const slotMin = parseSlotToMinutes(slotTime);
      if (slotMin <= currentMin) {
        return res.status(400).json({
          success: false,
          code: "PAST_SLOT_NOT_ALLOWED",
          message: "Selected time slot has already passed for today. Please choose a future slot or date.",
        });
      }
    }


    // [Part 18] Atomic Double-Booking Prevention: Exact slot verification
    const existingBooking = await appointmentModel.findOne({
      doctorId: doctor._id,
      $or: [{ slotDate }, { slotDate: normalizeDateDDMMYYYY(slotDate) }],
      slotTime,
      status: { $nin: ["cancel", "cancelled", "missed", "rejected"] },
    });
    if (existingBooking) {
      const smartSuggestions = await getSmartSlotSuggestionsHelper(doctor, slotDate);
      return res.status(409).json({
        success: false,
        code: "SLOT_ALREADY_BOOKED",
        message: "This slot has just been booked by another patient. Please choose an alternative slot or register on the waitlist.",
        alternativeSlots: smartSuggestions.availableSlots || [],
        alternativeSuggestions: smartSuggestions.alternativeSuggestions || [],
        canJoinWaitlist: true,
      });
    }

    // [Part 18] Doctor Daily Capacity Check
    const maxDaily = doctor.maxAppointmentsPerDay || 30;
    const dailyBookingsCount = await appointmentModel.countDocuments({
      doctorId: doctor._id,
      $or: [{ slotDate }, { slotDate: normalizeDateDDMMYYYY(slotDate) }],
      status: { $nin: ["cancel", "cancelled", "missed", "rejected"] },
    });
    if (dailyBookingsCount >= maxDaily) {
      return res.status(409).json({
        success: false,
        code: "DOCTOR_DAILY_CAPACITY_REACHED",
        message: `Doctor has reached maximum capacity (${maxDaily} appointments) for this date. You may join the waitlist.`,
        canJoinWaitlist: true,
      });
    }

    // Enforce maximum 15 bookings per doctor per hour
    const currentHourlyBookings = await getHourlyBookingCount(doctor._id, slotDate, slotTime);
    if (currentHourlyBookings >= MAX_HOURLY_CAPACITY) {
      return res.status(409).json({
        success: false,
        code: "HOURLY_CAPACITY_FULL",
        message: `This doctor has reached the maximum capacity of ${MAX_HOURLY_CAPACITY} bookings for this hour. Please select another time slot or date.`,
      });
    }

    const doctorHospitalId = doctor.hospitalId?._id || doctor.hospitalId;
    if (!doctorHospitalId) {
      return res.status(400).json({
        success: false,
        code: "DOCTOR_HOSPITAL_UNASSIGNED",
        message: "Selected doctor is not assigned to an active hospital.",
      });
    }
    if (hospitalId && String(hospitalId) !== String(doctorHospitalId)) {
      return res.status(400).json({
        success: false,
        code: "DOCTOR_HOSPITAL_MISMATCH",
        message: "Selected doctor does not belong to the selected hospital.",
      });
    }
    const rawFinalHospital = await hospitalModel.findById(doctorHospitalId);
    if (!rawFinalHospital || rawFinalHospital.isActive === false) {
      return res.status(400).json({
        success: false,
        code: "HOSPITAL_UNAVAILABLE",
        message: "Selected hospital is currently unavailable.",
      });
    }
    const finalHospital = normalizeHospitalRecord(rawFinalHospital);
    const finalHospitalId = finalHospital._id;
    const canonicalSlotDate = normalizeDateDDMMYYYY(slotDate) || slotDate;

    // Verify video consultation entitlement if user selected video
    const isVideo = consultationType === "video";
    const user = await userModel.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    // Validate and verify family member ownership if booking for a dependent
    let finalPatientName = patientName;
    let finalFamilyRelationship = familyRelationship || "Self";
    let isFamilyBooking = false;

    if (familyMemberId && familyMemberId !== "self" && familyMemberId !== "all") {
      const match = user.familyMembers?.find(
        (fm) => fm._id?.toString() === familyMemberId.toString() && !fm.isArchived
      );
      if (!match) {
        return res.status(403).json({
          success: false,
          code: "FAMILY_MEMBER_NOT_AUTHORIZED",
          message: "Family member not authorized or not found for this account",
        });
      }
      isFamilyBooking = true;
      finalPatientName = match.name || patientName;
      finalFamilyRelationship = match.relationship || familyRelationship || "Dependent";
    }

    if (isVideo) {
      const activeSub = await subscriptionModel
        .findOne({
          userId: req.user.id,
          status: "active",
          endDate: { $gte: new Date() },
        })
        .sort({ createdAt: -1 });

      const totalQuota = activeSub
        ? (activeSub.videoConsultationsQuota || 0)
        : (user.currentSubscription?.videoQuotaTotal || 0);
      const usedQuota = activeSub
        ? (activeSub.videoConsultationsUsed || 0)
        : (user.currentSubscription?.videoQuotaUsed || 0);
      const quotaRemaining = Math.max(0, totalQuota - usedQuota);

      const hasPlan = Boolean(
        activeSub ||
        (user.currentSubscription?.status === "active" && user.currentSubscription?.planKey !== "free")
      );

      if (!hasPlan || quotaRemaining <= 0) {
        return res.status(403).json({
          success: false,
          code: "SUBSCRIPTION_REQUIRED",
          message: "Subscription Required – Please subscribe to continue with video consultation.",
        });
      }
    }

    const amount = isVideo ? (doctor.fees || 500) : (doctor.fees || 0);
    const appointmentId = `APT-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    const newAppointment = await appointmentModel.create({
      appointmentId,
      displayAppointmentId: appointmentId,
      userId: req.user.id,
      doctorId: doctor._id,
      hospitalId: finalHospitalId,
      hospitalName: finalHospital.name || doctor.hospitalName || "HealPoint Clinic",
      slotDate: canonicalSlotDate,
      slotTime,
      patientName: finalPatientName,
      patientPhone: patientPhone || user.phone || "",
      familyMemberId: isFamilyBooking ? familyMemberId : undefined,
      familyRelationship: finalFamilyRelationship,
      isFamilyBooking,
      amount,
      billing: {
        consultationFee: amount,
        subtotal: amount,
        totalAmount: amount,
      },
      consultationType: consultationType || "clinic",
      paymentMethod: paymentMethod || "cash",
      status: "pending",
      paymentStatus: paymentMethod === "online" ? "PENDING" : "PENDING",
      meetingUrl: isVideo ? `https://meet.google.com/new` : "",
    });

    // If online payment requested, generate Razorpay Order
    let razorpayOrder = null;
    if (paymentMethod === "online" && amount > 0) {
      razorpayOrder = await createRazorpayOrder({
        amount,
        receipt: appointmentId,
        notes: { appointmentId, userId: req.user.id },
      });
      newAppointment.razorpayOrderId = razorpayOrder.id;
      await newAppointment.save();
    }

    // Deduct video quota if applicable
    if (isVideo) {
      await subscriptionModel.findOneAndUpdate(
        { userId: req.user.id, status: "active", endDate: { $gte: new Date() } },
        { $inc: { videoConsultationsUsed: 1 } },
        { sort: { createdAt: -1 } }
      );
      if (user.currentSubscription) {
        user.currentSubscription.videoQuotaUsed = (user.currentSubscription.videoQuotaUsed || 0) + 1;
        await user.save();
      }
    }

        // Trigger real notifications to Patient, Doctor, and Hospital
    try {
      dispatchNotification({
        userId: req.user.id,
        recipientRole: "patient",
        title: "Appointment Booked",
        message: `Your appointment with Dr. ${doctor.name} on ${slotDate} at ${slotTime} has been successfully placed.`,
        type: "appointment",
        category: "appointment",
        priority: "normal",
        link: `/appointment/${newAppointment._id}`,
        refId: newAppointment._id.toString(),
        refModel: "Appointment",
        meta: { appointmentId: newAppointment.appointmentId, doctorId: doctor._id.toString(), slotDate, slotTime },
      }).catch(() => {});

      dispatchNotification({
        doctorId: doctor._id,
        recipientRole: "doctor",
        title: "New Appointment Booked",
        message: `${finalPatientName} has booked an appointment for ${slotDate} at ${slotTime}.`,
        type: "appointment",
        category: "appointment",
        priority: "normal",
        link: `/doctor/appointments`,
        refId: newAppointment._id.toString(),
        refModel: "Appointment",
        meta: { appointmentId: newAppointment.appointmentId, userId: req.user.id, slotDate, slotTime },
      }).catch(() => {});

      if (finalHospitalId) {
        dispatchNotification({
          hospitalId: finalHospitalId,
          recipientRole: "hospital_admin",
          title: "New OPD Booking",
          message: `${finalPatientName} booked with Dr. ${doctor.name} on ${slotDate} at ${slotTime}.`,
          type: "appointment",
          category: "appointment",
          priority: "normal",
          link: `/admin/appointments`,
          refId: newAppointment._id.toString(),
          refModel: "Appointment",
        }).catch(() => {});
      }
    } catch (err) {}

    try {
      broadcastAppointmentSync({
        hospitalId: finalHospitalId,
        doctorId: doctor._id,
        userId: req.user.id,
        appointmentId: newAppointment._id,
        status: newAppointment.status,
        paymentStatus: newAppointment.paymentStatus,
        slotDate: canonicalSlotDate,
        slotTime,
      });
    } catch {}

    res.status(201).json({
      success: true,
      message: "Appointment booked successfully",
      appointment: {
        ...(newAppointment.toObject ? newAppointment.toObject() : newAppointment),
        hospitalName: finalHospital.name,
        hospitalPhone: finalHospital.phone || finalHospital.contact?.reception || "",
      },
      razorpayOrder,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const createPaymentOrder = async (req, res) => {
  try {
    const id = req.params.id || req.body.appointmentId;
    if (!id) {
      return res.status(400).json({ success: false, message: "Appointment ID is required" });
    }

    const appointment = await appointmentModel.findOne({
      $or: [{ _id: id }, { appointmentId: id }],
    });

    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found" });
    }

    if (
      appointment.payment === true ||
      appointment.paymentStatus === "SUCCESS" ||
      appointment.paymentStatus === "paid"
    ) {
      return res.status(400).json({
        success: false,
        message: "This appointment is already paid. You do not need to pay again.",
      });
    }

    if (appointment.status === "cancel" || appointment.status === "cancelled") {
      return res.status(400).json({
        success: false,
        message: "This appointment is no longer open for payment.",
      });
    }

    const amount = Number(appointment.amount || appointment.billing?.totalAmount || 500);

    const razorpayOrder = await createRazorpayOrder({
      amount,
      receipt: appointment.appointmentId || `apt_${appointment._id}`,
      notes: {
        appointmentId: String(appointment._id),
        userId: String(appointment.userId),
      },
    });

    appointment.razorpayOrderId = razorpayOrder.id;
    await appointment.save();

    res.status(200).json({
      success: true,
      appointmentId: appointment._id,
      razorpayOrder: {
        id: razorpayOrder.id,
        amount: razorpayOrder.amount,
        currency: razorpayOrder.currency,
      },
      razorpayKey: process.env.RAZORPAY_KEY_ID || "rzp_test_Spw1C33b1zf044",
    });
  } catch (error) {
    console.error("[createPaymentOrder Error]:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const verifyAppointmentPayment = async (req, res) => {
  try {
    const {
      appointmentId,
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body;

    const orderId = razorpayOrderId || razorpay_order_id;
    const paymentId = razorpayPaymentId || razorpay_payment_id;
    const signature = razorpaySignature || razorpay_signature;

    if (!orderId || !paymentId || !signature) {
      return res.status(400).json({
        success: false,
        message: "Order ID, payment ID, and signature are required for payment verification",
      });
    }

    const isValid = verifyPaymentSignature({
      orderId,
      paymentId,
      signature,
    });

    if (!isValid) {
      return res.status(400).json({
        success: false,
        message: "Payment signature verification failed. Payment could not be confirmed.",
      });
    }

    const appointment = await appointmentModel.findOne({
      $or: [{ _id: appointmentId }, { appointmentId }],
    });

    if (!appointment) return res.status(404).json({ success: false, message: "Appointment not found" });

    appointment.payment = true;
    appointment.paymentStatus = "SUCCESS";
    appointment.status = "confirmed";
    appointment.razorpayPaymentId = paymentId;
    appointment.razorpayOrderId = orderId;
    await appointment.save();

        try {
      dispatchNotification({
        userId: appointment.userId,
        recipientRole: "patient",
        title: "Payment Confirmed",
        message: `Payment of ₹${appointment.amount} for appointment #${appointment.displayAppointmentId || appointment.appointmentId} was successful.`,
        type: "payment",
        category: "payment",
        priority: "normal",
        link: `/appointment/${appointment._id}`,
        refId: appointment._id.toString(),
        refModel: "Appointment",
      }).catch(() => {});

      if (appointment.hospitalId) {
        dispatchNotification({
          hospitalId: appointment.hospitalId,
          recipientRole: "hospital_admin",
          title: "Payment Received",
          message: `Payment of ₹${appointment.amount} received for appointment #${appointment.displayAppointmentId || appointment.appointmentId}.`,
          type: "payment",
          category: "payment",
          refId: appointment._id.toString(),
          refModel: "Appointment",
        }).catch(() => {});
      }
    } catch (err) {}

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

    res.status(200).json({
      success: true,
      message: "Payment verified successfully",
      appointment,
    });
  } catch (error) {
    console.error("[verifyAppointmentPayment Error]:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getUserAppointments = async (req, res) => {
  try {
    const filter = { userId: req.user.id };
    const { familyMemberId, memberId } = req.query;
    const targetMemberId = familyMemberId || memberId;

    if (targetMemberId && targetMemberId !== "all") {
      if (targetMemberId === "self") {
        filter.$or = [
          { familyMemberId: { $exists: false } },
          { familyMemberId: null },
          { familyMemberId: "" },
          { familyRelationship: "Self" },
        ];
      } else {
        filter.familyMemberId = targetMemberId;
      }
    }

    const rawAppointments = await appointmentModel
      .find(filter)
      .populate("doctorId", "name speciality department image rating phone email hospitalName")
      .populate("hospitalId", "name phone emergencyPhone email address contact location logo")
      .sort({ createdAt: -1 })
      .lean();

    const appointments = rawAppointments.map((apt) => {
      const normHosp =
        apt.hospitalId && typeof apt.hospitalId === "object"
          ? normalizeHospitalRecord(apt.hospitalId)
          : apt.hospitalId;
      return {
        ...apt,
        hospitalId: normHosp,
        hospitalName: normHosp?.name || apt.hospitalName || "HealPoint Clinic",
        hospitalPhone: normHosp?.phone || normHosp?.contact?.phone || normHosp?.contact?.reception || "",
      };
    });

    res.status(200).json({
      success: true,
      totalCount: appointments.length,
      appoinmtent: appointments,
      appointments,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getAppointmentDetails = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !isValidId(id)) {
      return res.status(400).json({ success: false, message: "Valid appointment ID is required" });
    }
    const rawAppointment = await appointmentModel
      .findById(id)
      .populate("doctorId")
      .populate("hospitalId")
      .populate("userId", "name email phone")
      .lean();

    if (!rawAppointment) return res.status(404).json({ success: false, message: "Appointment not found" });

    const normHosp =
      rawAppointment.hospitalId && typeof rawAppointment.hospitalId === "object"
        ? normalizeHospitalRecord(rawAppointment.hospitalId)
        : rawAppointment.hospitalId;
    const docObj =
      rawAppointment.doctorId && typeof rawAppointment.doctorId === "object"
        ? rawAppointment.doctorId
        : null;
    const hospAddr =
      normHosp?.location?.address || normHosp?.address || "";

    const appointment = {
      ...rawAppointment,
      hospitalId: normHosp,
      hospitalName: normHosp?.name || rawAppointment.hospitalName || docObj?.hospitalName || "Affiliated Medical Center",
      hospitalPhone: normHosp?.phone || normHosp?.contact?.phone || normHosp?.contact?.reception || normHosp?.contact?.emergency || "",
      hospitalAddress: [hospAddr, normHosp?.location?.city, normHosp?.location?.state].filter(Boolean).join(", "),
      hospitalCity: normHosp?.location?.city || "",
      hospitalLogo: normHosp?.logo || "",
      hospitalMapsUrl: normHosp?.location?.mapsUrl || "",
      bookingStatus: rawAppointment.status || "pending",
      doctorName: docObj?.name || rawAppointment.doctorName || "Attending Physician",
      doctorSpecialty: docObj?.speciality || rawAppointment.doctorSpecialty || "",
      doctorDepartment: docObj?.department || rawAppointment.doctorDepartment || "",
      doctorDegree: docObj?.degree || rawAppointment.doctorDegree || "",
      doctorImage: docObj?.image || rawAppointment.doctorImage || "",
      doctorPhone: docObj?.phone || rawAppointment.doctorPhone || normHosp?.phone || normHosp?.contact?.reception || "",
      doctorEmail: docObj?.email || rawAppointment.doctorEmail || "",
      bookingDate: rawAppointment.slotDate,
      bookingTime: rawAppointment.slotTime,
    };

    res.status(200).json({ success: true, appointmentDetails: appointment, appointment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const cancelAppointment = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !isValidId(id)) {
      return res.status(400).json({ success: false, message: "Valid appointment ID is required" });
    }
    const { reason } = req.body || {};
    const appointment = await appointmentModel.findOne({ _id: id, userId: req.user.id });

    if (!appointment) return res.status(404).json({ success: false, message: "Appointment not found" });

    appointment.status = "cancel";
    appointment.medicalNotes = (appointment.medicalNotes ? appointment.medicalNotes + "\n" : "") + `Cancelled: ${reason || "User request"}`;
    await appointment.save();

    try {
      dispatchNotification({
        userId: appointment.userId,
        recipientRole: "patient",
        title: "Appointment Cancelled",
        message: `Appointment #${appointment.displayAppointmentId || appointment.appointmentId} has been cancelled.`,
        type: "appointment",
        category: "appointment",
        priority: "normal",
        refId: appointment._id.toString(),
        refModel: "Appointment",
      }).catch(() => {});


      // [Part 18] Trigger Waitlist Notification upon Slot Release
      try {
        const topWaitlist = await waitlistModel.findOne({
          doctorId: appointment.doctorId,
          preferredDate: appointment.slotDate,
          status: "active",
        }).sort({ priority: -1, createdAt: 1 });

        if (topWaitlist) {
          topWaitlist.status = "notified";
          topWaitlist.notifiedSlot = appointment.slotTime;
          topWaitlist.notifiedAt = new Date();
          topWaitlist.notificationExpiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
          await topWaitlist.save();

          dispatchNotification({
            userId: topWaitlist.userId,
            recipientRole: "patient",
            title: "Waitlist Slot Available!",
            message: `A slot on ${appointment.slotDate} at ${appointment.slotTime} just opened with Dr. ${topWaitlist.doctorName || "your doctor"}. Book now before it expires!`,
            type: "appointment",
            category: "appointment",
            priority: "high",
            refId: topWaitlist._id.toString(),
            refModel: "Waitlist",
          }).catch(() => {});
        }
      } catch (wErr) {
        console.warn("[Waitlist Notification Warning]:", wErr.message);
      }

      if (appointment.doctorId) {
        dispatchNotification({
          doctorId: appointment.doctorId,
          recipientRole: "doctor",
          title: "Appointment Cancelled",
          message: `Appointment for ${appointment.patientName} on ${appointment.slotDate} at ${appointment.slotTime} was cancelled.`,
          type: "appointment",
          category: "appointment",
          priority: "normal",
          refId: appointment._id.toString(),
          refModel: "Appointment",
        }).catch(() => {});
      }
    } catch (err) {}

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

    res.status(200).json({ success: true, message: "Appointment cancelled successfully", appointment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const rescheduleAppointment = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !isValidId(id)) {
      return res.status(400).json({ success: false, message: "Valid appointment ID is required" });
    }
    const { slotDate, slotTime, reason } = req.body || {};

    if (!slotDate || !slotTime) {
      return res.status(400).json({ success: false, message: "New slot date and time are required" });
    }

    const appointment = await appointmentModel.findOne({ _id: id, userId: req.user.id });
    if (!appointment) return res.status(404).json({ success: false, message: "Appointment not found" });

    const canonicalRescheduleDate = normalizeDateDDMMYYYY(slotDate) || slotDate;

    // Exact slot collision check (excluding this appointment and inactive statuses)
    const conflictingBooking = await appointmentModel.findOne({
      _id: { $ne: appointment._id },
      doctorId: appointment.doctorId,
      $or: [{ slotDate }, { slotDate: canonicalRescheduleDate }],
      slotTime,
      status: { $nin: ["cancel", "cancelled", "missed", "rejected"] },
    });
    if (conflictingBooking) {
      return res.status(409).json({
        success: false,
        code: "SLOT_ALREADY_BOOKED",
        message: "This slot is already booked by another patient. Please choose a different time slot.",
      });
    }

    // Check hourly capacity on new slot date and time (excluding this appointment)
    const newHourlyBookings = await getHourlyBookingCount(
      appointment.doctorId,
      slotDate,
      slotTime,
      appointment._id
    );
    if (newHourlyBookings >= MAX_HOURLY_CAPACITY) {
      return res.status(409).json({
        success: false,
        code: "HOURLY_CAPACITY_FULL",
        message: `This doctor has reached the maximum capacity of ${MAX_HOURLY_CAPACITY} bookings for the requested hour. Please select another time slot or date.`,
      });
    }

    appointment.slotDate = canonicalRescheduleDate;
    appointment.slotTime = slotTime;
    appointment.status = "rescheduled";
    appointment.reminder24hSent = false;
    appointment.reminder24hSentAt = undefined;
    appointment.reminder1hSent = false;
    appointment.reminder1hSentAt = undefined;
    if (reason) {
      appointment.medicalNotes =
        (appointment.medicalNotes ? appointment.medicalNotes + "\n" : "") +
        `Rescheduled: ${reason}`;
    }
    await appointment.save();

    try {
      dispatchNotification({
        userId: appointment.userId,
        recipientRole: "patient",
        title: "Appointment Rescheduled",
        message: `Your appointment has been rescheduled to ${canonicalRescheduleDate} at ${slotTime}.`,
        type: "appointment",
        category: "appointment",
        priority: "normal",
        refId: appointment._id.toString(),
        refModel: "Appointment",
      }).catch(() => {});

      if (appointment.doctorId) {
        dispatchNotification({
          doctorId: appointment.doctorId,
          recipientRole: "doctor",
          title: "Appointment Rescheduled",
          message: `Appointment for ${appointment.patientName} was rescheduled to ${canonicalRescheduleDate} at ${slotTime}.`,
          type: "appointment",
          category: "appointment",
          priority: "normal",
          refId: appointment._id.toString(),
          refModel: "Appointment",
        }).catch(() => {});
      }

      if (appointment.hospitalId) {
        dispatchNotification({
          hospitalId: appointment.hospitalId,
          recipientRole: "hospital_admin",
          title: "Appointment Rescheduled",
          message: `Appointment for ${appointment.patientName} was rescheduled to ${canonicalRescheduleDate} at ${slotTime}.`,
          type: "appointment",
          category: "appointment",
          priority: "normal",
          refId: appointment._id.toString(),
          refModel: "Appointment",
        }).catch(() => {});
      }
    } catch (err) {}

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

    res.status(200).json({ success: true, message: "Appointment rescheduled successfully", appointment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getAllAppointments = async (req, res) => {
  try {
    const { status, hospitalId, doctorId, search, page = 1 } = req.query;
    const defaultLimit = isSuperAdminUser(req.user) ? 1000 : 50;
    const limit = Number(req.query.limit || defaultLimit);
    const filter = {};
    if (status && status !== "all") filter.status = status;
    if (isHospitalAdminUser(req.user)) {
      if (!req.user.hospitalId) {
        return res.status(403).json({ success: false, message: "Hospital association required" });
      }
      if (hospitalId && String(hospitalId) !== String(req.user.hospitalId)) {
        return res.status(403).json({ success: false, message: "Forbidden: Cross-hospital access denied" });
      }
      filter.hospitalId = req.user.hospitalId;
    } else if (hospitalId) {
      filter.hospitalId = hospitalId;
    }
    if (doctorId) filter.doctorId = doctorId;
    if (search) {
      filter.$or = [
        { patientName: { $regex: search, $options: "i" } },
        { appointmentId: { $regex: search, $options: "i" } },
        { hospitalName: { $regex: search, $options: "i" } },
      ];
    }

    const totalCount = await appointmentModel.countDocuments(filter);
    const rawAppointments = await appointmentModel
      .find(filter)
      .populate("doctorId", "name speciality image fees hospitalName")
      .populate("hospitalId", "name phone emergencyPhone email address contact location logo")
      .populate("userId", "name email phone")
      .sort({ createdAt: -1 })
      .skip((Number(page) - 1) * limit)
      .limit(limit)
      .lean();

    const appointments = rawAppointments.map((apt) => {
      const normHosp =
        apt.hospitalId && typeof apt.hospitalId === "object"
          ? normalizeHospitalRecord(apt.hospitalId)
          : apt.hospitalId;
      return {
        ...apt,
        bookingStatus: apt.status || "pending",
        hospitalId: normHosp,
        hospitalName: normHosp?.name || apt.hospitalName || apt.doctorId?.hospitalName || "",
        hospitalPhone:
          normHosp?.phone ||
          normHosp?.contact?.reception ||
          normHosp?.contact?.phone ||
          normHosp?.emergencyPhone ||
          "",
      };
    });

    res.status(200).json({
      success: true,
      totalCount,
      count: appointments.length,
      appointments,
      appoinmtent: appointments,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getDoctorAppointments = async (req, res) => {
  try {
    const doctorId = req.params.id || req.user?.id;
    if (!doctorId || !isValidId(String(doctorId))) {
      return res.status(400).json({ success: false, message: "Valid Doctor ID is required" });
    }
    const role = String(req.user?.role || "").toLowerCase();
    if (role === "doctor" && String(req.user.id || req.user._id || "") !== String(doctorId)) {
      return res.status(403).json({ success: false, message: "Forbidden: Cross-doctor access denied" });
    }
    if (isHospitalAdminUser(req.user)) {
      const targetDoc = await doctorModel.findById(doctorId).select("hospitalId").lean();
      if (!targetDoc || String(targetDoc.hospitalId) !== String(req.user.hospitalId)) {
        return res.status(403).json({ success: false, message: "Forbidden: Cross-hospital doctor access denied" });
      }
    }

    const rawAppointments = await appointmentModel
      .find({ doctorId })
      .populate("userId", "name email phone image")
      .populate("hospitalId", "name phone emergencyPhone email address contact location logo")
      .sort({ createdAt: -1 })
      .lean();

    const appointments = rawAppointments.map((apt) => {
      const normHosp =
        apt.hospitalId && typeof apt.hospitalId === "object"
          ? normalizeHospitalRecord(apt.hospitalId)
          : apt.hospitalId;
      return {
        ...apt,
        hospitalId: normHosp,
        hospitalName: normHosp?.name || apt.hospitalName || "",
        hospitalPhone:
          normHosp?.phone ||
          normHosp?.contact?.reception ||
          normHosp?.contact?.phone ||
          normHosp?.emergencyPhone ||
          "",
      };
    });

    res.status(200).json({
      success: true,
      count: appointments.length,
      totalCount: appointments.length,
      appointments,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateAppointmentStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status: rawBodyStatus, appoinmtentStatus, reason, medicalNotes, meetingUrl } = req.body || {};
    const status = rawBodyStatus || appoinmtentStatus;
    const appointment = await appointmentModel.findById(id);
    if (!appointment) return res.status(404).json({ success: false, message: "Appointment not found" });
    const reqRole = String(req.user?.role || "").toLowerCase();
    if (reqRole === "doctor" && String(appointment.doctorId) !== String(req.user.id || req.user._id || "")) {
      return res.status(403).json({ success: false, message: "Forbidden: Cross-doctor access denied" });
    }
    if (isHospitalAdminUser(req.user) && String(appointment.hospitalId) !== String(req.user.hospitalId)) {
      return res.status(403).json({ success: false, message: "Forbidden: Cross-hospital access denied" });
    }

    const rawStatus = String(status || "").trim().toLowerCase();
    const normalizedStatus = ["cancelled", "canceled", "rejected", "reject"].includes(rawStatus)
      ? "cancel"
      : rawStatus;

    if (normalizedStatus) appointment.status = normalizedStatus;
    if (medicalNotes) appointment.medicalNotes = medicalNotes;
    else if (reason) appointment.medicalNotes = reason;
    if (meetingUrl) appointment.meetingUrl = meetingUrl;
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

    try {
      if (appointment.userId && normalizedStatus) {
        const statusTitle =
          normalizedStatus === "confirmed"
            ? "Appointment Confirmed"
            : normalizedStatus === "completed"
            ? "Consultation Completed"
            : normalizedStatus === "cancel"
            ? "Appointment Cancelled by Clinic"
            : "Appointment Status Updated";

        const statusMsg =
          normalizedStatus === "confirmed"
            ? `Your appointment on ${appointment.slotDate} at ${appointment.slotTime} has been confirmed.`
            : normalizedStatus === "completed"
            ? `Your consultation has concluded successfully.`
            : normalizedStatus === "cancel"
            ? `Your appointment on ${appointment.slotDate} at ${appointment.slotTime} was cancelled.`
            : `Your appointment status has changed to ${normalizedStatus}.`;

        dispatchNotification({
          userId: appointment.userId,
          recipientRole: "patient",
          title: statusTitle,
          message: statusMsg,
          type: "appointment",
          category: "appointment",
          priority: normalizedStatus === "cancel" ? "high" : "normal",
          refId: appointment._id.toString(),
          refModel: "Appointment",
        }).catch(() => {});
      }
    } catch (err) {}

    res.status(200).json({ success: true, message: "Appointment updated successfully", appointment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const refundAppointmentPayment = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !isValidId(id)) {
      return res.status(400).json({ success: false, message: "Valid appointment ID is required" });
    }
    const appointment = await appointmentModel.findById(id);
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found" });
    }
    if (!isSuperAdminUser(req.user)) {
      if (isHospitalAdminUser(req.user)) {
        if (String(appointment.hospitalId) !== String(req.user.hospitalId)) {
          return res.status(403).json({ success: false, message: "Forbidden: Cross-hospital access denied" });
        }
      } else {
        return res.status(403).json({ success: false, message: "Forbidden: Admin access required" });
      }
    }
    appointment.paymentStatus = "REFUNDED";
    appointment.payment = false;
    await appointment.save();
    return res.status(200).json({
      success: true,
      message: "Payment refunded successfully",
      appointment: { ...appointment.toObject(), bookingStatus: appointment.status || "pending" },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const saveAppointmentNotes = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !isValidId(id)) {
      return res.status(400).json({ success: false, message: "Valid appointment ID is required" });
    }
    const appointment = await appointmentModel.findById(id);
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found" });
    }
    const reqRole = String(req.user?.role || "").toLowerCase();
    if (reqRole === "doctor" && String(appointment.doctorId) !== String(req.user.id || req.user._id || "")) {
      return res.status(403).json({ success: false, message: "Forbidden: Cross-doctor access denied" });
    }
    if (isHospitalAdminUser(req.user) && String(appointment.hospitalId) !== String(req.user.hospitalId)) {
      return res.status(403).json({ success: false, message: "Forbidden: Cross-hospital access denied" });
    }
    const { diagnosis, prescription, medicalNotes, followUpAdvice } = req.body || {};
    if (diagnosis !== undefined) appointment.diagnosis = String(diagnosis);
    if (prescription !== undefined) appointment.prescription = String(prescription);
    if (medicalNotes !== undefined) appointment.medicalNotes = String(medicalNotes);
    if (followUpAdvice !== undefined) appointment.followUpAdvice = String(followUpAdvice);
    await appointment.save();
    return res.status(200).json({
      success: true,
      message: "Clinical notes saved successfully",
      appointment,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getAvailableSlots = async (req, res) => {
  try {
    const doctorId = req.params.doctorId || req.params.id;
    if (!doctorId || !isValidId(doctorId)) {
      return res.status(400).json({ success: false, message: "Valid Doctor ID is required" });
    }

    const doctor = await doctorModel.findById(doctorId);
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found" });
    }

    // Determine target date (default to today DD-MM-YYYY if omitted)
    const rawDate = req.query.date || req.query.slotDate || req.body?.date || req.body?.slotDate;
    const todayStr = normalizeDateDDMMYYYY(new Date());
    const targetDate = rawDate ? String(rawDate).trim() : todayStr;

    const result = await generateDoctorSlotsForDate(doctor, targetDate);

    return res.status(200).json({
      success: true,
      doctorId,
      date: targetDate,
      slotDate: targetDate,
      availableSlots: result.availableSlots || [],
      totalSlots: result.totalSlots ?? (result.availableSlots ? result.availableSlots.length : 0),
      hourlyCapacity: result.hourlyCapacity || {},
      reason: result.reason,
      data: {
        doctorId,
        date: targetDate,
        slots: result.availableSlots || [],
        hourlyCapacity: result.hourlyCapacity || {},
        reason: result.reason,
      },
    });
  } catch (error) {
    console.error("[getAvailableSlots Error]:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const validateSlot = async (req, res) => {
  try {
    const doctorId = req.params.doctorId || req.params.id;
    const { slotDate, slotTime } = req.body || {};

    if (!doctorId || !isValidId(doctorId) || !slotDate || !slotTime) {
      return res.status(400).json({
        success: false,
        message: "Valid doctorId, slotDate, and slotTime are required",
      });
    }

    const doctor = await doctorModel.findById(doctorId);
    if (!doctor) {
      return res.status(404).json({ success: false, message: "Doctor not found" });
    }

    if (!doctor.isActive || doctor.available === false) {
      return res.status(200).json({
        success: true,
        available: false,
        reason: "Doctor is currently unavailable",
      });
    }

    const slotData = await generateDoctorSlotsForDate(doctor, slotDate);
    const isSlotAvailable = (slotData.availableSlots || []).includes(slotTime);

    if (!isSlotAvailable) {
      return res.status(200).json({
        success: true,
        available: false,
        reason: slotData.reason || "Selected slot is not available or has already passed",
      });
    }

    const hourlyBookings = await getHourlyBookingCount(doctor._id, slotDate, slotTime);
    if (hourlyBookings >= MAX_HOURLY_CAPACITY) {
      return res.status(200).json({
        success: true,
        available: false,
        reason: `Hourly capacity limit of ${MAX_HOURLY_CAPACITY} bookings reached for this time slot`,
      });
    }

    return res.status(200).json({
      success: true,
      available: true,
      message: "Slot is available for booking",
    });
  } catch (error) {
    console.error("[validateSlot Error]:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getHealthWallet = async (req, res) => {
  try {
    const userId = req.user.id || req.user._id;
    const {
      familyMemberId,
      category,
      search,
      sort = "newest",
      page = 1,
      limit = 50,
      startDate,
      endDate,
      fromDate,
      toDate,
    } = req.query;

    const query = { userId };
    if (familyMemberId && familyMemberId !== "all") {
      query.familyMemberId = familyMemberId;
    }

    const appointments = await appointmentModel
      .find(query)
      .populate("doctorId", "name speciality qualification image")
      .populate("hospitalId", "name address city phone")
      .sort({ createdAt: sort === "oldest" ? 1 : -1 });

    // Also fetch patient-uploaded digital health documents
    const docQuery = { userId, isArchived: { $ne: true } };
    if (familyMemberId && familyMemberId !== "all") {
      docQuery.familyMemberId = familyMemberId;
    }
    const healthDocs = await healthDocumentModel
      .find(docQuery)
      .populate("doctorId", "name speciality qualification image")
      .populate("hospitalId", "name address city phone")
      .sort({ createdAt: sort === "oldest" ? 1 : -1 });

    const user = await userModel.findById(userId);

    const prescriptions = [];
    const reports = [];
    const bills = [];
    const consultations = [];
    const records = [];
    const passes = [];
    const allItems = [];

    for (const appt of appointments) {
      const doc = appt.doctorId || {};
      const hosp = appt.hospitalId || {};

      const baseItem = {
        appointmentId: appt.appointmentId || appt._id.toString(),
        displayAppointmentId: appt.displayAppointmentId || appt.appointmentId,
        date: appt.slotDate,
        time: appt.slotTime,
        timestamp: new Date(appt.createdAt || Date.now()).getTime(),
        status: appt.status,
        patientName: appt.patientName,
        patientRelationship: appt.familyRelationship || "Self",
        familyMemberId: appt.familyMemberId || null,
        doctor: {
          _id: doc._id?.toString() || "",
          name: doc.name || appt.doctorName || "Specialist",
          speciality: doc.speciality || "General",
          qualification: doc.qualification || "MBBS",
          image: doc.image || "",
        },
        hospital: {
          _id: hosp._id?.toString() || "",
          name: hosp.name || appt.hospitalName || "HealPoint Hospital",
          address: hosp.address || "",
          city: hosp.city || "",
          phone: hosp.phone || "",
        },
      };

      // 1. Consultation item
      const consultItem = {
        ...baseItem,
        id: `consult_${appt._id}`,
        type: "consultation",
        category: "consultations",
        title: `${appt.consultationType === "video" ? "Video Consultation" : "In-Person Clinic Visit"} - ${baseItem.doctor.name}`,
        consultationType: appt.consultationType,
        consultationMode: appt.consultationMode,
        meetingUrl: appt.meetingUrl,
        meetingStatus: appt.meetingStatus,
        consultationStatus: appt.consultationStatus,
        hasPrescription: Boolean(appt.prescription || (appt.medicines && appt.medicines.length > 0)),
        reportsCount: appt.medicalReports?.length || 0,
      };
      consultations.push(consultItem);
      allItems.push(consultItem);

      // 2. Prescription item
      if (appt.prescription || (appt.medicines && appt.medicines.length > 0)) {
        const rxItem = {
          ...baseItem,
          id: `rx_${appt._id}`,
          type: "prescription",
          category: "prescriptions",
          title: `Digital Prescription - ${baseItem.doctor.name}`,
          diagnosis: appt.diagnosis,
          prescription: appt.prescription,
          medicines: appt.medicines || [],
          followUpAdvice: appt.followUpAdvice,
          isDigitallySigned: true,
        };
        prescriptions.push(rxItem);
        allItems.push(rxItem);
      }

      // 3. Reports
      if (appt.medicalReports && appt.medicalReports.length > 0) {
        appt.medicalReports.forEach((rep, idx) => {
          const repItem = {
            ...baseItem,
            id: `rep_${appt._id}_${idx}`,
            type: "report",
            category: "reports",
            title: rep.name || `Medical Lab Report - ${baseItem.doctor.name}`,
            url: rep.url,
            reportType: rep.type || "application/pdf",
            uploadedAt: rep.uploadedAt ? new Date(rep.uploadedAt).toISOString() : new Date().toISOString(),
          };
          reports.push(repItem);
          allItems.push(repItem);
        });
      }

      // 4. Bills & Receipts
      if (appt.amount > 0 || appt.billing) {
        const billItem = {
          ...baseItem,
          id: `bill_${appt._id}`,
          type: "bill",
          category: "bills",
          title: `Invoice & Receipt - ${baseItem.doctor.name}`,
          amount: appt.amount || appt.billing?.totalAmount || 0,
          currency: "INR",
          paymentMethod: appt.paymentMethod,
          paymentStatus: appt.paymentStatus,
          razorpayOrderId: appt.razorpayOrderId || null,
          razorpayPaymentId: appt.razorpayPaymentId || null,
          billing: appt.billing,
        };
        bills.push(billItem);
        allItems.push(billItem);
      }

      // 5. Clinical EMR Record
      if (appt.diagnosis || appt.medicalNotes || appt.vitals?.bloodPressure) {
        const recordItem = {
          ...baseItem,
          id: `rec_${appt._id}`,
          type: "record",
          category: "records",
          title: `EMR Clinical Encounter - ${baseItem.doctor.name}`,
          diagnosis: appt.diagnosis,
          medicalNotes: appt.medicalNotes,
          vitals: appt.vitals,
        };
        records.push(recordItem);
        allItems.push(recordItem);
      }

      // 6. Hospital Passes
      if (appt.queueToken || appt.checkedIn || appt.status === "confirmed" || appt.status === "pending") {
        const passItem = {
          ...baseItem,
          id: `pass_${appt._id}`,
          type: "pass",
          category: "passes",
          title: `Digital Hospital Pass - ${baseItem.hospital.name}`,
          queueToken: appt.queueToken || null,
          queueStatus: appt.queueStatus,
          checkedIn: appt.checkedIn,
          checkInAt: appt.checkInAt ? new Date(appt.checkInAt).toISOString() : null,
        };
        passes.push(passItem);
        allItems.push(passItem);
      }
    }

    // Process uploaded health documents
    for (const doc of healthDocs) {
      const docDoctor = doc.doctorId || {};
      const docHospital = doc.hospitalId || {};

      const baseDocItem = {
        id: `doc_${doc._id}`,
        _id: doc._id.toString(),
        appointmentId: doc.appointmentId || "",
        displayAppointmentId: doc.appointmentId ? `DOC-${doc.appointmentId.slice(-6).toUpperCase()}` : "",
        date: doc.documentDate || (doc.createdAt ? new Date(doc.createdAt).toISOString().split("T")[0] : ""),
        time: "",
        timestamp: new Date(doc.createdAt || Date.now()).getTime(),
        status: doc.processingStatus || "processed",
        statusLabel: doc.category.replace(/_/g, " ").toUpperCase(),
        patientName: user?.name || "Patient",
        patientRelationship: "Self",
        familyMemberId: doc.familyMemberId?.toString() || null,
        doctor: {
          _id: docDoctor._id?.toString() || (doc.doctorId ? String(doc.doctorId) : ""),
          name: docDoctor.name || doc.doctorName || doc.extractedMetadata?.doctorName || "Treating Doctor",
          speciality: docDoctor.speciality || "General",
          qualification: docDoctor.qualification || "",
          image: docDoctor.image || "",
        },
        hospital: {
          _id: docHospital._id?.toString() || (doc.hospitalId ? String(doc.hospitalId) : ""),
          name: docHospital.name || doc.hospitalName || doc.extractedMetadata?.hospitalName || "HealPoint Health",
          address: docHospital.address || "",
          city: docHospital.city || "",
          phone: docHospital.phone || "",
        },
        title: doc.title,
        url: doc.fileUrl || (doc.fileData?.length < 2000 ? doc.fileData : `/api/v1/document/${doc._id}/view`),
        reportType: doc.category,
        mimeType: doc.mimeType || "application/pdf",
        size: doc.size || doc.fileSize || 0,
        notes: doc.notes || "",
        extractedMetadata: doc.extractedMetadata,
        userCorrections: doc.userCorrections,
        processingStatus: doc.processingStatus,
        confidence: doc.confidence,
      };

      if (doc.category === "prescription") {
        const item = { ...baseDocItem, type: "prescription", category: "prescriptions" };
        prescriptions.push(item);
        allItems.push(item);
      } else if (doc.category === "lab_report" || doc.category === "diagnostic_report" || doc.category === "radiology") {
        const item = { ...baseDocItem, type: "report", category: "reports" };
        reports.push(item);
        allItems.push(item);
      } else if (doc.category === "billing_receipt") {
        const item = { ...baseDocItem, type: "bill", category: "bills" };
        bills.push(item);
        allItems.push(item);
      } else if (doc.category === "consultation_history") {
        const item = { ...baseDocItem, type: "consultation", category: "consultations" };
        consultations.push(item);
        allItems.push(item);
      } else {
        const item = { ...baseDocItem, type: "record", category: "records" };
        records.push(item);
        allItems.push(item);
      }
    }

    // Sort allItems chronologically
    allItems.sort((a, b) => (sort === "oldest" ? a.timestamp - b.timestamp : b.timestamp - a.timestamp));

    // Filter by category if requested
    let filteredItems = allItems;
    if (category && category !== "all") {
      filteredItems = allItems.filter((it) => it.category === category);
    }

    // Date range filter
    const rangeStart = startDate || fromDate;
    const rangeEnd = endDate || toDate;
    if (rangeStart || rangeEnd) {
      filteredItems = filteredItems.filter((it) => {
        const itTime = it.timestamp;
        if (rangeStart && itTime < new Date(rangeStart).getTime()) return false;
        if (rangeEnd && itTime > new Date(rangeEnd).getTime()) return false;
        return true;
      });
    }

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filteredItems = filteredItems.filter(
        (it) =>
          it.title.toLowerCase().includes(q) ||
          it.doctor.name.toLowerCase().includes(q) ||
          it.hospital.name.toLowerCase().includes(q) ||
          (it.diagnosis && it.diagnosis.toLowerCase().includes(q)) ||
          (it.notes && it.notes.toLowerCase().includes(q))
      );
    }

    const counts = {
      prescriptions: prescriptions.length,
      reports: reports.length,
      bills: bills.length,
      consultations: consultations.length,
      records: records.length,
      passes: passes.length,
      appointments: appointments.length,
      documents: healthDocs.length,
      total: allItems.length,
    };

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;
    const paginatedItems = filteredItems.slice(skip, skip + limitNum);
    const totalPages = Math.ceil(filteredItems.length / limitNum) || 1;

    return res.status(200).json({
      success: true,
      counts,
      patient: {
        _id: user?._id?.toString() || userId,
        name: user?.name || "Patient",
        phone: user?.phone || "",
        email: user?.email || "",
      },
      wallet: {
        prescriptions,
        reports,
        bills,
        consultations,
        records,
        passes,
      },
      items: paginatedItems,
      pagination: {
        page: pageNum,
        limit: limitNum,
        totalItems: filteredItems.length,
        totalPages,
        hasMore: pageNum < totalPages,
      },
    });
  } catch (error) {
    console.error("[getHealthWallet Error]:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getPatientMedicalHistory = async (req, res) => {
  try {
    const userId = req.user.id || req.user._id;
    const { familyMemberId } = req.query;

    const query = { userId };
    if (familyMemberId && familyMemberId !== "all") {
      query.familyMemberId = familyMemberId;
    }

    const appointments = await appointmentModel
      .find(query)
      .populate("doctorId", "name speciality qualification image")
      .populate("hospitalId", "name address city phone")
      .sort({ createdAt: -1 });

    const prescriptions = appointments.filter(
      (a) => a.prescription || (a.medicines && a.medicines.length > 0)
    );

    const consultations = appointments;
    const labReports = [];
    appointments.forEach((a) => {
      if (a.medicalReports && a.medicalReports.length > 0) {
        a.medicalReports.forEach((r) => {
          labReports.push({
            ...r.toObject(),
            appointmentId: a._id,
            doctorName: a.doctorId?.name || a.doctorName,
            hospitalName: a.hospitalId?.name || a.hospitalName,
            date: a.slotDate,
          });
        });
      }
    });

    return res.status(200).json({
      success: true,
      prescriptions,
      consultations,
      labReports,
      timeline: appointments,
    });
  } catch (error) {
    console.error("[getPatientMedicalHistory Error]:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

import {
  getPatientMedicationReminders as getPatientMedicationRemindersReal,
  createMedicationReminder as createMedicationReminderReal,
  recordMedicationAction as recordMedicationActionReal,
  deleteMedicationReminder as deleteMedicationReminderReal,
} from "./medicationReminderController.js";

export const getPatientMedicationReminders = async (req, res) => {
  return getPatientMedicationRemindersReal(req, res);
};

export const updateMedicationDoseStatus = async (req, res) => {
  req.params = req.params || {};
  if (req.body?.reminderId && !req.params.reminderId) {
    req.params.reminderId = req.body.reminderId;
  }
  return recordMedicationActionReal(req, res);
};

export const createMedicationReminder = async (req, res) => {
  return createMedicationReminderReal(req, res);
};

export const deleteMedicationReminder = async (req, res) => {
  return deleteMedicationReminderReal(req, res);
};

export const triggerAppointmentReminders = async (req, res) => {
  try {
    const results = await processAppointmentReminders();
    return res.status(200).json({
      success: true,
      message: "Appointment reminder check pass completed",
      results,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};



/**
 * Get Patient Follow-Ups & Care Continuity Overview
 * GET /api/v1/appointment/patient/follow-ups
 */
export const getPatientFollowUps = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }

    const user = await userModel.findById(userId).lean();
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const { familyMemberId, status, search } = req.query;

    const query = {
      $or: [{ userId: user._id }, { patientId: user._id }],
    };

    if (familyMemberId && familyMemberId !== "all") {
      if (mongoose.Types.ObjectId.isValid(familyMemberId)) {
        query.familyMemberId = new mongoose.Types.ObjectId(familyMemberId);
      } else {
        query.familyMemberId = familyMemberId;
      }
    }

    const appointments = await appointmentModel
      .find(query)
      .populate("doctorId", "name speciality image qualification phone hospitalName fees")
      .populate("hospitalId", "name location contact logo")
      .sort({ createdAt: -1 })
      .lean();

    let followUps = appointments
      .filter((appt) => appt.status === "completed" || appt.followUpAdvice || appt.status === "confirmed")
      .map((appt) => {
        const doc = appt.doctorId || {};
        const hosp = appt.hospitalId || {};

        let followUpStatus = "pending_booking";
        if (appt.status === "completed") {
          followUpStatus = "pending_booking";
        } else if (appt.status === "confirmed") {
          followUpStatus = "scheduled";
        }

        const hasPrescription = Boolean(appt.prescription || (appt.medicines && appt.medicines.length > 0));
        const hasReports = Boolean(appt.medicalReports && appt.medicalReports.length > 0);

        return {
          _id: appt._id.toString(),
          appointmentId: appt._id.toString(),
          displayAppointmentId:
            appt.displayAppointmentId ||
            appt.appointmentId ||
            `APT-${appt._id.toString().slice(-6).toUpperCase()}`,
          patientName: appt.patientName || user.name,
          patientPhone: appt.patientPhone || user.phone,
          familyMemberId: appt.familyMemberId?.toString() || null,
          familyRelationship: appt.familyRelationship || "Self",
          doctorId: doc._id?.toString() || appt.doctorId?.toString(),
          doctorName: doc.name || "Doctor",
          doctorSpecialty: doc.speciality || "Specialist",
          doctorImage: doc.image || "",
          hospitalId: hosp._id?.toString() || appt.hospitalId?.toString(),
          hospitalName: hosp.name || appt.hospitalName || "HealPoint Hospital",
          consultationDate: appt.slotDate,
          consultationTime: appt.slotTime,
          consultationType: appt.consultationType || "clinic",
          consultationStatus: appt.consultationStatus || "completed",
          status: followUpStatus,
          diagnosis: appt.diagnosis || "Clinical Consultation",
          advice:
            appt.followUpAdvice ||
            appt.medicalNotes ||
            "Continue prescribed regimen and schedule follow-up if symptoms persist.",
          recommendedFollowUpDate: appt.slotDate,
          hasPrescription,
          hasReports,
          reportStatus: hasReports ? "available" : "none",
          medicines: appt.medicines || [],
          isEligibleForRebook: true,
        };
      });

    if (status && status !== "all") {
      followUps = followUps.filter((f) => f.status === status);
    }

    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      followUps = followUps.filter(
        (f) =>
          f.doctorName?.toLowerCase().includes(q) ||
          f.doctorSpecialty?.toLowerCase().includes(q) ||
          f.diagnosis?.toLowerCase().includes(q) ||
          f.hospitalName?.toLowerCase().includes(q)
      );
    }

    const total = followUps.length;
    const pendingBooking = followUps.filter((f) => f.status === "pending_booking").length;
    const scheduled = followUps.filter((f) => f.status === "scheduled").length;
    const completed = followUps.filter((f) => f.status === "completed").length;

    const latestCompleted = appointments.find((a) => a.status === "completed") || appointments[0] || null;
    let latestCompletedConsultation = null;
    if (latestCompleted) {
      const lDoc = latestCompleted.doctorId || {};
      const lHosp = latestCompleted.hospitalId || {};
      latestCompletedConsultation = {
        appointmentId: latestCompleted._id.toString(),
        displayAppointmentId:
          latestCompleted.displayAppointmentId ||
          latestCompleted.appointmentId ||
          `APT-${latestCompleted._id.toString().slice(-6).toUpperCase()}`,
        doctorId: lDoc._id?.toString() || latestCompleted.doctorId?.toString(),
        doctorName: lDoc.name || "Doctor",
        doctorSpecialty: lDoc.speciality || "Specialist",
        hospitalName: lHosp.name || latestCompleted.hospitalName || "HealPoint Hospital",
        slotDate: latestCompleted.slotDate,
        slotTime: latestCompleted.slotTime,
        consultationType: latestCompleted.consultationType || "clinic",
        hasPrescription: Boolean(latestCompleted.prescription || (latestCompleted.medicines && latestCompleted.medicines.length > 0)),
        hasReports: Boolean(latestCompleted.medicalReports && latestCompleted.medicalReports.length > 0),
        reportStatus: latestCompleted.medicalReports && latestCompleted.medicalReports.length > 0 ? "available" : "none",
      };
    }

    let activeState = "No Active Follow-Up";
    let smartNextAction = {
      key: "book_visit",
      label: "Book Consultation",
      description: "Schedule an appointment with a verified healthcare specialist.",
      variant: "primary",
      icon: "calendar-outline",
      route: "/doctors",
    };

    if (scheduled > 0) {
      activeState = "Follow-Up Scheduled";
      smartNextAction = {
        key: "view_scheduled",
        label: "View Scheduled Appointments",
        description: "You have a confirmed follow-up visit scheduled.",
        variant: "secondary",
        icon: "checkmark-circle-outline",
        route: "/appointments",
      };
    } else if (pendingBooking > 0) {
      activeState = "Follow-Up Required";
      smartNextAction = {
        key: "book_followup",
        label: "Book Recommended Follow-Up",
        description: "Your doctor recommended a follow-up consultation.",
        variant: "primary",
        icon: "repeat-outline",
        route: "/appointments",
      };
    } else if (latestCompletedConsultation?.hasPrescription) {
      activeState = "Prescription Available";
      smartNextAction = {
        key: "view_prescription",
        label: "View Prescribed Medicines",
        description: "Check your medication schedule and dosage instructions.",
        variant: "secondary",
        icon: "document-text-outline",
        route: "/health/prescriptions",
      };
    } else if (latestCompletedConsultation) {
      activeState = "Consultation Completed";
    }

    const continuityOverview = {
      activeState,
      smartNextAction,
      latestCompletedConsultation,
      stats: {
        totalFollowUps: total,
        pendingBooking,
        scheduled,
        completed,
        activeReferrals: 0,
        activeHandovers: 0,
      },
    };

    return res.status(200).json({
      success: true,
      followUps,
      stats: {
        total,
        pendingBooking,
        scheduled,
        completed,
      },
      continuityOverview,
      patient: {
        _id: user._id.toString(),
        name: user.name || "Patient",
        familyMembers: user.familyMembers || [],
      },
    });
  } catch (error) {
    console.error("[getPatientFollowUps Error]:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};


// ==========================================
// PRE-CONSULTATION PREPARATION CONTROLLERS (Task 5)
// ==========================================

export const getAppointmentPreparation = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ success: false, message: "Appointment ID is required" });
    }

    const query = isValidId(id) ? { _id: id } : { appointmentId: id };
    const appointment = await appointmentModel
      .findOne(query)
      .populate("doctorId")
      .populate("hospitalId")
      .populate("userId", "name email phone gender dob");

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: "No preparation instructions are currently available for this booking.",
      });
    }

    const doc = appointment.doctorId || {};
    const hosp = appointment.hospitalId || {};
    const usr = appointment.userId || {};

    const prep = appointment.preparation || {
      checklistCompleted: ["check_datetime"],
      instructionsAcknowledged: false,
      patientQuestions: [],
      symptomsNotes: "",
      privatePatientNotes: "",
    };

    const todayISTDDMMYYYY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" })
      .format(new Date())
      .split("-")
      .reverse()
      .join("-");
    const isToday = appointment.slotDate ? appointment.slotDate === todayISTDDMMYYYY : false;

    let smartNextAction = {
      key: "PREPARE_DOCS",
      label: "Upload Clinical Documents",
      description: "Attach past medical summaries or diagnostic test reports.",
      route: "/health/records",
      variant: "outline",
    };

    if (appointment.paymentStatus !== "paid" && appointment.status !== "cancelled") {
      smartNextAction = {
        key: "PAY_NOW",
        label: "Complete Payment",
        description: "Confirm consultation fee to lock your slot.",
        route: `/payment/${appointment._id}`,
        variant: "primary",
      };
    } else if (appointment.consultationType === "online" && (appointment.status === "confirmed" || appointment.status === "in_progress")) {
      smartNextAction = {
        key: "JOIN_CONSULTATION",
        label: "Join Online Consultation",
        description: "Your doctor consultation room is ready.",
        route: `/consultation/${appointment._id}`,
        variant: "primary",
      };
    } else if (appointment.status === "confirmed" || appointment.status === "scheduled") {
      smartNextAction = {
        key: "CHECK_IN_READY",
        label: "View Appointment Pass",
        description: "Present QR digital pass at clinic reception.",
        route: `/appointment/pass/${appointment._id}`,
        variant: "primary",
      };
    }

    const responseData = {
      success: true,
      isToday,
      checkInEligible: true,
      doctorAccepted: true,
      smartNextAction,
      appointment: {
        _id: String(appointment._id),
        appointmentId: appointment.appointmentId || `APT-${String(appointment._id).slice(-8).toUpperCase()}`,
        slotDate: appointment.slotDate,
        slotTime: appointment.slotTime,
        status: appointment.status,
        statusLabel: appointment.status ? appointment.status.charAt(0).toUpperCase() + appointment.status.slice(1) : "Scheduled",
        paymentStatus: appointment.paymentStatus || "unpaid",
        consultationType: appointment.consultationType || "clinic",
        meetingUrl: appointment.meetingUrl || "",
        meetingStatus: appointment.meetingStatus || "not_created",
        consultationStatus: appointment.consultationStatus || "waiting",
        queueToken: appointment.queueToken || `Q-${String(appointment._id).slice(-3)}`,
        checkedIn: Boolean(appointment.checkedIn),
        hospitalId: hosp._id ? String(hosp._id) : undefined,
        doctorId: doc._id ? String(doc._id) : undefined,
      },
      patient: {
        name: usr.name || "Patient",
        phone: usr.phone || "",
        isFamilyMember: Boolean(appointment.patientRelationship && appointment.patientRelationship !== "Self"),
        relationship: appointment.patientRelationship || "Self",
        familyMemberId: appointment.familyMemberId || null,
        gender: usr.gender || "Not specified",
      },
      doctor: {
        _id: doc._id ? String(doc._id) : "",
        name: doc.name || appointment.doctorName || "Doctor",
        speciality: doc.speciality || "General Physician",
        department: doc.department || "General OPD",
        hospitalName: hosp.name || doc.hospitalName || "Hospital Profile",
        image: doc.image || "",
        phone: doc.phone || "",
        email: doc.email || "",
      },
      hospital: {
        _id: hosp._id ? String(hosp._id) : "",
        name: hosp.name || appointment.hospitalName || "Hospital Profile",
        address: hosp.address || hosp.location?.address || "Innovation Blvd, Tech City",
        city: hosp.city || hosp.location?.city || "Ahmedabad",
        phone: hosp.phone || "",
        emergency: hosp.emergencyPhone || hosp.contact?.emergency || "",
      },
      preparation: {
        checklistCompleted: prep.checklistCompleted || [],
        instructionsAcknowledged: Boolean(prep.instructionsAcknowledged),
        patientQuestions: prep.patientQuestions || [],
        symptomsNotes: prep.symptomsNotes || "",
        privatePatientNotes: prep.privatePatientNotes || "",
      },
      checklist: [
        {
          key: "check_datetime",
          title: "Verify Consultation Slot & Timing",
          description: "Confirm your appointment date and clinic arrival time.",
          completed: (prep.checklistCompleted || []).includes("check_datetime"),
          required: true,
        },
        {
          key: "prepare_questions",
          title: "Prepare Questions for Doctor",
          description: "List symptoms, allergies, or questions you wish to discuss.",
          completed: (prep.patientQuestions || []).length > 0 || (prep.checklistCompleted || []).includes("prepare_questions"),
          required: false,
        },
        {
          key: "upload_documents",
          title: "Attach Prior Prescriptions or Lab Reports",
          description: "Upload past medical tests for doctor review.",
          completed: (prep.checklistCompleted || []).includes("upload_documents"),
          required: false,
        },
        {
          key: "read_instructions",
          title: "Acknowledge Consultation Guidelines",
          description: "Review clinic consultation guidelines and safety standards.",
          completed: Boolean(prep.instructionsAcknowledged),
          required: true,
        },
      ],
      readiness: {
        isReady: true,
        score: Math.min(100, 40 + ((prep.checklistCompleted || []).length * 15)),
        summary: "Pre-consultation profile loaded successfully.",
      },
      instructions: {
        general: "Please arrive 10-15 minutes prior to your allocated slot for smooth token verification.",
        video: "Ensure you are in a quiet, well-lit room with steady internet connectivity.",
        items: [
          "Keep existing prescriptions and medication boxes nearby.",
          "Note down key symptom timeline and triggers.",
          "Present your digital pass QR code at the hospital check-in counter.",
        ],
      },
      documents: [],
      previousHistory: [],
    };

    return res.status(200).json(responseData);
  } catch (error) {
    console.error("[getAppointmentPreparation Error]:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const saveAppointmentQuestions = async (req, res) => {
  try {
    const { id } = req.params;
    const { questions, question, sharedWithDoctor = true } = req.body || {};

    const query = isValidId(id) ? { _id: id } : { appointmentId: id };
    const appointment = await appointmentModel.findOne(query);
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found" });
    }

    if (!appointment.preparation) {
      appointment.preparation = {};
    }

    let existingQuestions = appointment.preparation.patientQuestions || [];

    if (Array.isArray(questions)) {
      existingQuestions = questions;
    } else if (question && typeof question === "string" && question.trim()) {
      existingQuestions.push({
        question: question.trim(),
        sharedWithDoctor: Boolean(sharedWithDoctor),
        createdAt: new Date(),
      });
    }

    appointment.preparation.patientQuestions = existingQuestions;
    appointment.markModified("preparation");
    await appointment.save();

    return res.status(200).json({
      success: true,
      message: "Questions updated successfully.",
      patientQuestions: existingQuestions,
      preparation: appointment.preparation,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const updatePreparationChecklist = async (req, res) => {
  try {
    const { id } = req.params;
    const { checklistCompleted, instructionsAcknowledged, symptomsNotes, privatePatientNotes } = req.body || {};

    const query = isValidId(id) ? { _id: id } : { appointmentId: id };
    const appointment = await appointmentModel.findOne(query);
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found" });
    }

    if (!appointment.preparation) {
      appointment.preparation = {};
    }

    if (Array.isArray(checklistCompleted)) {
      appointment.preparation.checklistCompleted = checklistCompleted;
    }
    if (typeof instructionsAcknowledged === "boolean") {
      appointment.preparation.instructionsAcknowledged = instructionsAcknowledged;
    }
    if (typeof symptomsNotes === "string") {
      appointment.preparation.symptomsNotes = symptomsNotes;
    }
    if (typeof privatePatientNotes === "string") {
      appointment.preparation.privatePatientNotes = privatePatientNotes;
    }

    appointment.markModified("preparation");
    await appointment.save();

    return res.status(200).json({
      success: true,
      message: "Preparation updated successfully.",
      preparation: appointment.preparation,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};


// ==========================================
// [Part 18] SMART SCHEDULING & WAITLIST ENGINE
// ==========================================

export const getSmartSlotSuggestions = async (req, res) => {
  try {
    const doctorId = req.params.doctorId || req.params.id;
    if (!doctorId || !isValidId(doctorId)) {
      return res.status(400).json({ success: false, message: "Valid Doctor ID is required" });
    }
    const doctor = await doctorModel.findById(doctorId);
    if (!doctor) return res.status(404).json({ success: false, message: "Doctor not found" });

    const rawDate = req.query.date || req.query.slotDate || normalizeDateDDMMYYYY(new Date());
    const targetDate = String(rawDate).trim();

    const suggestions = await getSmartSlotSuggestionsHelper(doctor, targetDate);
    return res.status(200).json({
      success: true,
      doctorId,
      targetDate,
      ...suggestions,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const registerWaitlist = async (req, res) => {
  try {
    const { doctorId, preferredDate, preferredTimeSlot, notes } = req.body || {};
    if (!doctorId || !isValidId(doctorId) || !preferredDate) {
      return res.status(400).json({
        success: false,
        message: "doctorId and preferredDate are required",
      });
    }

    const doctor = await doctorModel.findById(doctorId).populate("hospitalId");
    if (!doctor) return res.status(404).json({ success: false, message: "Doctor not found" });

    const user = await userModel.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    const existingWaitlist = await waitlistModel.findOne({
      userId: req.user.id,
      doctorId,
      preferredDate,
      status: { $in: ["active", "notified"] },
    });

    if (existingWaitlist) {
      return res.status(400).json({
        success: false,
        message: "You are already on the waitlist for this doctor and date",
        waitlist: existingWaitlist,
      });
    }

    const newWaitlist = await waitlistModel.create({
      userId: req.user.id,
      patientName: user.name,
      patientPhone: user.phone || "",
      doctorId: doctor._id,
      doctorName: doctor.name,
      hospitalId: doctor.hospitalId?._id || doctor.hospitalId,
      hospitalName: doctor.hospitalId?.name || doctor.hospitalName || "HealPoint Medical Center",
      department: doctor.department || doctor.speciality || "General Medicine",
      preferredDate,
      preferredTimeSlot: preferredTimeSlot || "any",
      notes: notes || "",
      status: "active",
    });

    return res.status(201).json({
      success: true,
      message: "Successfully joined appointment waitlist. You will be notified as soon as a slot opens.",
      waitlist: newWaitlist,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getUserWaitlist = async (req, res) => {
  try {
    const entries = await waitlistModel
      .find({ userId: req.user.id })
      .populate("doctorId", "name speciality image rating fees")
      .populate("hospitalId", "name location")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: entries.length,
      waitlist: entries,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const cancelWaitlist = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !isValidId(id)) {
      return res.status(400).json({ success: false, message: "Valid waitlist ID is required" });
    }

    const entry = await waitlistModel.findOne({ _id: id, userId: req.user.id });
    if (!entry) return res.status(404).json({ success: false, message: "Waitlist entry not found" });

    entry.status = "cancelled";
    await entry.save();

    return res.status(200).json({
      success: true,
      message: "Waitlist entry cancelled successfully",
      waitlist: entry,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getDoctorWaitlist = async (req, res) => {
  try {
    const doctorId = req.params.doctorId || req.params.id || req.user?.id;
    if (!doctorId || !isValidId(doctorId)) {
      return res.status(400).json({ success: false, message: "Valid Doctor ID is required" });
    }

    const { date, status } = req.query;
    const query = { doctorId };
    if (date) query.preferredDate = date;
    if (status && status !== "all") query.status = status;

    const entries = await waitlistModel
      .find(query)
      .populate("userId", "name phone email")
      .sort({ priority: -1, createdAt: 1 });

    return res.status(200).json({
      success: true,
      count: entries.length,
      waitlist: entries,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getHospitalWaitlistOverview = async (req, res) => {
  try {
    const hospitalId = req.params.hospitalId || req.user?.hospitalId;
    if (!hospitalId || !isValidId(hospitalId)) {
      return res.status(400).json({ success: false, message: "Valid Hospital ID is required" });
    }

    const entries = await waitlistModel
      .find({ hospitalId })
      .populate("doctorId", "name speciality department")
      .populate("userId", "name phone")
      .sort({ createdAt: -1 })
      .limit(100);

    const summary = {
      total: entries.length,
      active: entries.filter((e) => e.status === "active").length,
      notified: entries.filter((e) => e.status === "notified").length,
      booked: entries.filter((e) => e.status === "booked").length,
    };

    return res.status(200).json({
      success: true,
      summary,
      waitlist: entries,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
