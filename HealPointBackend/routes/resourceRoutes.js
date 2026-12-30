import express from "express";
import {
  getResources,
  getResourceById,
  createResource,
  updateResource,
  deleteResource,
  assignResource,
  releaseResource,
  getResourceAnalytics,
  getGlobalResourceOverview,
} from "../controllers/resourceController.js";
import { authenticate, enforceHospitalScope, requireHospitalPermission } from "../middlewares/authMiddlewares.js";

const router = express.Router();

router.get("/analytics", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings", "reports", "dashboard"), getResourceAnalytics);
router.get("/global-overview", authenticate, getGlobalResourceOverview);
router.get("/", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings", "dashboard"), getResources);
router.get("/:id", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings", "dashboard"), getResourceById);
router.post("/", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings"), createResource);
router.put("/:id", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings"), updateResource);
router.delete("/:id", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "settings"), deleteResource);
router.post("/:id/assign", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "appointments", "settings"), assignResource);
router.post("/:id/release", authenticate, enforceHospitalScope, requireHospitalPermission("hospitals", "appointments", "settings"), releaseResource);

export default router;
