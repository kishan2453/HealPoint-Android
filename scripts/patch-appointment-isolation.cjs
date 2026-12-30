const fs = require("fs");
const path = require("path");

const filePath = path.join(__dirname, "..", "HealPointBackend", "controllers", "appointmentController.js");
let raw = fs.readFileSync(filePath, "utf8");
const isCrlf = raw.includes("\r\n");
let c = raw.replace(/\r\n/g, "\n");

if (!c.includes("isHospitalAdminUser")) {
  c = c.replace(
    'import mongoose from "mongoose";',
    'import mongoose from "mongoose";\nimport { isHospitalAdminUser } from "../middlewares/authMiddlewares.js";'
  );
}

const oldGetAll = `export const getAllAppointments = async (req, res) => {
  try {
    const { status, hospitalId, doctorId, search, page = 1, limit = 50 } = req.query;
    const filter = {};
    if (status && status !== "all") filter.status = status;
    if (hospitalId) filter.hospitalId = hospitalId;`;

const newGetAll = `export const getAllAppointments = async (req, res) => {
  try {
    const { status, hospitalId, doctorId, search, page = 1, limit = 50 } = req.query;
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
    }`;

if (!c.includes(oldGetAll)) throw new Error("oldGetAll not found");
c = c.replace(oldGetAll, newGetAll);

const oldUpdateStatus = `    const appointment = await appointmentModel.findById(id);
    if (!appointment) return res.status(404).json({ success: false, message: "Appointment not found" });`;

const newUpdateStatus = `    const appointment = await appointmentModel.findById(id);
    if (!appointment) return res.status(404).json({ success: false, message: "Appointment not found" });
    if (isHospitalAdminUser(req.user) && String(appointment.hospitalId) !== String(req.user.hospitalId)) {
      return res.status(403).json({ success: false, message: "Forbidden: Cross-hospital access denied" });
    }`;

if (!c.includes(oldUpdateStatus)) throw new Error("oldUpdateStatus not found");
c = c.replace(oldUpdateStatus, newUpdateStatus);

if (isCrlf) c = c.replace(/\n/g, "\r\n");
fs.writeFileSync(filePath, c, "utf8");
console.log("✓ appointmentController.js hospital isolation hardened");
