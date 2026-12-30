import express from "express";
import {
  generateReport,
  getSavedReportConfigs,
  saveReportConfig,
} from "../controllers/reportBuilderController.js";
import {
  authenticate,
  enforceHospitalScope,
  requireHospitalPermission,
} from "../middlewares/authMiddlewares.js";

const router = express.Router();

router.post("/generate", authenticate, enforceHospitalScope, requireHospitalPermission("reports", "dashboard"), generateReport);
router.get("/configs", authenticate, enforceHospitalScope, requireHospitalPermission("reports", "dashboard"), getSavedReportConfigs);
router.post("/configs", authenticate, enforceHospitalScope, requireHospitalPermission("reports", "dashboard"), saveReportConfig);

export default router;
