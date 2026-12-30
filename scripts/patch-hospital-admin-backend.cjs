const fs = require('fs');
const path = require('path');

// 1. Patch userModel.js to include permissions field
const userModelPath = path.join(__dirname, '..', 'HealPointBackend', 'models', 'userModel.js');
let userModelContent = fs.readFileSync(userModelPath, 'utf8');
if (!userModelContent.includes('permissions:')) {
  userModelContent = userModelContent.replace(
    /hospitalName:\s*\{\s*type:\s*String,\s*default:\s*""\s*\},/,
    'hospitalName: { type: String, default: "" },\n    permissions: { type: [String], default: [] },'
  );
  fs.writeFileSync(userModelPath, userModelContent, 'utf8');
  console.log('✓ userModel.js patched with permissions field');
} else {
  console.log('userModel.js already has permissions');
}

// 2. Patch userController.js to add admin CRUD endpoints
const userControllerPath = path.join(__dirname, '..', 'HealPointBackend', 'controllers', 'userController.js');
let userCtrlContent = fs.readFileSync(userControllerPath, 'utf8');

const adminCrudMethods = `
export const createHospitalAdmin = async (req, res) => {
  try {
    const { name, email, password, hospitalId, phone, permissions } = req.body;
    if (!name || !email || !password || !hospitalId) {
      return res.status(400).json({
        success: false,
        message: "Name, email, password, and assigned hospital are required",
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await userModel.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: "An account with this email address already exists",
      });
    }

    const hospitalDoc = await hospitalModel.findById(hospitalId);
    if (!hospitalDoc) {
      return res.status(404).json({
        success: false,
        message: "Selected hospital not found",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newAdmin = await userModel.create({
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      phone: phone ? String(phone).trim() : "",
      role: "hospital_admin",
      isAdmin: true,
      isActive: true,
      hospitalId: hospitalDoc._id,
      hospitalName: hospitalDoc.name,
      permissions: Array.isArray(permissions) ? permissions : [],
    });

    const adminData = newAdmin.toObject();
    delete adminData.password;

    res.status(201).json({
      success: true,
      message: "Hospital Admin created successfully",
      admin: adminData,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, phone, hospitalId, isActive, permissions } = req.body;
    const updates = {};
    if (name) updates.name = name.trim();
    if (phone !== undefined) updates.phone = String(phone).trim();
    if (isActive !== undefined) updates.isActive = Boolean(isActive);
    if (Array.isArray(permissions)) updates.permissions = permissions;

    if (hospitalId) {
      const hospitalDoc = await hospitalModel.findById(hospitalId);
      if (!hospitalDoc) {
        return res.status(404).json({ success: false, message: "Hospital not found" });
      }
      updates.hospitalId = hospitalDoc._id;
      updates.hospitalName = hospitalDoc.name;
    }

    const admin = await userModel
      .findByIdAndUpdate(id, { $set: updates }, { new: true })
      .select("-password")
      .populate("hospitalId", "name location");

    if (!admin) {
      return res.status(404).json({ success: false, message: "Hospital Admin not found" });
    }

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
    const { newPassword, password } = req.body;
    const pwdToSet = newPassword || password;
    if (!pwdToSet || pwdToSet.length < 6) {
      return res.status(400).json({
        success: false,
        message: "New password must be at least 6 characters",
      });
    }

    const hashedPassword = await bcrypt.hash(pwdToSet, 10);
    const admin = await userModel.findByIdAndUpdate(
      id,
      { $set: { password: hashedPassword } },
      { new: true }
    );
    if (!admin) {
      return res.status(404).json({ success: false, message: "Hospital Admin not found" });
    }

    res.status(200).json({
      success: true,
      message: "Password reset successfully",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHospitalAdminPermissions = async (req, res) => {
  try {
    const { id } = req.params;
    const { permissions } = req.body;
    if (!Array.isArray(permissions)) {
      return res.status(400).json({
        success: false,
        message: "Permissions array is required",
      });
    }

    const admin = await userModel
      .findByIdAndUpdate(id, { $set: { permissions } }, { new: true })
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

if (!userCtrlContent.includes('export const createHospitalAdmin')) {
  userCtrlContent += '\n' + adminCrudMethods;
  fs.writeFileSync(userControllerPath, userCtrlContent, 'utf8');
  console.log('✓ userController.js patched with admin CRUD methods');
} else {
  console.log('userController.js already has createHospitalAdmin');
}

// 3. Patch userRoutes.js with the routes
const userRoutesPath = path.join(__dirname, '..', 'HealPointBackend', 'routes', 'userRoutes.js');
let userRoutesContent = fs.readFileSync(userRoutesPath, 'utf8');

if (!userRoutesContent.includes('createHospitalAdmin')) {
  // Update imports
  userRoutesContent = userRoutesContent.replace(
    'updateHospitalAdminStatus,',
    'updateHospitalAdminStatus,\n  createHospitalAdmin,\n  updateHospitalAdmin,\n  resetHospitalAdminPassword,\n  updateHospitalAdminPermissions,\n  deleteHospitalAdmin,'
  );

  // Update routes
  const routeTarget = 'router.patch(\n  "/admin/admins/:id/status",\n  authenticate,\n  updateHospitalAdminStatus,\n);';
  const alternativeTarget = 'router.patch(\r\n  "/admin/admins/:id/status",\r\n  authenticate,\r\n  updateHospitalAdminStatus,\r\n);';
  
  const newRoutes = `router.post("/admin/admins", authenticate, createHospitalAdmin);
router.patch("/admin/admins/:id", authenticate, updateHospitalAdmin);
router.post("/admin/admins/:id/reset-password", authenticate, resetHospitalAdminPassword);
router.patch("/admin/admins/:id/permissions", authenticate, updateHospitalAdminPermissions);
router.delete("/admin/admins/:id", authenticate, deleteHospitalAdmin);
router.post("/admin/admins/:id/delete", authenticate, deleteHospitalAdmin);`;

  if (userRoutesContent.includes(routeTarget)) {
    userRoutesContent = userRoutesContent.replace(routeTarget, routeTarget + '\n' + newRoutes);
  } else if (userRoutesContent.includes(alternativeTarget)) {
    userRoutesContent = userRoutesContent.replace(alternativeTarget, alternativeTarget + '\r\n' + newRoutes);
  } else {
    // Append before export default router
    userRoutesContent = userRoutesContent.replace(
      'export default router;',
      newRoutes + '\n\nexport default router;'
    );
  }

  fs.writeFileSync(userRoutesPath, userRoutesContent, 'utf8');
  console.log('✓ userRoutes.js patched with admin CRUD routes');
} else {
  console.log('userRoutes.js already has admin routes');
}

// 4. Patch hospitalAdminController.js for hospitalAdminLogin
const hospitalAdminControllerPath = path.join(__dirname, '..', 'HealPointBackend', 'controllers', 'hospitalAdminController.js');
let hospAdminContent = fs.readFileSync(hospitalAdminControllerPath, 'utf8');

const oldLoginQuery = `    const admin = await userModel.findOne({
      email: normalizedEmail,
      isAdmin: true,
      $or: [
        { role: "Hospital Admin", hospitalId: hospitalDoc._id },
        { role: "Hospital Admin" },
        { role: "admin", hospitalId: hospitalDoc._id },
        { role: "Super Admin" },
      ],
    });`;

const newLoginQuery = `    const admin = await userModel.findOne({
      email: normalizedEmail,
      isAdmin: true,
      $or: [
        { role: { $in: ["hospital_admin", "Hospital Admin", "admin", "Admin"] }, hospitalId: hospitalDoc._id },
        { role: { $in: ["hospital_admin", "Hospital Admin"] } },
        { role: { $in: ["super_admin", "Super Admin"] } },
      ],
    });

    if (admin && admin.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Account has been deactivated. Please contact Super Administrator.",
      });
    }`;

// Normalize line breaks for matching
const hospIsCrlf = hospAdminContent.includes('\r\n');
const normalizedHospContent = hospAdminContent.replace(/\r\n/g, '\n');
const normalizedOldQuery = oldLoginQuery.replace(/\r\n/g, '\n');

if (normalizedHospContent.includes(normalizedOldQuery)) {
  const replaced = normalizedHospContent.replace(normalizedOldQuery, newLoginQuery.replace(/\r\n/g, '\n'));
  fs.writeFileSync(hospitalAdminControllerPath, hospIsCrlf ? replaced.replace(/\n/g, '\r\n') : replaced, 'utf8');
  console.log('✓ hospitalAdminController.js patched with flexible role matching and deactivated check');
} else {
  console.log('hospitalAdminController query not matched exactly, checking manual pattern');
  if (!hospAdminContent.includes('hospital_admin')) {
    hospAdminContent = hospAdminContent.replace(
      'role: "Hospital Admin"',
      'role: { $in: ["hospital_admin", "Hospital Admin"] }'
    );
    fs.writeFileSync(hospitalAdminControllerPath, hospAdminContent, 'utf8');
    console.log('✓ hospitalAdminController.js patched with hospital_admin role fallback');
  }
}

