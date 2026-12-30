import express from "express";
import {
  getAllHospitals,
  getHospitalDetails,
  compareHospitals,
  createHospitalWithAdmin,
  updateHospital,
  updateHospitalStatus,
  deleteHospital,
} from "../controllers/hospitalController.js";
import { authenticate, optionalAuth, requireSuperAdmin } from "../middlewares/authMiddlewares.js";

const router = express.Router();

router.get("/public/get-all", optionalAuth, getAllHospitals);
router.get("/get-all", optionalAuth, getAllHospitals);
router.get("/get-all-hospitals", optionalAuth, getAllHospitals);
router.get("/all", optionalAuth, getAllHospitals);
router.get("/compare", compareHospitals);
router.get("/public/get-details/:id", getHospitalDetails);
router.get("/get-details/:id", getHospitalDetails);

// Super Admin Hospital Lifecycle Routes
router.post("/create-with-admin", authenticate, requireSuperAdmin, createHospitalWithAdmin);
router.patch("/:id/status", authenticate, requireSuperAdmin, updateHospitalStatus);
router.patch("/:id", authenticate, requireSuperAdmin, updateHospital);
router.delete("/:id", authenticate, requireSuperAdmin, deleteHospital);

router.get("/:id", getHospitalDetails);

export default router;
