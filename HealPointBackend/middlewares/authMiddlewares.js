import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import userModel from "../models/userModel.js";

const JWT_SECRET =
  process.env.JWT_SECRET || "healpoint_dev_secret_jwt_key_2026";

export const normalizeRole = (role) =>
  String(role || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

export const isSuperAdminUser = (user) => {
  if (!user) return false;
  const r = normalizeRole(user.role);
  if (r === "super_admin") return true;
  if (r === "admin" && user.isAdmin !== false && !user.hospitalId) return true;
  return false;
};

export const isHospitalAdminUser = (user) => {
  if (!user) return false;
  const r = normalizeRole(user.role);
  return r === "hospital_admin" || (r === "admin" && Boolean(user.hospitalId));
};

export const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token =
      (authHeader
        ? authHeader.startsWith("Bearer ")
          ? authHeader.slice(7).trim()
          : authHeader.trim()
        : null) || req.query?.token;

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Authorization token required",
        code: "UNAUTHORIZED",
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET);

    req.user = decoded;
    if (req.user) {
      if (req.user.id && !req.user._id) req.user._id = req.user.id;
      if (req.user._id && !req.user.id) req.user.id = req.user._id;
    }

    // Verify active status & current role/hospital binding in DB when connected
    if (
      mongoose.connection.readyState === 1 &&
      req.user?.id &&
      mongoose.Types.ObjectId.isValid(String(req.user.id)) &&
      (isHospitalAdminUser(req.user) || isSuperAdminUser(req.user))
    ) {
      const dbUser = await userModel
        .findById(req.user.id)
        .select("role isAdmin isActive hospitalId name email permissions");
      if (dbUser) {
        if (dbUser.isActive === false) {
          return res.status(403).json({
            success: false,
            message: "Account has been deactivated. Please contact Super Administrator.",
            code: "ACCOUNT_DEACTIVATED",
          });
        }
        req.user.role = dbUser.role;
        req.user.isAdmin = dbUser.isAdmin;
        req.user.name = dbUser.name;
        req.user.email = dbUser.email;
        if (Array.isArray(dbUser.permissions)) {
          req.user.permissions = dbUser.permissions;
        }
        if (dbUser.hospitalId) {
          req.user.hospitalId = String(dbUser.hospitalId);
        }
      }
    }

    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token",
      code: "UNAUTHORIZED",
    });
  }
};

export const optionalAuth = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader) {
      const token = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : authHeader.trim();
      const decoded = jwt.verify(token, JWT_SECRET);
      req.user = decoded;
      if (req.user) {
        if (req.user.id && !req.user._id) req.user._id = req.user.id;
        if (req.user._id && !req.user.id) req.user.id = req.user._id;
      }
    }
  } catch {
    // Ignore invalid token in optional auth
  }
  next();
};

export const authorizeRoles = (...roles) => {
  const normalizedAllowed = roles.map((r) => normalizeRole(r));
  return (req, res, next) => {
    const userRole = normalizeRole(req.user?.role);
    if (!req.user || !normalizedAllowed.includes(userRole)) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: insufficient permissions",
        code: "FORBIDDEN",
      });
    }
    next();
  };
};

export const requireSuperAdmin = async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required",
      code: "UNAUTHORIZED",
    });
  }
  if (isSuperAdminUser(req.user)) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: "Forbidden: Super Admin access required",
    code: "FORBIDDEN",
  });
};

export const enforceHospitalScope = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required",
      code: "UNAUTHORIZED",
    });
  }
  if (isSuperAdminUser(req.user)) {
    return next();
  }
  if (isHospitalAdminUser(req.user) || normalizeRole(req.user.role) === "doctor") {
    const hospitalId = req.user.hospitalId || req.user.hospital;
    if (!hospitalId) {
      return res.status(403).json({
        success: false,
        message: "Hospital association required",
        code: "FORBIDDEN",
      });
    }
    const requestedHospitalId =
      req.query?.hospitalId || req.body?.hospitalId || req.params?.hospitalId;
    if (
      requestedHospitalId &&
      String(requestedHospitalId) !== String(hospitalId)
    ) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: Cross-hospital access denied",
        code: "CROSS_HOSPITAL_FORBIDDEN",
      });
    }
    req.hospitalId = String(hospitalId);
    return next();
  }
  return res.status(403).json({
    success: false,
    message: "Access forbidden for this role",
    code: "FORBIDDEN",
  });
};

export const requireHospitalPermission = (...requiredPerms) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
        code: "UNAUTHORIZED",
      });
    }
    if (isSuperAdminUser(req.user) || !isHospitalAdminUser(req.user)) {
      return next();
    }
    const assigned = req.user.permissions;
    if (!Array.isArray(assigned)) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: Module permissions not configured",
        code: "PERMISSION_DENIED",
      });
    }
    const allowed = requiredPerms.some((perm) => assigned.includes(perm));
    if (!allowed) {
      return res.status(403).json({
        success: false,
        message: `Forbidden: Missing required module permission (${requiredPerms.join(" or ")})`,
        code: "PERMISSION_DENIED",
        requiredPermissions: requiredPerms,
      });
    }
    return next();
  };
};

export default {
  authenticate,
  optionalAuth,
  authorizeRoles,
  requireSuperAdmin,
  enforceHospitalScope,
  requireHospitalPermission,
  isSuperAdminUser,
  isHospitalAdminUser,
  normalizeRole,
};
