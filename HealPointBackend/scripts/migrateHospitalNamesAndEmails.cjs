const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: "d:\\HealPoint\\HealpointMobile\\HealPointBackend\\.env" });

const REPORT_PATH = "C:\\Users\\meetb\\.gemini\\antigravity\\brain\\111267b0-34d3-428d-ae3e-474a9e541c43\\scratch\\hospital-admin-provisioning-report.json";

const HOSPITALS = [
  {
    _id: "6a75591239e18c787b99fbff",
    name: "City Care Hospital",
    slug: "city-care-hospital",
    email: "citycarehospital@gmail.com",
    prefix: "CityCare",
  },
  {
    _id: "6a75591239e18c787b99fbfe",
    name: "Apollo Hospital",
    slug: "apollo-hospital",
    email: "apollohospital@gmail.com",
    prefix: "Apollo",
  },
  {
    _id: "6a75591239e18c787b99fbfd",
    name: "Anand Hospital",
    slug: "anand-hospital",
    email: "anandhospital@gmail.com",
    prefix: "Anand",
  },
  {
    _id: "6a75591239e18c787b99fbfa",
    name: "Sunshine Hospital",
    slug: "sunshine-hospital",
    email: "sunshinehospital@gmail.com",
    prefix: "Sunshine",
  },
  {
    _id: "6a75591239e18c787b99fbfb",
    name: "Sterling Hospital",
    slug: "sterling-hospital",
    email: "sterlinghospital@gmail.com",
    prefix: "Sterling",
  },
  {
    _id: "6a75591239e18c787b99fbfc",
    name: "Metro Hospital",
    slug: "metro-hospital",
    email: "metrohospital@gmail.com",
    prefix: "Metro",
  },
  {
    _id: "6a7722f8f0ec0cd3b9e075fa",
    name: "CarePlus Hospital",
    slug: "careplus-hospital",
    email: "careplushospital@gmail.com",
    prefix: "CarePlus",
  },
];

(async () => {
  const uri = process.env.MIGRATE_MONGO_URI || process.env.MONGO_URI;
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const hospitalsCol = db.collection("hospitals");
  const doctorsCol = db.collection("doctors");
  const apptsCol = db.collection("appointments");
  const usersCol = db.collection("users");

  const emailUpdateMap = new Map();

  for (const h of HOSPITALS) {
    const oid = new mongoose.Types.ObjectId(h._id);
    await hospitalsCol.updateOne(
      { _id: oid },
      { $set: { name: h.name, slug: h.slug, email: h.email, isDemo: false } }
    );
    await doctorsCol.updateMany(
      { hospitalId: oid },
      { $set: { hospitalName: h.name } }
    );
    await apptsCol.updateMany(
      { hospitalId: oid },
      { $set: { hospitalName: h.name } }
    );

    const admins = await usersCol
      .find({ hospitalId: oid, role: { $in: ["hospital_admin", "Hospital Admin", "hospital-admin"] } })
      .sort({ createdAt: 1, _id: 1 })
      .toArray();

    for (let i = 0; i < admins.length; i++) {
      const adm = admins[i];
      const targetEmailDisplay = `${h.prefix}admin${123 + i}@gmail.com`;
      const targetEmailLower = targetEmailDisplay.toLowerCase();

      // Check collision with non-target user
      const clash = await usersCol.findOne({ email: targetEmailLower, _id: { $ne: adm._id } });
      if (clash) {
        throw new Error(`Email collision detected for ${targetEmailLower} with user ${clash._id}`);
      }

      const oldEmail = adm.email;
      await usersCol.updateOne(
        { _id: adm._id },
        { $set: { email: targetEmailLower, hospitalName: h.name } }
      );
      emailUpdateMap.set(oldEmail.toLowerCase(), {
        email: targetEmailDisplay,
        emailLower: targetEmailLower,
        hospitalName: h.name,
        hospitalId: h._id,
        name: adm.name,
      });
      console.log(`Updated ${h.name} admin #${i + 1}: ${oldEmail} -> ${targetEmailDisplay}`);
    }
  }

  // Also ensure no user has old @...healpoint.demo active admin email remaining
  const leftover = await usersCol.countDocuments({
    role: { $in: ["hospital_admin", "Hospital Admin", "hospital-admin"] },
    email: /\.demo$/i,
  });
  console.log("Remaining active .demo hospital admin emails:", leftover);

  // Sync provisioning report JSON so automated E2E tests use updated emails + hospital names while keeping existing unique passwords
  if (fs.existsSync(REPORT_PATH)) {
    const report = JSON.parse(fs.readFileSync(REPORT_PATH, "utf8"));
    report.admins = (report.admins || []).map((entry) => {
      const m = emailUpdateMap.get(String(entry.email).toLowerCase());
      if (m) {
        return {
          ...entry,
          localHospitalName: m.hospitalName,
          email: m.email,
        };
      }
      return entry;
    });
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), "utf8");
    console.log("Synced provisioning report with updated hospital names and emails.");
  }

  await mongoose.disconnect();
  console.log("Migration complete!");
})();
