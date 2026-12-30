import express from "express";
import {
  getStaffList,
  createStaff,
  updateStaff,
  deleteStaff,
  getShifts,
  createShift,
  updateShift,
  deleteShift,
  getRoster,
  assignRosterShift,
  updateRosterStatus,
  deleteRoster,
  getLeaveRequests,
  requestLeave,
  reviewLeaveRequest,
  getDoctorRosterSchedule,
  getStaffRosterDashboardStats,
} from "../controllers/staffRosterController.js";
import { authenticate, enforceHospitalScope } from "../middlewares/authMiddlewares.js";

const router = express.Router();

// Dashboard Stats
router.get("/dashboard-stats", authenticate, enforceHospitalScope, getStaffRosterDashboardStats);

// Staff Directory
router.get("/staff", authenticate, enforceHospitalScope, getStaffList);
router.post("/staff", authenticate, enforceHospitalScope, createStaff);
router.put("/staff/:id", authenticate, enforceHospitalScope, updateStaff);
router.delete("/staff/:id", authenticate, enforceHospitalScope, deleteStaff);

// Shifts
router.get("/shifts", authenticate, enforceHospitalScope, getShifts);
router.post("/shifts", authenticate, enforceHospitalScope, createShift);
router.put("/shifts/:id", authenticate, enforceHospitalScope, updateShift);
router.delete("/shifts/:id", authenticate, enforceHospitalScope, deleteShift);

// Duty Roster
router.get("/roster", authenticate, enforceHospitalScope, getRoster);
router.post("/roster", authenticate, enforceHospitalScope, assignRosterShift);
router.put("/roster/:id/status", authenticate, enforceHospitalScope, updateRosterStatus);
router.delete("/roster/:id", authenticate, enforceHospitalScope, deleteRoster);

// Leaves
router.get("/leaves", authenticate, enforceHospitalScope, getLeaveRequests);
router.post("/leaves", authenticate, enforceHospitalScope, requestLeave);
router.patch("/leaves/:id/review", authenticate, enforceHospitalScope, reviewLeaveRequest);

// Doctor specific roster view
router.get("/doctor/:id", authenticate, enforceHospitalScope, getDoctorRosterSchedule);

export default router;
