import express from "express";
import multer from "multer";
import {
  hospitalAdminLogin,
  changeHospitalAdminPassword,
  getDashboard,
  getHospitalProfile,
  updateHospitalProfile,
  getHospitalDoctors,
  createHospitalDoctor,
  updateHospitalDoctor,
  updateHospitalDoctorAvailability,
  updateHospitalDoctorSlots,
  updateHospitalDoctorStatus,
  deleteHospitalDoctor,
  getHospitalAppointments,
  updateHospitalAppointmentStatus,
  cancelHospitalAppointment,
  rescheduleHospitalAppointment,
  getHospitalPatients,
  getHospitalDepartments,
  createHospitalDepartment,
  updateHospitalDepartment,
  deleteHospitalDepartment,
  getHospitalDepartmentDoctors,
  getHospitalReviews,
  getHospitalGallery,
  getHospitalComplianceOverview,
  getHospitalAuditTrail,
  getHospitalClinicalGovernance,
  getHospitalSecurityEvents,
  getHospitalDataAccessGovernance,
  exportHospitalComplianceCSV,
  getHospitalSchedulingOverview,
  checkDoctorScheduleConflicts,
  saveDoctorSchedule,
  getDoctorCalendar,
  addDoctorLeave,
  deleteDoctorLeave,
} from "../controllers/hospitalAdminController.js";
import { authenticate, enforceHospitalScope, requireHospitalPermission } from "../middlewares/authMiddlewares.js";

const router = express.Router();

const uploadProfileMedia = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
}).fields([
  { name: "logo", maxCount: 1 },
  { name: "coverImage", maxCount: 1 },
]);

const optionalMultipartProfile = (req, res, next) => {
  if (req.is("multipart/form-data")) {
    return uploadProfileMedia(req, res, next);
  }
  return next();
};

// Authentication
router.post("/login", hospitalAdminLogin);
router.post("/change-password", authenticate, enforceHospitalScope, changeHospitalAdminPassword);
router.patch("/change-password", authenticate, enforceHospitalScope, changeHospitalAdminPassword);

// Dashboard & Workspace Overview
router.get("/dashboard", authenticate, enforceHospitalScope, requireHospitalPermission("dashboard", "reports", "appointments", "doctors", "patients"), getDashboard);
router.get("/profile", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings", "dashboard"), getHospitalProfile);
router.patch("/profile", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings"), optionalMultipartProfile, updateHospitalProfile);
router.put("/profile", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings"), optionalMultipartProfile, updateHospitalProfile);

// Doctors Management
router.get("/doctors", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), getHospitalDoctors);
router.post("/doctors", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), createHospitalDoctor);
router.put("/doctors/:id", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), updateHospitalDoctor);
router.put("/doctors/:id/availability", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), updateHospitalDoctorAvailability);
router.put("/doctors/:id/slots", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), updateHospitalDoctorSlots);
router.put("/doctors/:id/status", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), updateHospitalDoctorStatus);
router.delete("/doctors/:id", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), deleteHospitalDoctor);

// Appointments Management
router.get("/appointments", authenticate, enforceHospitalScope, requireHospitalPermission("appointments"), getHospitalAppointments);
router.patch("/appointments/:id/status", authenticate, enforceHospitalScope, requireHospitalPermission("appointments"), updateHospitalAppointmentStatus);
router.put("/appointments/:id/status", authenticate, enforceHospitalScope, requireHospitalPermission("appointments"), updateHospitalAppointmentStatus);
router.post("/appointments/:id/cancel", authenticate, enforceHospitalScope, requireHospitalPermission("appointments"), cancelHospitalAppointment);
router.post("/appointments/:id/reschedule", authenticate, enforceHospitalScope, requireHospitalPermission("appointments"), rescheduleHospitalAppointment);

// Patient Registry
router.get("/patients", authenticate, enforceHospitalScope, requireHospitalPermission("patients"), getHospitalPatients);

// Departments Management
router.get("/departments", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings", "doctors", "appointments"), getHospitalDepartments);
router.post("/departments", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings"), createHospitalDepartment);
router.put("/departments/:id", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings"), updateHospitalDepartment);
router.patch("/departments/:id/status", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings"), updateHospitalDepartment);
router.delete("/departments/:id", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings"), deleteHospitalDepartment);
router.get("/departments/:id/doctors", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "doctors", "settings"), getHospitalDepartmentDoctors);

// Patient Reviews
router.get("/reviews", authenticate, enforceHospitalScope, requireHospitalPermission("reviews"), getHospitalReviews);

// Facility Gallery
router.get("/gallery", authenticate, enforceHospitalScope, requireHospitalPermission("gallery"), getHospitalGallery);

// Compliance & Governance Center
router.get("/compliance/overview", authenticate, enforceHospitalScope, requireHospitalPermission("audit_logs", "system_health"), getHospitalComplianceOverview);
router.get("/compliance/audit-trail", authenticate, enforceHospitalScope, requireHospitalPermission("audit_logs", "system_health"), getHospitalAuditTrail);
router.get("/compliance/clinical-governance", authenticate, enforceHospitalScope, requireHospitalPermission("audit_logs", "system_health"), getHospitalClinicalGovernance);
router.get("/compliance/security-events", authenticate, enforceHospitalScope, requireHospitalPermission("audit_logs", "system_health"), getHospitalSecurityEvents);
router.get("/compliance/data-access-governance", authenticate, enforceHospitalScope, requireHospitalPermission("audit_logs", "system_health"), getHospitalDataAccessGovernance);
router.get("/compliance/export", authenticate, enforceHospitalScope, requireHospitalPermission("audit_logs", "system_health"), exportHospitalComplianceCSV);

// Doctor Scheduling & Calendar Planner
router.get("/scheduling/overview", authenticate, enforceHospitalScope, requireHospitalPermission("doctors", "appointments"), getHospitalSchedulingOverview);
router.post("/scheduling/doctor/:id/check-conflicts", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), checkDoctorScheduleConflicts);
router.put("/scheduling/doctor/:id/schedule", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), saveDoctorSchedule);
router.post("/scheduling/doctor/:id/schedule", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), saveDoctorSchedule);
router.get("/scheduling/doctor/:id/calendar", authenticate, enforceHospitalScope, requireHospitalPermission("doctors", "appointments"), getDoctorCalendar);
router.post("/scheduling/doctor/:id/leave/check-conflicts", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), checkDoctorScheduleConflicts);
router.post("/scheduling/doctor/:id/leave", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), addDoctorLeave);
router.delete("/scheduling/doctor/:id/leave/:leaveId", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), deleteDoctorLeave);
router.post("/scheduling/doctor/:id/override/check-conflicts", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), checkDoctorScheduleConflicts);
router.post("/scheduling/doctor/:id/override", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), addDoctorLeave);
router.delete("/scheduling/doctor/:id/override/:overrideId", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), deleteDoctorLeave);
router.post("/scheduling/doctor/:id/slots/preview", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), checkDoctorScheduleConflicts);
router.post("/scheduling/doctor/:id/slots/generate", authenticate, enforceHospitalScope, requireHospitalPermission("doctors"), saveDoctorSchedule);

export default router;
