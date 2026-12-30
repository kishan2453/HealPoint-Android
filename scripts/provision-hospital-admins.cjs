const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const mongoose = require(path.join(__dirname, "..", "HealPointBackend", "node_modules", "mongoose"));
const bcrypt = require(path.join(__dirname, "..", "HealPointBackend", "node_modules", "bcryptjs"));
const dotenv = require(path.join(__dirname, "..", "HealPointBackend", "node_modules", "dotenv"));

dotenv.config({ path: path.join(__dirname, "..", "HealPointBackend", ".env") });
dotenv.config({ path: path.join(__dirname, "..", ".env.atlas") });

const ALL_PERMISSIONS = [
  "dashboard",
  "hospitals",
  "hospital_admins",
  "doctors",
  "patients",
  "appointments",
  "reviews",
  "support",
  "subscriptions",
  "reports",
  "video_guide",
  "notifications",
  "gallery",
  "system_health",
  "audit_logs",
  "settings",
];

const CLINICAL_OPS_PERMISSIONS = [
  "dashboard",
  "doctors",
  "patients",
  "appointments",
  "reviews",
  "reports",
  "notifications",
  "gallery",
  "audit_logs",
  "settings",
];

const BILLING_FLOW_PERMISSIONS = [
  "dashboard",
  "patients",
  "appointments",
  "support",
  "subscriptions",
  "reports",
  "notifications",
  "settings",
];

const HOSPITAL_ADMIN_BLUEPRINTS = {
  "6a75591239e18c787b99fbff": [
    { name: "Rohan Deshmukh", email: "rohan.deshmukh@central.healpoint.demo", phone: "+91 98201 10101", designation: "Chief Operations Administrator", permissions: ALL_PERMISSIONS },
    { name: "Neha Kulkarni", email: "neha.kulkarni@central.healpoint.demo", phone: "+91 98201 10102", designation: "Clinical Operations Manager", permissions: CLINICAL_OPS_PERMISSIONS },
    { name: "Vikram Solanki", email: "vikram.solanki@central.healpoint.demo", phone: "+91 98201 10103", designation: "Patient Flow & Billing Coordinator", permissions: BILLING_FLOW_PERMISSIONS },
  ],
  "6a75591239e18c787b99fbfe": [
    { name: "Siddharth Mehta", email: "siddharth.mehta@north.healpoint.demo", phone: "+91 98202 10201", designation: "Chief Operations Administrator", permissions: ALL_PERMISSIONS },
    { name: "Kavita Nair", email: "kavita.nair@north.healpoint.demo", phone: "+91 98202 10202", designation: "Clinical Operations Manager", permissions: CLINICAL_OPS_PERMISSIONS },
    { name: "Pranav Joshi", email: "pranav.joshi@north.healpoint.demo", phone: "+91 98202 10203", designation: "Patient Flow & Billing Coordinator", permissions: BILLING_FLOW_PERMISSIONS },
  ],
  "6a75591239e18c787b99fbfd": [
    { name: "Arvind Chauhan", email: "arvind.chauhan@east.healpoint.demo", phone: "+91 98203 10301", designation: "Chief Operations Administrator", permissions: ALL_PERMISSIONS },
    { name: "Meera Iyer", email: "meera.iyer@east.healpoint.demo", phone: "+91 98203 10302", designation: "Clinical Operations Manager", permissions: CLINICAL_OPS_PERMISSIONS },
    { name: "Deepak Verma", email: "deepak.verma@east.healpoint.demo", phone: "+91 98203 10303", designation: "Patient Flow & Billing Coordinator", permissions: BILLING_FLOW_PERMISSIONS },
  ],
  "6a75591239e18c787b99fbfa": [
    { name: "Ananya Rao", email: "ananya.rao@south.healpoint.demo", phone: "+91 98204 10401", designation: "Chief Operations Administrator", permissions: ALL_PERMISSIONS },
    { name: "Harish Menon", email: "harish.menon@south.healpoint.demo", phone: "+91 98204 10402", designation: "Clinical Operations Manager", permissions: CLINICAL_OPS_PERMISSIONS },
    { name: "Pooja Trivedi", email: "pooja.trivedi@south.healpoint.demo", phone: "+91 98204 10403", designation: "Patient Flow & Billing Coordinator", permissions: BILLING_FLOW_PERMISSIONS },
  ],
  "6a75591239e18c787b99fbfb": [
    { name: "Karan Malhotra", email: "karan.malhotra@west.healpoint.demo", phone: "+91 98205 10501", designation: "Chief Operations Administrator", permissions: ALL_PERMISSIONS },
    { name: "Shruti Sengupta", email: "shruti.sengupta@west.healpoint.demo", phone: "+91 98205 10502", designation: "Clinical Operations Manager", permissions: CLINICAL_OPS_PERMISSIONS },
    { name: "Nikhil Bansal", email: "nikhil.bansal@west.healpoint.demo", phone: "+91 98205 10503", designation: "Patient Flow & Billing Coordinator", permissions: BILLING_FLOW_PERMISSIONS },
  ],
  "6a75591239e18c787b99fbfc": [
    { name: "Tanvi Kapoor", email: "tanvi.kapoor@metro.healpoint.demo", phone: "+91 98206 10601", designation: "Chief Operations Administrator", permissions: ALL_PERMISSIONS },
    { name: "Rajeshwari Pillai", email: "rajeshwari.pillai@metro.healpoint.demo", phone: "+91 98206 10602", designation: "Clinical Operations Manager", permissions: CLINICAL_OPS_PERMISSIONS },
    { name: "Gaurav Chatterjee", email: "gaurav.chatterjee@metro.healpoint.demo", phone: "+91 98206 10603", designation: "Patient Flow & Billing Coordinator", permissions: BILLING_FLOW_PERMISSIONS },
  ],
  "6a7722f8f0ec0cd3b9e075fa": [
    { name: "Devika Bhatia", email: "devika.bhatia@care.healpoint.demo", phone: "+91 98207 10701", designation: "Chief Operations Administrator", permissions: ALL_PERMISSIONS },
    { name: "Sandeep Kulkarni", email: "sandeep.kulkarni@care.healpoint.demo", phone: "+91 98207 10702", designation: "Clinical Operations Manager", permissions: CLINICAL_OPS_PERMISSIONS },
    { name: "Aditi Saxena", email: "aditi.saxena@care.healpoint.demo", phone: "+91 98207 10703", designation: "Patient Flow & Billing Coordinator", permissions: BILLING_FLOW_PERMISSIONS },
  ],
};

function generateStrongPassword() {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*";
  const all = upper + lower + digits + symbols;
  const pick = (s) => s[crypto.randomInt(0, s.length)];
  const chars = [pick(upper), pick(upper), pick(lower), pick(lower), pick(digits), pick(digits), pick(symbols), pick(symbols)];
  while (chars.length < 14) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

async function run() {
  const canonicalEmails = new Set();
  const credentialsByEmail = new Map();

  for (const [hospId, admins] of Object.entries(HOSPITAL_ADMIN_BLUEPRINTS)) {
    for (const a of admins) {
      canonicalEmails.add(a.email.toLowerCase());
      const pwd = generateStrongPassword();
      const hash = await bcrypt.hash(pwd, 10);
      credentialsByEmail.set(a.email.toLowerCase(), { rawPassword: pwd, hash });
    }
  }

  const reportRecords = [];
  const targets = [
    ["LOCAL", process.env.MONGO_URI],
    ["ATLAS", process.env.ATLAS_URI],
  ];

  for (const [envName, uri] of targets) {
    if (!uri) {
      console.log(`[${envName}] URI not configured, skipping.`);
      continue;
    }

    const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 8000 }).asPromise();
    const db = conn.db;
    const hospitals = await db.collection("hospitals").find({}).toArray();
    const usersCol = db.collection("users");

    console.log(`\n=== Provisioning ${envName} (${hospitals.length} hospitals) ===`);

    // Archive legacy/test Hospital Admin records that are not part of the 3 canonical admins per hospital
    const archiveRes = await usersCol.updateMany(
      {
        role: { $in: ["hospital_admin", "Hospital Admin", "hospital-admin"] },
        email: { $nin: Array.from(canonicalEmails) },
      },
      {
        $set: {
          role: "archived_hospital_admin",
          isAdmin: false,
          isActive: false,
        },
      }
    );
    console.log(`[${envName}] Archived legacy/placeholder hospital admin rows: ${archiveRes.modifiedCount}`);

    for (const hosp of hospitals) {
      const hIdStr = String(hosp._id);
      const specs = HOSPITAL_ADMIN_BLUEPRINTS[hIdStr];
      if (!specs) {
        console.warn(`[${envName}] Unexpected hospital without blueprint: ${hIdStr} (${hosp.name})`);
        continue;
      }

      for (const spec of specs) {
        const emailLower = spec.email.toLowerCase();
        const creds = credentialsByEmail.get(emailLower);
        const existing = await usersCol.findOne({ email: emailLower });

        if (!existing) {
          await usersCol.insertOne({
            name: spec.name,
            email: emailLower,
            password: creds.hash,
            phone: spec.phone,
            designation: spec.designation,
            role: "hospital_admin",
            isAdmin: true,
            isActive: true,
            mustChangePassword: true,
            hospitalId: hosp._id,
            hospitalName: hosp.name,
            permissions: spec.permissions,
            authProvider: "password",
            isDemo: true,
            isSimulation: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        } else {
          await usersCol.updateOne(
            { _id: existing._id },
            {
              $set: {
                name: spec.name,
                password: creds.hash,
                phone: spec.phone,
                designation: spec.designation,
                role: "hospital_admin",
                isAdmin: true,
                isActive: true,
                mustChangePassword: true,
                hospitalId: hosp._id,
                hospitalName: hosp.name,
                permissions: spec.permissions,
                updatedAt: new Date(),
              },
            }
          );
        }

        if (envName === "LOCAL") {
          reportRecords.push({
            hospitalId: hIdStr,
            hospitalSlug: hosp.slug,
            localHospitalName: hosp.name,
            name: spec.name,
            email: emailLower,
            phone: spec.phone,
            designation: spec.designation,
            status: "active",
            mustChangePassword: true,
            initialPassword: creds.rawPassword,
          });
        }
      }

      const activeCount = await usersCol.countDocuments({
        hospitalId: hosp._id,
        role: { $in: ["hospital_admin", "Hospital Admin", "hospital-admin"] },
      });
      console.log(` - ${hosp.name} (${hIdStr}): ${activeCount} Hospital Admins`);
    }

    await conn.close();
  }

  const scratchDir = "C:\\Users\\meetb\\.gemini\\antigravity\\brain\\111267b0-34d3-428d-ae3e-474a9e541c43\\scratch";
  fs.mkdirSync(scratchDir, { recursive: true });
  const reportPath = path.join(scratchDir, "hospital-admin-provisioning-report.json");
  fs.writeFileSync(reportPath, JSON.stringify({ generatedAt: new Date().toISOString(), count: reportRecords.length, admins: reportRecords }, null, 2), "utf8");
  console.log(`\n✓ Provisioned ${reportRecords.length} Hospital Admins (3 per hospital).`);
  console.log(`✓ Secure initial credentials report written outside git repo to scratch directory.`);
  process.exit(0);
}

run().catch((err) => {
  console.error("Provisioning error:", err);
  process.exit(1);
});
