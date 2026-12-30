const fs = require("fs");
const path = require("path");

function patchFile(relPath, transformFn) {
  const fullPath = path.join(__dirname, "..", "HealPointBackend", relPath);
  const raw = fs.readFileSync(fullPath, "utf8");
  const isCrlf = raw.includes("\r\n");
  let content = raw.replace(/\r\n/g, "\n");
  content = transformFn(content);
  if (isCrlf) content = content.replace(/\n/g, "\r\n");
  fs.writeFileSync(fullPath, content, "utf8");
  console.log("✓ Updated", relPath);
}

// 1. userRoutes.js
patchFile("routes/userRoutes.js", (c) => {
  const start = c.indexOf('router.get("/admin/users"');
  const end = c.indexOf('router.get("/get-user/:id"');
  if (start === -1 || end === -1) throw new Error("userRoutes markers not found");
  const replacement = `router.get("/admin/users", authenticate, requireSuperAdmin, getPlatformUsers);
router.get("/admin/admins", authenticate, requireSuperAdmin, getAdminList);
router.get("/admin/audit-logs", authenticate, requireSuperAdmin, getAuditLogs);
router.patch("/admin/users/:id/status", authenticate, requireSuperAdmin, updatePatientStatus);
router.patch(
  "/admin/admins/:id/status",
  authenticate,
  requireSuperAdmin,
  updateHospitalAdminStatus,
);
router.post(
  "/admin/admins/:id/status",
  authenticate,
  requireSuperAdmin,
  updateHospitalAdminStatus,
);
router.post("/admin/admins", authenticate, requireSuperAdmin, createHospitalAdmin);
router.patch("/admin/admins/:id", authenticate, requireSuperAdmin, updateHospitalAdmin);
router.patch("/admin/admins/:id/reset-password", authenticate, requireSuperAdmin, resetHospitalAdminPassword);
router.post("/admin/admins/:id/reset-password", authenticate, requireSuperAdmin, resetHospitalAdminPassword);
router.patch("/admin/admins/:id/permissions", authenticate, requireSuperAdmin, updateHospitalAdminPermissions);
router.delete("/admin/admins/:id", authenticate, requireSuperAdmin, deleteHospitalAdmin);
router.post("/admin/admins/:id/delete", authenticate, requireSuperAdmin, deleteHospitalAdmin);
`;
  return c.slice(0, start) + replacement + c.slice(end);
});

// 2. hospitalAdminRoutes.js - enforceHospitalScope on every authenticated hospital-admin route
patchFile("routes/hospitalAdminRoutes.js", (c) => {
  c = c.replace(
    'import { authenticate } from "../middlewares/authMiddlewares.js";',
    'import { authenticate, enforceHospitalScope } from "../middlewares/authMiddlewares.js";'
  );
  c = c.replace(
    /router\.(get|post|put|patch|delete)\(([^,]+),\s*authenticate,\s*/g,
    'router.$1($2, authenticate, enforceHospitalScope, '
  );
  return c;
});

// 3. hospitalAdminController.js - strict resolveHospitalId, strict hospitalAdminLogin, changeHospitalAdminPassword
patchFile("controllers/hospitalAdminController.js", (c) => {
  if (!c.includes('import { isSuperAdminUser, isHospitalAdminUser }')) {
    c = c.replace(
      'import notificationModel from "../models/notificationModel.js";',
      'import notificationModel from "../models/notificationModel.js";\nimport { isSuperAdminUser, isHospitalAdminUser } from "../middlewares/authMiddlewares.js";'
    );
  }

  // Replace resolveHospitalId
  const rStart = c.indexOf("export const resolveHospitalId = async (req) => {");
  const rEnd = c.indexOf("export const parseSlotDate = (str) => {");
  if (rStart === -1 || rEnd === -1) throw new Error("resolveHospitalId bounds not found");
  const newResolve = `export const resolveHospitalId = async (req) => {
  if (!req?.user) return null;
  if (isSuperAdminUser(req.user)) {
    if (req.query?.hospitalId) return toObjectId(req.query.hospitalId);
    if (req.body?.hospitalId) return toObjectId(req.body.hospitalId);
    if (req.user.hospitalId) return toObjectId(req.user.hospitalId);
    if (mongoose.connection.readyState === 1) {
      const first = await hospitalModel.findOne({});
      return first?._id ? toObjectId(first._id) : null;
    }
    return null;
  }
  if (req.hospitalId) return toObjectId(req.hospitalId);
  if (req.user.id && mongoose.connection.readyState === 1) {
    const user = await userModel.findById(req.user.id).select("hospitalId role isActive");
    if (user?.isActive === false) return null;
    if (user?.hospitalId) return toObjectId(user.hospitalId);
  }
  if (req.user.hospitalId) return toObjectId(req.user.hospitalId);
  return null;
};

`;
  c = c.slice(0, rStart) + newResolve + c.slice(rEnd);

  // Replace hospitalAdminLogin (strict hospitalId binding, no shared fallback passwords, record loginHistory, add changeHospitalAdminPassword)
  const lStart = c.indexOf("export const hospitalAdminLogin = async (req, res) => {");
  const lEnd = c.indexOf("export const getDashboard = async (req, res) => {");
  if (lStart === -1 || lEnd === -1) throw new Error("hospitalAdminLogin bounds not found");

  const newLogin = `export const hospitalAdminLogin = async (req, res) => {
  try {
    const { hospital, email, password } = req.body || {};
    if (!hospital || !email || !password) {
      return res.status(400).json({
        success: false,
        message: "Hospital ID/name, email and password are required",
      });
    }

    const trimmedHospital = String(hospital).trim();
    const query = /^[a-f\\d]{24}$/i.test(trimmedHospital)
      ? { _id: trimmedHospital }
      : {
          $or: [
            {
              name: new RegExp(
                \`^\${trimmedHospital.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&")}$\`,
                "i",
              ),
            },
            { slug: trimmedHospital.toLowerCase() },
          ],
        };

    const hospitalDoc = await hospitalModel.findOne(query);
    if (!hospitalDoc) {
      return res
        .status(404)
        .json({ success: false, message: "Hospital not found" });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    // Strictly match ONLY a Hospital Admin permanently assigned to THIS hospitalDoc._id
    const admin = await userModel.findOne({
      email: normalizedEmail,
      isAdmin: true,
      hospitalId: hospitalDoc._id,
      role: { $in: ["hospital_admin", "Hospital Admin", "hospital-admin", "admin", "Admin"] },
    });

    if (admin && admin.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Account has been deactivated. Please contact Super Administrator.",
      });
    }

    if (!admin) {
      // Distinguish wrong hospital vs wrong account without leaking tenant details
      return res.status(401).json({
        success: false,
        message: "Invalid credentials or administrator is not assigned to this hospital",
      });
    }

    let isMatch = false;
    if (admin.password) {
      isMatch = await bcrypt
        .compare(String(password), admin.password)
        .catch(() => false);
    }

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    const now = new Date();
    const updatedAdmin = await userModel
      .findByIdAndUpdate(
        admin._id,
        {
          $set: { lastLoginAt: now },
          $push: {
            loginHistory: {
              $each: [
                {
                  loggedInAt: now,
                  ip: req.ip || "",
                  userAgent: String(req.headers["user-agent"] || "").slice(0, 160),
                  portal: "hospital_admin",
                },
              ],
              $position: 0,
              $slice: 20,
            },
          },
        },
        { new: true }
      )
      .select("-password");

    const token = jwt.sign(
      {
        id: admin._id,
        role: admin.role,
        isAdmin: true,
        hospitalId: hospitalDoc._id,
      },
      JWT_SECRET,
      { expiresIn: "7d" },
    );

    const adminData = (updatedAdmin || admin).toObject
      ? (updatedAdmin || admin).toObject()
      : { ...(updatedAdmin || admin) };
    delete adminData.password;

    await auditLogModel.create({
      hospitalId: hospitalDoc._id,
      action: "hospital_admin_login",
      category: "security",
      severity: "info",
      actor: { role: "Hospital Admin", name: admin.name, email: admin.email },
      resourceType: "User",
      resourceId: admin._id,
      title: "Hospital Admin Signed In",
      description: \`\${admin.name} signed in to \${hospitalDoc.name}.\`,
      status: "success",
    }).catch(() => {});

    res.status(200).json({
      success: true,
      token,
      mustChangePassword: Boolean(adminData.mustChangePassword),
      admin: adminData,
      hospital: {
        id: hospitalDoc._id,
        _id: hospitalDoc._id,
        name: hospitalDoc.name,
        slug: hospitalDoc.slug,
        address: hospitalDoc.location?.address || hospitalDoc.address,
        departments: hospitalDoc.departments,
        isActive: hospitalDoc.isActive,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const changeHospitalAdminPassword = async (req, res) => {
  try {
    const adminId = req.user?.id || req.user?._id;
    if (!adminId) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }
    const { currentPassword, oldPassword, newPassword } = req.body || {};
    const existingPwd = currentPassword || oldPassword;
    if (!existingPwd || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "Current password and new password are required",
      });
    }
    const strongRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[^A-Za-z0-9]).{8,}$/;
    if (!strongRegex.test(String(newPassword))) {
      return res.status(400).json({
        success: false,
        message: "New password must be at least 8 characters and include uppercase, lowercase, number, and symbol",
      });
    }
    if (String(existingPwd) === String(newPassword)) {
      return res.status(400).json({
        success: false,
        message: "New password must be different from your current password",
      });
    }

    const admin = await userModel.findById(adminId);
    if (!admin) {
      return res.status(404).json({ success: false, message: "Administrator account not found" });
    }
    if (admin.isActive === false) {
      return res.status(403).json({ success: false, message: "Account has been deactivated" });
    }

    const isMatch = await bcrypt.compare(String(existingPwd), admin.password).catch(() => false);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: "Current password is incorrect" });
    }

    admin.password = await bcrypt.hash(String(newPassword), 10);
    admin.mustChangePassword = false;
    admin.passwordChangedAt = new Date();
    await admin.save();

    await auditLogModel.create({
      hospitalId: admin.hospitalId || null,
      action: "hospital_admin_password_changed",
      category: "security",
      severity: "info",
      actor: { role: "Hospital Admin", name: admin.name, email: admin.email },
      resourceType: "User",
      resourceId: admin._id,
      title: "Hospital Admin Password Changed",
      description: \`\${admin.name} updated their portal password.\`,
      status: "success",
    }).catch(() => {});

    return res.status(200).json({
      success: true,
      message: "Password updated successfully",
      mustChangePassword: false,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

`;
  c = c.slice(0, lStart) + newLogin + c.slice(lEnd);
  return c;
});

// 4. resourceRoutes.js & staffRosterRoutes.js - enforceHospitalScope on all tenant-scoped routes
patchFile("routes/resourceRoutes.js", (c) => {
  c = c.replace(
    'import { authenticate } from "../middlewares/authMiddlewares.js";',
    'import { authenticate, enforceHospitalScope } from "../middlewares/authMiddlewares.js";'
  );
  c = c.replace(
    'router.get("/analytics", authenticate, getResourceAnalytics);',
    'router.get("/analytics", authenticate, enforceHospitalScope, getResourceAnalytics);'
  );
  c = c.replace(
    'router.get("/", authenticate, getResources);',
    'router.get("/", authenticate, enforceHospitalScope, getResources);'
  );
  c = c.replace(
    'router.get("/:id", authenticate, getResourceById);',
    'router.get("/:id", authenticate, enforceHospitalScope, getResourceById);'
  );
  c = c.replace(
    'router.post("/", authenticate, createResource);',
    'router.post("/", authenticate, enforceHospitalScope, createResource);'
  );
  c = c.replace(
    'router.put("/:id", authenticate, updateResource);',
    'router.put("/:id", authenticate, enforceHospitalScope, updateResource);'
  );
  c = c.replace(
    'router.delete("/:id", authenticate, deleteResource);',
    'router.delete("/:id", authenticate, enforceHospitalScope, deleteResource);'
  );
  c = c.replace(
    'router.post("/:id/assign", authenticate, assignResource);',
    'router.post("/:id/assign", authenticate, enforceHospitalScope, assignResource);'
  );
  c = c.replace(
    'router.post("/:id/release", authenticate, releaseResource);',
    'router.post("/:id/release", authenticate, enforceHospitalScope, releaseResource);'
  );
  return c;
});

patchFile("routes/staffRosterRoutes.js", (c) => {
  c = c.replace(
    'import { authenticate } from "../middlewares/authMiddlewares.js";',
    'import { authenticate, enforceHospitalScope } from "../middlewares/authMiddlewares.js";'
  );
  c = c.replace(/,\s*authenticate,\s*/g, ", authenticate, enforceHospitalScope, ");
  return c;
});

// 5. resourceController.js - fix "hospital-admin" typo and verify hospital ownership on single-item ops
patchFile("controllers/resourceController.js", (c) => {
  if (!c.includes("isHospitalAdminUser")) {
    c = c.replace(
      'import { resolveHospitalId } from "./hospitalAdminController.js";',
      'import { resolveHospitalId } from "./hospitalAdminController.js";\nimport { isHospitalAdminUser, isSuperAdminUser } from "../middlewares/authMiddlewares.js";'
    );
  }
  c = c.replace(
    `    let hospitalId = req.query.hospitalId;\n    if (!hospitalId && req.user?.role === "hospital-admin") {\n      hospitalId = await resolveHospitalId(req);\n    }`,
    `    let hospitalId = isSuperAdminUser(req.user) ? req.query.hospitalId : (req.hospitalId || (await resolveHospitalId(req)));`
  );
  c = c.replace(
    `    let hospitalId = req.body.hospitalId;\n    if (!hospitalId && req.user?.role === "hospital-admin") {\n      hospitalId = await resolveHospitalId(req);\n    }`,
    `    let hospitalId = isSuperAdminUser(req.user) ? req.body.hospitalId : (req.hospitalId || (await resolveHospitalId(req)));`
  );
  // Check getResourceAnalytics / getGlobalResourceOverview / single-resource checks
  c = c.replace(/req\.user\?\.role === "hospital-admin"/g, "isHospitalAdminUser(req.user)");
  c = c.replace(
    'const resource = await resourceModel.findById(id).populate("hospitalId", "name location");\n    if (!resource) return res.status(404).json({ success: false, message: "Resource not found" });',
    'const resource = await resourceModel.findById(id).populate("hospitalId", "name location");\n    if (!resource) return res.status(404).json({ success: false, message: "Resource not found" });\n    if (!isSuperAdminUser(req.user) && req.hospitalId && String(resource.hospitalId?._id || resource.hospitalId) !== String(req.hospitalId)) {\n      return res.status(403).json({ success: false, message: "Forbidden: Cross-hospital resource access denied" });\n    }'
  );
  c = c.replace(
    'const resource = await resourceModel.findById(id);\n    if (!resource) return res.status(404).json({ success: false, message: "Resource not found" });',
    'const resource = await resourceModel.findById(id);\n    if (!resource) return res.status(404).json({ success: false, message: "Resource not found" });\n    if (!isSuperAdminUser(req.user) && req.hospitalId && String(resource.hospitalId) !== String(req.hospitalId)) {\n      return res.status(403).json({ success: false, message: "Forbidden: Cross-hospital resource access denied" });\n    }'
  );
  return c;
});

// 6. staffRosterController.js - fix "hospital-admin" typo and verify ownership
patchFile("controllers/staffRosterController.js", (c) => {
  if (!c.includes("isHospitalAdminUser")) {
    c = c.replace(
      'import { resolveHospitalId } from "./hospitalAdminController.js";',
      'import { resolveHospitalId } from "./hospitalAdminController.js";\nimport { isHospitalAdminUser, isSuperAdminUser } from "../middlewares/authMiddlewares.js";'
    );
  }
  c = c.replace(
    `    let hospitalId = req.query.hospitalId;\n    if (!hospitalId && req.user?.role === "hospital-admin") {\n      hospitalId = await resolveHospitalId(req);\n    }`,
    `    let hospitalId = isSuperAdminUser(req.user) ? req.query.hospitalId : (req.hospitalId || (await resolveHospitalId(req)));`
  );
  c = c.replace(
    `    let hospitalId = req.body.hospitalId;\n    if (!hospitalId && req.user?.role === "hospital-admin") {\n      hospitalId = await resolveHospitalId(req);\n    }`,
    `    let hospitalId = isSuperAdminUser(req.user) ? req.body.hospitalId : (req.hospitalId || (await resolveHospitalId(req)));`
  );
  c = c.replace(/req\.user\?\.role === "hospital-admin"/g, "isHospitalAdminUser(req.user)");
  return c;
});

// 7. emergencyRoutes.js & emergencyController.js - strict hospital check
patchFile("routes/emergencyRoutes.js", (c) => {
  c = c.replace(
    'router.patch("/:id/status", authenticate, updateEmergencyStatus);',
    'router.patch("/:id/status", authenticate, enforceHospitalScope, updateEmergencyStatus);'
  );
  c = c.replace(
    'router.post("/:id/status", authenticate, updateEmergencyStatus);',
    'router.post("/:id/status", authenticate, enforceHospitalScope, updateEmergencyStatus);'
  );
  return c;
});

patchFile("controllers/emergencyController.js", (c) => {
  c = c.replace(
    `    const filter = {};\n    if (hospitalId) {\n      filter.$or = [{ hospitalId }, { hospitalId: null }];\n    }`,
    `    const filter = {};\n    if (hospitalId) {\n      filter.hospitalId = hospitalId;\n    }`
  );
  c = c.replace(
    `    const emergency = await EmergencyRequest.findById(id);\n    if (!emergency) {\n      return res.status(404).json({ success: false, message: "Emergency request not found" });\n    }`,
    `    const emergency = await EmergencyRequest.findById(id);\n    if (!emergency) {\n      return res.status(404).json({ success: false, message: "Emergency request not found" });\n    }\n    if (req.hospitalId && emergency.hospitalId && String(emergency.hospitalId) !== String(req.hospitalId)) {\n      return res.status(403).json({ success: false, message: "Forbidden: Emergency belongs to another hospital" });\n    }`
  );
  return c;
});

// 8. Secondary hospital-scoped controllers (internalAlert, reportBuilder, businessRule, workflow, task, advancedSupport, globalSearch)
for (const [rel, pattern, rep] of [
  [
    "controllers/internalAlertController.js",
    "const targetHospital = hospitalId || req.user?.hospitalId;",
    "const targetHospital = req.hospitalId || req.user?.hospitalId || hospitalId;"
  ],
  [
    "controllers/reportBuilderController.js",
    "const targetHospital = hospitalId || req.user?.hospitalId;",
    "const targetHospital = req.hospitalId || req.user?.hospitalId || hospitalId;"
  ],
  [
    "controllers/businessRuleController.js",
    "const hospitalId = req.query.hospitalId || req.user?.hospitalId;",
    "const hospitalId = req.hospitalId || req.user?.hospitalId || req.query.hospitalId;"
  ],
  [
    "controllers/workflowController.js",
    "const hospitalId = req.query.hospitalId || req.user?.hospitalId;",
    "const hospitalId = req.hospitalId || req.user?.hospitalId || req.query.hospitalId;"
  ],
  [
    "controllers/taskController.js",
    "const targetHospital = hospitalId || req.user?.hospitalId;",
    "const targetHospital = req.hospitalId || req.user?.hospitalId || hospitalId;"
  ],
  [
    "controllers/advancedSupportController.js",
    "const hospitalId = req.query.hospitalId || req.user?.hospitalId;",
    "const hospitalId = req.hospitalId || req.user?.hospitalId || req.query.hospitalId;"
  ],
  [
    "controllers/globalSearchController.js",
    "const hospitalId = req.query.hospitalId || req.user?.hospitalId;",
    "const hospitalId = req.hospitalId || req.user?.hospitalId || req.query.hospitalId;"
  ],
]) {
  patchFile(rel, (c) => (c.includes(pattern) ? c.replace(pattern, rep) : c));
}

// Fix globalSearchController tasks/support $or bug + scope
patchFile("controllers/globalSearchController.js", (c) => {
  c = c.replace(
    'if (hospitalId) taskFilter.$or = [{ hospitalId }, { hospitalId: null }];',
    'if (hospitalId) taskFilter.hospitalId = hospitalId;'
  );
  c = c.replace(
    'if (hospitalId) ticketFilter.$or = [{ hospitalId }, { hospitalId: null }];',
    'if (hospitalId) ticketFilter.hospitalId = hospitalId;'
  );
  return c;
});

// Add enforceHospitalScope to secondary routes used by Hospital Admin
for (const routeFile of [
  "routes/internalAlertRoutes.js",
  "routes/reportBuilderRoutes.js",
  "routes/businessRuleRoutes.js",
  "routes/workflowRoutes.js",
  "routes/taskRoutes.js",
  "routes/advancedSupportRoutes.js",
  "routes/globalSearchRoutes.js",
  "routes/importExportRoutes.js",
]) {
  patchFile(routeFile, (c) => {
    if (!c.includes("enforceHospitalScope")) {
      c = c.replace(
        'import { authenticate } from "../middlewares/authMiddlewares.js";',
        'import { authenticate, enforceHospitalScope } from "../middlewares/authMiddlewares.js";'
      );
      c = c.replace(/,\s*authenticate,\s*/g, ", authenticate, enforceHospitalScope, ");
    }
    return c;
  });
}

console.log("\nAll backend isolation & auth security patches applied!");
