const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
require("dotenv").config({ path: "d:\\HealPoint\\HealpointMobile\\HealPointBackend\\.env" });

const REPORT_PATH = "C:\\Users\\meetb\\.gemini\\antigravity\\brain\\111267b0-34d3-428d-ae3e-474a9e541c43\\scratch\\hospital-admin-provisioning-report.json";

(async () => {
  const initialPassword = process.env.HOSPITAL_ADMIN_INITIAL_PASSWORD;
  if (!initialPassword) {
    console.error("HOSPITAL_ADMIN_INITIAL_PASSWORD env var is required. Aborting without modifying any account.");
    process.exit(1);
  }
  const strongRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
  if (!strongRegex.test(initialPassword)) {
    console.error("HOSPITAL_ADMIN_INITIAL_PASSWORD must be >= 8 chars with uppercase, lowercase, number, and symbol.");
    process.exit(1);
  }

  const uri = process.env.MIGRATE_MONGO_URI || process.env.MONGO_URI;
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const usersCol = db.collection("users");
  const auditCol = db.collection("auditlogs");

  const forceAll = process.argv.includes("--all-existing");
  const filter = {
    role: { $in: ["hospital_admin", "Hospital Admin", "hospital-admin"] },
    ...(forceAll ? {} : { mustChangePassword: { $ne: false } }),
  };

  const admins = await usersCol.find(filter).toArray();
  const totalAdmins = await usersCol.countDocuments({
    role: { $in: ["hospital_admin", "Hospital Admin", "hospital-admin"] },
  });

  const hashedPassword = await bcrypt.hash(initialPassword, 10);
  const updatedEmails = [];

  for (const admin of admins) {
    await usersCol.updateOne(
      { _id: admin._id },
      {
        $set: {
          password: hashedPassword,
          mustChangePassword: true,
        },
      }
    );
    updatedEmails.push(admin.email);
  }

  if (updatedEmails.length > 0) {
    await auditCol.insertOne({
      action: "hospital_admin_common_initial_password_configured",
      category: "security",
      severity: "info",
      actor: { role: "Super Admin Migration", name: "Authorized Administrator" },
      resourceType: "User",
      title: "Common Initial Password Configured",
      description: `Configured hashed initial password with first-login rotation required for ${updatedEmails.length} of ${totalAdmins} existing Hospital Admin accounts.`,
      status: "success",
      createdAt: new Date(),
    }).catch(() => {});
  }

  // Keep offline QA report synchronized cleanly without changing names/emails/permissions/IDs
  if (fs.existsSync(REPORT_PATH)) {
    const report = JSON.parse(fs.readFileSync(REPORT_PATH, "utf8"));
    const updatedSet = new Set(updatedEmails.map((e) => String(e).toLowerCase()));
    report.commonInitialPasswordConfiguredAt = new Date().toISOString();
    report.admins = (report.admins || []).map((entry) =>
      updatedSet.has(String(entry.email).toLowerCase())
        ? { ...entry, initialPassword, mustChangePassword: true }
        : entry
    );
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), "utf8");
  }

  await mongoose.disconnect();
  console.log(`Updated ${updatedEmails.length} of ${totalAdmins} existing Hospital Admin accounts cleanly (no accounts created/deleted).`);
})();
