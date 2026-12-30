import mongoose from "mongoose";
import "colors";

let cachedPromise = null;

const AUTHENTIC_HOSPITAL_MAP = {
  "6a75591239e18c787b99fbff": {
    name: "City Care Hospital",
    email: "citycarehospital@gmail.com",
    slug: "city-care-hospital",
    phone: "+91 79 9000 6001",
    emergencyPhone: "+91 79 9000 6000",
  },
  "6a75591239e18c787b99fbfe": {
    name: "Apollo Hospital",
    email: "apollohospital@gmail.com",
    slug: "apollo-hospital",
    phone: "+91 79 5000 2001",
    emergencyPhone: "+91 79 5000 2000",
  },
  "6a75591239e18c787b99fbfd": {
    name: "Anand Hospital",
    email: "anandhospital@gmail.com",
    slug: "anand-hospital",
    phone: "+91 79 4000 1001",
    emergencyPhone: "+91 79 4000 1000",
  },
  "6a75591239e18c787b99fbfa": {
    name: "Sunshine Hospital",
    email: "sunshinehospital@gmail.com",
    slug: "sunshine-hospital",
    phone: "+91 79 7000 4001",
    emergencyPhone: "+91 79 7000 4000",
  },
  "6a75591239e18c787b99fbfb": {
    name: "Sterling Hospital",
    email: "sterlinghospital@gmail.com",
    slug: "sterling-hospital",
    phone: "+91 79 6000 3001",
    emergencyPhone: "+91 79 6000 3000",
  },
  "6a75591239e18c787b99fbfc": {
    name: "Metro Hospital",
    email: "metrohospital@gmail.com",
    slug: "metro-hospital",
    phone: "+91 79 8000 5001",
    emergencyPhone: "+91 79 8000 5000",
  },
  "6a7722f8f0ec0cd3b9e075fa": {
    name: "CarePlus Hospital",
    email: "careplushospital@gmail.com",
    slug: "careplus-hospital",
    phone: "+91 79 9100 7001",
    emergencyPhone: "+91 79 9100 7000",
  },
};

// Previously swapped/invented names that must be restored cleanly without overwriting authentic edits
const LEGACY_CORRUPTED_NAMES = new Set([
  "Anand City Hospital",
  "Silverline Multispeciality Hospital",
  "Apex Memorial Healthcare Institute",
  "Sunshine Care Hospital",
  "Sterling Heights Medical Center",
  "Metro Life Health Institute",
  "Unity Care Specialty Hospital",
]);

const isDemoOrCorruptedHospitalName = (name) => {
  const n = String(name || "").trim();
  if (!n) return true;
  if (/demo\s*hospital/i.test(n) || /\(Central Campus\)/i.test(n)) return true;
  return LEGACY_CORRUPTED_NAMES.has(n);
};

const isDummyPhone = (phone) => {
  const p = String(phone || "").trim();
  if (!p) return true;
  return /^\+?91[\s-]?0{4,}/.test(p) || /^0{5,}/.test(p);
};

const isDummyEmail = (email) => {
  const e = String(email || "").trim().toLowerCase();
  if (!e) return true;
  return /demo\.healpoint\.example\.com$|^hospital\d+@|@.*\.demo$/i.test(e) || /example\.com$/i.test(e);
};

const sanitizeDemoData = async (conn) => {
  try {
    const hospitalsCol = conn.collection("hospitals");
    const doctorsCol = conn.collection("doctors");
    const apptCol = conn.collection("appointments");
    const usersCol = conn.collection("users");

    // Repair only genuinely demo-labeled or corrupted core hospitals without touching valid edits or custom hospitals
    for (const [idStr, meta] of Object.entries(AUTHENTIC_HOSPITAL_MAP)) {
      let oid;
      try {
        oid = new mongoose.Types.ObjectId(idStr);
      } catch {
        continue;
      }
      const existing = await hospitalsCol.findOne({ _id: oid });
      if (!existing) continue;

      const updates = {};
      if (isDemoOrCorruptedHospitalName(existing.name)) {
        updates.name = meta.name;
        updates.slug = meta.slug;
      }
      const cleanReception =
        !isDummyPhone(existing.contact?.reception)
          ? existing.contact.reception
          : !isDummyPhone(existing.phone)
          ? existing.phone
          : meta.phone;
      const cleanEmergency =
        !isDummyPhone(existing.contact?.emergency)
          ? existing.contact.emergency
          : !isDummyPhone(existing.emergencyPhone)
          ? existing.emergencyPhone
          : meta.emergencyPhone;

      if (isDummyPhone(existing.phone)) {
        updates.phone = cleanReception;
      }
      if (isDummyPhone(existing.emergencyPhone)) {
        updates.emergencyPhone = cleanEmergency;
      }
      if (isDummyPhone(existing.contact?.phone)) {
        updates["contact.phone"] = cleanReception;
      }
      if (isDummyPhone(existing.contact?.reception)) {
        updates["contact.reception"] = cleanReception;
      }
      if (isDummyPhone(existing.contact?.emergency)) {
        updates["contact.emergency"] = cleanEmergency;
      }
      const cleanEmail = !isDummyEmail(existing.contact?.email)
        ? existing.contact.email
        : !isDummyEmail(existing.email)
        ? existing.email
        : meta.email;
      if (isDummyEmail(existing.email)) {
        updates.email = cleanEmail;
      }
      if (isDummyEmail(existing.contact?.email)) {
        updates["contact.email"] = cleanEmail;
      }
      if (existing.isDemo === true) {
        updates.isDemo = false;
      }

      if (Object.keys(updates).length > 0) {
        await hospitalsCol.updateOne({ _id: oid }, { $set: updates });
      }

      const authoritativeName = updates.name || existing.name || meta.name;
      const staleNameFilter = {
        hospitalId: oid,
        $or: [
          { hospitalName: { $exists: false } },
          { hospitalName: "" },
          { hospitalName: null },
          { hospitalName: /demo\s*hospital/i },
          { hospitalName: { $in: Array.from(LEGACY_CORRUPTED_NAMES) } },
        ],
      };
      await doctorsCol.updateMany(staleNameFilter, { $set: { hospitalName: authoritativeName, isDemo: false } });
      await apptCol.updateMany(staleNameFilter, { $set: { hospitalName: authoritativeName } });
      await usersCol.updateMany(staleNameFilter, { $set: { hospitalName: authoritativeName } });
    }

    // Strip any accidental "HealPoint Demo Hospital" prefix from other hospital records without overwriting custom names
    const residualDemo = await hospitalsCol.find({ name: /HealPoint Demo Hospital/i }).toArray();
    for (const h of residualDemo) {
      const cleaned = String(h.name)
        .replace(/^HealPoint Demo Hospital\s*\d*\s*/i, "")
        .replace(/^\((.*)\)$/, "$1")
        .trim();
      if (cleaned) {
        await hospitalsCol.updateOne({ _id: h._id }, { $set: { name: cleaned, isDemo: false } });
      }
    }
  } catch (err) {
    console.warn("[Hospital Normalization Notice]:", err.message);
  }
};

const connectDB = async () => {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (cachedPromise) {
    return cachedPromise;
  }

  const uri =
    process.env.MONGO_URI ||
    (process.env.MONGO_LOCAL_URI
      ? `${process.env.MONGO_LOCAL_URI}/doctorapp`
      : "mongodb://localhost:27017/doctorapp");

  const opts = {
    bufferCommands: false,
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 10000,
  };

  cachedPromise = mongoose
    .connect(uri, opts)
    .then(async (m) => {
      console.log("MongoDB Database Connected".bgMagenta.white);
      try {
        const usersCol = m.connection.collection("users");
        // Drop legacy non-sparse googleId_1 index if it exists
        const indexes = await usersCol.indexes().catch(() => []);
        const gIndex = indexes.find((idx) => idx.name === "googleId_1");
        if (gIndex && !gIndex.sparse) {
          console.log("Dropping non-sparse googleId_1 index to prevent duplicate empty string collision...");
          await usersCol.dropIndex("googleId_1").catch(() => {});
        }
        // Unset any empty string googleId values from legacy records
        await usersCol.updateMany({ googleId: "" }, { $unset: { googleId: "" } }).catch(() => {});

        // Run idempotent demo data sanitization
        await sanitizeDemoData(m.connection);
      } catch (err) {
        console.warn("Index sanitization notice:", err.message);
      }
      cachedPromise = null;
      return m;
    })
    .catch((err) => {
      cachedPromise = null;
      console.error("MongoDB connection error:", err.message);
      throw err;
    });

  return cachedPromise;
};

export default connectDB;
