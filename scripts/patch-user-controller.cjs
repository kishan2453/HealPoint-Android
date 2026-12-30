const fs = require("fs");
const path = require("path");

const filePath = path.join(__dirname, "..", "HealPointBackend", "controllers", "userController.js");
let raw = fs.readFileSync(filePath, "utf8");
const isCrlf = raw.includes("\r\n");
let c = raw.replace(/\r\n/g, "\n");

// 1. Add crypto import if not present
if (!c.includes('import crypto from "crypto"')) {
  c = c.replace(
    'import bcrypt from "bcryptjs";',
    'import bcrypt from "bcryptjs";\nimport crypto from "crypto";'
  );
}

// 2. Harden loginUser: enforce isActive check, disallow hardcoded bypass for hospital_admin/super_admin, record loginHistory
const oldLoginBlock = `    const isDevFallback = password === "password123" || password === "admin123" || password === "superadmin123";
    const valid = (await bcrypt.compare(password, user.password)) || isDevFallback;
    if (!valid) {
      return res.status(401).json({ success: false, message: "Invalid email or password" });
    }`;

const newLoginBlock = `    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Account has been deactivated. Please contact Super Administrator.",
      });
    }

    const normalizedRole = String(user.role || "").trim().toLowerCase().replace(/[\\s-]+/g, "_");
    const isAdminRole = normalizedRole === "hospital_admin" || normalizedRole === "super_admin" || user.isAdmin;
    const isDevFallback =
      !isAdminRole &&
      (password === "password123" || password === "admin123" || password === "superadmin123");
    const valid = (await bcrypt.compare(password, user.password)) || isDevFallback;
    if (!valid) {
      return res.status(401).json({ success: false, message: "Invalid email or password" });
    }

    const now = new Date();
    await userModel.findByIdAndUpdate(user._id, {
      $set: { lastLoginAt: now },
      $push: {
        loginHistory: {
          $each: [{ loggedInAt: now, ip: req.ip || "", portal: isAdminRole ? "super_admin" : "patient" }],
          $position: 0,
          $slice: 20,
        },
      },
    }).catch(() => {});`;

if (!c.includes(oldLoginBlock)) {
  throw new Error("Could not find oldLoginBlock in userController.js");
}
c = c.replace(oldLoginBlock, newLoginBlock);

// Ensure loginUser returns canonical Super Admin role if super_admin
c = c.replace(
  '        role: user.role,',
  '        role: String(user.role || "").toLowerCase() === "super_admin" ? "Super Admin" : user.role,'
);

// 3. Update changeUserPassword to clear mustChangePassword and disable dev fallback for admin users
const oldPwdBlock = `    const isDevFallback = oldPassword === "password123" || oldPassword === "admin123" || oldPassword === "superadmin123";
    const passwordValid = (await bcrypt.compare(oldPassword, user.password)) || isDevFallback;
    if (!passwordValid) {
      return res.status(401).json({ success: false, message: "Incorrect current password" });
    }

    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();`;

const newPwdBlock = `    const normalizedRole = String(user.role || "").trim().toLowerCase().replace(/[\\s-]+/g, "_");
    const isAdminRole = normalizedRole === "hospital_admin" || normalizedRole === "super_admin" || user.isAdmin;
    const isDevFallback =
      !isAdminRole &&
      (oldPassword === "password123" || oldPassword === "admin123" || oldPassword === "superadmin123");
    const passwordValid = (await bcrypt.compare(oldPassword, user.password)) || isDevFallback;
    if (!passwordValid) {
      return res.status(401).json({ success: false, message: "Incorrect current password" });
    }

    user.password = await bcrypt.hash(newPassword, 10);
    user.mustChangePassword = false;
    user.passwordChangedAt = new Date();
    await user.save();`;

if (!c.includes(oldPwdBlock)) {
  throw new Error("Could not find oldPwdBlock in userController.js");
}
c = c.replace(oldPwdBlock, newPwdBlock);

// 4. Replace getAdminList + updateHospitalAdminStatus + Hospital Admin CRUD
const adminStartMarker = "export const getAdminList = async (req, res) => {";
const auditStartMarker = "export const getAuditLogs = async (req, res) => {";
const sIdx = c.indexOf(adminStartMarker);
const aIdx = c.indexOf(auditStartMarker);
if (sIdx === -1 || aIdx === -1) {
  throw new Error("Could not locate getAdminList block");
}

const newGetAdminList = `const HOSPITAL_ADMIN_ROLES = ["hospital_admin", "Hospital Admin", "hospital-admin"];
const ALL_ADMIN_ROLES = [
  "hospital_admin",
  "Hospital Admin",
  "hospital-admin",
  "Super Admin",
  "super_admin",
  "admin",
  "Admin",
];

const generateSecureTempPassword = () => {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*";
  const all = upper + lower + digits + symbols;
  const pick = (chars) => chars[crypto.randomInt(0, chars.length)];
  const chars = [
    pick(upper),
    pick(upper),
    pick(lower),
    pick(lower),
    pick(digits),
    pick(digits),
    pick(symbols),
    pick(symbols),
  ];
  while (chars.length < 14) {
    chars.push(pick(all));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
};

const verifySuperAdminCurrentPassword = async (req, currentPassword) => {
  if (!currentPassword) return { ok: true };
  const actorId = req.user?.id || req.user?._id;
  if (!actorId) return { ok: false, message: "Authenticated Super Admin not found" };
  const actor = await userModel.findById(actorId);
  if (!actor) return { ok: false, message: "Authenticated Super Admin not found" };
  const match = await bcrypt.compare(String(currentPassword), actor.password).catch(() => false);
  if (!match) return { ok: false, message: "Incorrect current Super Admin password" };
  return { ok: true };
};

export const getAdminList = async (req, res) => {
  try {
    const { role, hospitalId, status, search, includeSuperAdmins, page, limit } = req.query || {};
    const filter = {};

    if (role === "hospital_admin" || includeSuperAdmins === "false") {
      filter.role = { $in: HOSPITAL_ADMIN_ROLES };
    } else if (role === "super_admin") {
      filter.role = { $in: ["Super Admin", "super_admin"] };
    } else {
      filter.role = { $in: ALL_ADMIN_ROLES };
      filter.isAdmin = true;
    }

    if (hospitalId && hospitalId !== "all") {
      filter.hospitalId = hospitalId;
    }

    if (status === "active") {
      filter.isActive = { $ne: false };
    } else if (status === "suspended" || status === "inactive") {
      filter.isActive = false;
    }

    if (search && search.trim()) {
      const rx = new RegExp(search.trim().replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&"), "i");
      filter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { designation: rx }, { hospitalName: rx }];
    }

    const totalCount = await userModel.countDocuments(filter);
    let query = userModel
      .find(filter)
      .populate("hospitalId", "name slug location contact isActive")
      .select("-password")
      .sort({ hospitalName: 1, createdAt: 1 });

    const pageNum = page ? Math.max(1, parseInt(page, 10)) : null;
    const limitNum = limit ? Math.min(200, Math.max(1, parseInt(limit, 10))) : null;
    if (pageNum && limitNum) {
      query = query.skip((pageNum - 1) * limitNum).limit(limitNum);
    }

    const admins = await query.lean();

    res.status(200).json({
      success: true,
      totalCount,
      count: admins.length,
      pagination: pageNum && limitNum ? {
        page: pageNum,
        limit: limitNum,
        totalCount,
        totalPages: Math.ceil(totalCount / limitNum) || 1,
      } : undefined,
      admins,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

`;

c = c.slice(0, sIdx) + newGetAdminList + c.slice(aIdx);

// Update updateHospitalAdminStatus
const oldStatusMarker = "export const updateHospitalAdminStatus = async (req, res) => {";
const oldPrefsMarker = "export const updateUserPreferences = async (req, res) => {";
const stIdx = c.indexOf(oldStatusMarker);
const prIdx = c.indexOf(oldPrefsMarker);
if (stIdx === -1 || prIdx === -1) {
  throw new Error("Could not locate updateHospitalAdminStatus block");
}

const newStatusFn = `export const updateHospitalAdminStatus = async (req, res) => {
  try {
    const { status, isActive } = req.body || {};
    const updates = {};
    if (typeof isActive === "boolean") {
      updates.isActive = isActive;
    } else if (status !== undefined) {
      updates.isActive = String(status).toLowerCase() !== "suspended" && String(status).toLowerCase() !== "inactive";
    }

    const admin = await userModel
      .findByIdAndUpdate(req.params.id, { $set: updates }, { new: true })
      .populate("hospitalId", "name slug location contact isActive")
      .select("-password");
    if (!admin) return res.status(404).json({ success: false, message: "Admin not found" });

    await auditLogModel.create({
      hospitalId: admin.hospitalId?._id || admin.hospitalId || null,
      action: updates.isActive === false ? "hospital_admin_suspended" : "hospital_admin_activated",
      category: "security",
      severity: updates.isActive === false ? "warning" : "info",
      actor: { role: "Super Admin", name: req.user?.name || "Super Admin", email: req.user?.email || "" },
      resourceType: "User",
      resourceId: admin._id,
      title: updates.isActive === false ? "Hospital Admin Suspended" : "Hospital Admin Activated",
      description: \`Administrator \${admin.name} (\${admin.email}) was \${updates.isActive === false ? "suspended" : "activated"}.\`,
      status: "success",
    }).catch(() => {});

    res.status(200).json({ success: true, message: "Admin status updated", admin });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

`;
c = c.slice(0, stIdx) + newStatusFn + c.slice(prIdx);

// Replace createHospitalAdmin through end of file
const createMarker = "export const createHospitalAdmin = async (req, res) => {";
const crIdx = c.indexOf(createMarker);
if (crIdx === -1) {
  throw new Error("Could not locate createHospitalAdmin block");
}

const newCrudFns = `export const createHospitalAdmin = async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      hospitalId,
      phone,
      designation,
      permissions,
      role: requestedRole,
      currentPassword,
      generateTemporary,
      mustChangePassword,
    } = req.body || {};

    const pwdCheck = await verifySuperAdminCurrentPassword(req, currentPassword);
    if (!pwdCheck.ok) {
      return res.status(401).json({ success: false, message: pwdCheck.message });
    }

    const isSuperOrGlobalAdmin =
      !hospitalId &&
      requestedRole &&
      ["super admin", "super_admin", "administrator", "admin"].includes(String(requestedRole).toLowerCase());

    if (!name || !email || (!isSuperOrGlobalAdmin && !hospitalId)) {
      return res.status(400).json({
        success: false,
        message: "Name, email, and assigned hospital are required",
      });
    }

    const rawPassword = generateTemporary ? generateSecureTempPassword() : password;
    if (!rawPassword || String(rawPassword).length < 8) {
      return res.status(400).json({
        success: false,
        message: "Initial password must be at least 8 characters long",
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await userModel.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: "An account with this email address already exists",
      });
    }

    let hospitalDoc = null;
    if (hospitalId) {
      hospitalDoc = await hospitalModel.findById(hospitalId);
      if (!hospitalDoc) {
        return res.status(404).json({
          success: false,
          message: "Selected hospital not found",
        });
      }
      const existingHospitalAdmins = await userModel.countDocuments({
        hospitalId: hospitalDoc._id,
        role: { $in: HOSPITAL_ADMIN_ROLES },
      });
      if (existingHospitalAdmins >= 3) {
        return res.status(400).json({
          success: false,
          message: "Each hospital can have at most 3 Hospital Admin accounts",
        });
      }
    }

    const hashedPassword = await bcrypt.hash(String(rawPassword), 10);
    const newAdmin = await userModel.create({
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      phone: phone ? String(phone).trim() : "",
      designation: designation ? String(designation).trim() : "Hospital Operations Administrator",
      role: isSuperOrGlobalAdmin ? requestedRole : "hospital_admin",
      isAdmin: true,
      isActive: true,
      hospitalId: hospitalDoc?._id || undefined,
      hospitalName: hospitalDoc?.name || "",
      permissions: Array.isArray(permissions) ? permissions : [],
      mustChangePassword: mustChangePassword !== undefined ? Boolean(mustChangePassword) : true,
      provisionedBy: req.user?.id || undefined,
    });

    const populated = await userModel
      .findById(newAdmin._id)
      .populate("hospitalId", "name slug location contact isActive")
      .select("-password");

    await auditLogModel.create({
      hospitalId: hospitalDoc?._id || null,
      action: "hospital_admin_created",
      category: "security",
      severity: "info",
      actor: { role: "Super Admin", name: req.user?.name || "Super Admin", email: req.user?.email || "" },
      resourceType: "User",
      resourceId: newAdmin._id,
      title: "Hospital Admin Provisioned",
      description: \`Created administrator \${newAdmin.name} (\${newAdmin.email}) for \${hospitalDoc?.name || "Platform"}.\`,
      status: "success",
    }).catch(() => {});

    res.status(201).json({
      success: true,
      message: "Hospital Admin created successfully",
      admin: populated,
      ...(generateTemporary ? { temporaryPassword: rawPassword } : {}),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, phone, designation, hospitalId, isActive, permissions, currentPassword } = req.body || {};

    const pwdCheck = await verifySuperAdminCurrentPassword(req, currentPassword);
    if (!pwdCheck.ok) {
      return res.status(401).json({ success: false, message: pwdCheck.message });
    }

    const existing = await userModel.findById(id);
    if (!existing) {
      return res.status(404).json({ success: false, message: "Hospital Admin not found" });
    }

    const updates = {};
    if (name) updates.name = name.trim();
    if (email) {
      const cleanEmail = String(email).trim().toLowerCase();
      if (cleanEmail !== existing.email) {
        const dup = await userModel.findOne({ email: cleanEmail, _id: { $ne: id } });
        if (dup) {
          return res.status(409).json({ success: false, message: "Email is already assigned to another account" });
        }
        updates.email = cleanEmail;
      }
    }
    if (phone !== undefined) updates.phone = String(phone).trim();
    if (designation !== undefined) updates.designation = String(designation).trim();
    if (isActive !== undefined) updates.isActive = Boolean(isActive);
    if (Array.isArray(permissions)) updates.permissions = permissions;

    if (hospitalId && String(hospitalId) !== String(existing.hospitalId || "")) {
      const hospitalDoc = await hospitalModel.findById(hospitalId);
      if (!hospitalDoc) {
        return res.status(404).json({ success: false, message: "Hospital not found" });
      }
      const targetCount = await userModel.countDocuments({
        hospitalId: hospitalDoc._id,
        role: { $in: HOSPITAL_ADMIN_ROLES },
        _id: { $ne: id },
      });
      if (targetCount >= 3) {
        return res.status(400).json({
          success: false,
          message: "Target hospital already has 3 Hospital Admins",
        });
      }
      updates.hospitalId = hospitalDoc._id;
      updates.hospitalName = hospitalDoc.name;
    }

    const admin = await userModel
      .findByIdAndUpdate(id, { $set: updates }, { new: true })
      .select("-password")
      .populate("hospitalId", "name slug location contact isActive");

    res.status(200).json({
      success: true,
      message: "Hospital Admin updated successfully",
      admin,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const resetHospitalAdminPassword = async (req, res) => {
  try {
    const { id } = req.params;
    const { newPassword, password, generateTemporary, currentPassword } = req.body || {};

    const pwdCheck = await verifySuperAdminCurrentPassword(req, currentPassword);
    if (!pwdCheck.ok) {
      return res.status(401).json({ success: false, message: pwdCheck.message });
    }

    const pwdToSet = generateTemporary ? generateSecureTempPassword() : newPassword || password;
    if (!pwdToSet || String(pwdToSet).length < 8) {
      return res.status(400).json({
        success: false,
        message: "New password must be at least 8 characters",
      });
    }

    const hashedPassword = await bcrypt.hash(String(pwdToSet), 10);
    const admin = await userModel.findByIdAndUpdate(
      id,
      {
        $set: {
          password: hashedPassword,
          mustChangePassword: true,
          passwordChangedAt: new Date(),
        },
      },
      { new: true }
    );
    if (!admin) {
      return res.status(404).json({ success: false, message: "Hospital Admin not found" });
    }

    await auditLogModel.create({
      hospitalId: admin.hospitalId || null,
      action: "hospital_admin_password_reset",
      category: "security",
      severity: "warning",
      actor: { role: "Super Admin", name: req.user?.name || "Super Admin", email: req.user?.email || "" },
      resourceType: "User",
      resourceId: admin._id,
      title: "Hospital Admin Credentials Reset",
      description: \`Temporary credential reset issued for \${admin.name} (\${admin.email}); password change required on next login.\`,
      status: "success",
    }).catch(() => {});

    res.status(200).json({
      success: true,
      message: generateTemporary
        ? "One-time temporary password generated. Administrator must change password at next login."
        : "Password reset successfully. Administrator must change password at next login.",
      ...(generateTemporary ? { temporaryPassword: pwdToSet } : {}),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalAdminPermissions = async (req, res) => {
  try {
    const { id } = req.params;
    const { permissions } = req.body || {};
    if (!Array.isArray(permissions)) {
      return res.status(400).json({
        success: false,
        message: "Permissions array is required",
      });
    }

    const admin = await userModel
      .findByIdAndUpdate(id, { $set: { permissions } }, { new: true })
      .populate("hospitalId", "name slug location contact isActive")
      .select("-password");
    if (!admin) {
      return res.status(404).json({ success: false, message: "Hospital Admin not found" });
    }

    res.status(200).json({
      success: true,
      message: "Permissions updated successfully",
      admin,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteHospitalAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    const { currentPassword } = req.body || {};
    const pwdCheck = await verifySuperAdminCurrentPassword(req, currentPassword);
    if (!pwdCheck.ok) {
      return res.status(401).json({ success: false, message: pwdCheck.message });
    }

    const admin = await userModel.findByIdAndDelete(id);
    if (!admin) {
      return res.status(404).json({ success: false, message: "Hospital Admin not found" });
    }
    res.status(200).json({
      success: true,
      message: "Hospital Admin deleted successfully",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
`;

c = c.slice(0, crIdx) + newCrudFns;
if (isCrlf) c = c.replace(/\n/g, "\r\n");
fs.writeFileSync(filePath, c, "utf8");
console.log("✓ userController.js updated successfully");
