import { useEffect, useMemo, useRef, useState } from "react";
import {
  FaCheck,
  FaCheckCircle,
  FaChevronLeft,
  FaChevronRight,
  FaCopy,
  FaEdit,
  FaExclamationTriangle,
  FaEye,
  FaKey,
  FaPause,
  FaPhoneAlt,
  FaPlay,
  FaPlus,
  FaSave,
  FaSearch,
  FaShieldAlt,
  FaSyncAlt,
  FaTimes,
  FaTrash,
  FaUserCog,
} from "react-icons/fa";
import Layout from "../components/Layout/Layout";
import API from "../Api/API";
import toast from "../utils/notify";
import {
  MODULE_PERMISSIONS,
  ALL_PERMISSION_IDS,
  DEFAULT_HOSPITAL_ADMIN_PERMISSIONS,
} from "../utils/permissions";

const emptyForm = {
  name: "",
  email: "",
  phone: "",
  designation: "Hospital Operations Administrator",
  password: "",
  generateTemporary: true,
  currentPassword: "",
  hospitalId: "",
};

const PAGE_SIZE = 9;
const hospitalIdOf = (value) => value?._id || value || "";

const formatRoleLabel = (role) => {
  const norm = String(role || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (norm === "hospital_admin") return "Hospital Admin";
  if (norm === "super_admin") return "Super Admin";
  return role || "Hospital Admin";
};

const formatConsistentDate = (value) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const formatConsistentDateTime = (value) => {
  if (!value) return "Never signed in";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Never signed in";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
};

const resolveAdminStatus = (admin) => {
  if (admin?.isActive === false) {
    return { label: "Suspended", badgeClass: "sa-badge-inactive" };
  }
  if (admin?.status === "pending" || admin?.pendingVerification) {
    return { label: "Pending", badgeClass: "sa-badge-pending" };
  }
  return { label: "Active", badgeClass: "sa-badge-active" };
};

const HospitalAdminManagement = () => {
  const [admins, setAdmins] = useState([]);
  const [hospitals, setHospitals] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState(null);
  const [filters, setFilters] = useState({
    search: "",
    hospitalId: "",
    status: "all",
  });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const refreshingRef = useRef(false);

  const [viewingTarget, setViewingTarget] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [resetMode, setResetMode] = useState("auto"); // "auto" | "manual"
  const [resetPassword, setResetPassword] = useState("");
  const [resetSuperPwd, setResetSuperPwd] = useState("");
  const [issuedCredential, setIssuedCredential] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletePassword, setDeletePassword] = useState("");
  const [permissionsTarget, setPermissionsTarget] = useState(null);
  const [permissionsSelection, setPermissionsSelection] = useState([]);
  const [permissionsBusy, setPermissionsBusy] = useState(false);
  const [statusConfirmTarget, setStatusConfirmTarget] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = async ({ isManualRefresh = false } = {}) => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setLoadError("");

    try {
      const [adminResponse, hospitalResponse] = await Promise.all([
        API.get("/user/admin/admins", { params: { role: "hospital_admin" } }),
        API.get("/hospital/get-all"),
      ]);
      const loadedAdmins = (adminResponse.data?.admins || []).filter((a) =>
        /hospital/i.test(String(a.role || "")),
      );
      setAdmins(loadedAdmins);
      setHospitals(hospitalResponse.data?.hospitals || []);
      if (isManualRefresh) {
        toast.success(`Refreshed ${loadedAdmins.length} Hospital Admin records`);
      }
    } catch (error) {
      const msg =
        error.response?.data?.message || "Unable to load Hospital Admins";
      setLoadError(msg);
      toast.error(msg);
    } finally {
      refreshingRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const visibleAdmins = useMemo(() => {
    const search = filters.search.trim().toLowerCase();
    return admins.filter((admin) => {
      const hospitalId = String(hospitalIdOf(admin.hospitalId));
      const matchesSearch =
        !search ||
        [
          admin.name,
          admin.email,
          admin.phone,
          admin.designation,
          admin.hospitalId?.name,
          admin.hospitalName,
          admin.hospitalId?.slug,
          hospitalId,
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(search));
      const matchesHospital =
        !filters.hospitalId || hospitalId === String(filters.hospitalId);
      const matchesStatus =
        filters.status === "all" ||
        (filters.status === "active"
          ? admin.isActive !== false
          : filters.status === "pending"
            ? admin.isActive !== false && Boolean(admin.mustChangePassword)
            : admin.isActive === false);
      return matchesSearch && matchesHospital && matchesStatus;
    });
  }, [admins, filters]);

  const totalPages = Math.max(1, Math.ceil(visibleAdmins.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const paginatedAdmins = useMemo(() => {
    const startIdx = (safePage - 1) * PAGE_SIZE;
    return visibleAdmins.slice(startIdx, startIdx + PAGE_SIZE);
  }, [visibleAdmins, safePage]);

  const activeCount = useMemo(
    () => admins.filter((a) => a.isActive !== false).length,
    [admins],
  );
  const suspendedCount = admins.length - activeCount;

  const hasActiveFilters = Boolean(
    filters.search.trim() || filters.hospitalId || filters.status !== "all",
  );

  const clearFilters = () => {
    setFilters({ search: "", hospitalId: "", status: "all" });
    setPage(1);
  };

  const startCreate = () => {
    setEditing(null);
    setForm(emptyForm);
  };

  const startEdit = (admin) => {
    setEditing(admin);
    setForm({
      name: admin.name || "",
      email: admin.email || "",
      phone: admin.phone || "",
      designation: admin.designation || "Hospital Operations Administrator",
      password: "",
      generateTemporary: false,
      currentPassword: "",
      hospitalId: hospitalIdOf(admin.hospitalId),
    });
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!form.name || !form.email || !form.hospitalId || !form.currentPassword) {
      return toast.error(
        "Name, email, hospital and current Super Admin password are required",
      );
    }
    if (!editing && !form.generateTemporary && (!form.password || form.password.length < 8)) {
      return toast.error(
        "Initial password must be at least 8 characters (or enable auto-generate)",
      );
    }

    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        designation: form.designation.trim(),
        hospitalId: form.hospitalId,
        currentPassword: form.currentPassword,
      };
      if (!editing) {
        if (form.generateTemporary) {
          payload.generateTemporary = true;
        } else {
          payload.password = form.password;
        }
      }

      const response = editing
        ? await API.patch(`/user/admin/admins/${editing._id}`, payload)
        : await API.post("/user/admin/admins", payload);

      toast.success(
        response.data.message ||
          (editing ? "Hospital Admin updated" : "Hospital Admin created"),
      );

      if (response.data?.temporaryPassword) {
        setIssuedCredential({
          name: response.data.admin?.name || payload.name,
          email: response.data.admin?.email || payload.email,
          hospitalName:
            response.data.admin?.hospitalId?.name ||
            hospitals.find((h) => h._id === payload.hospitalId)?.name ||
            "Assigned Hospital",
          hospitalId: payload.hospitalId,
          temporaryPassword: response.data.temporaryPassword,
        });
      }

      startCreate();
      await load();
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Hospital Admin action failed",
      );
    } finally {
      setBusy(false);
    }
  };

  const openPermissionsModal = (admin) => {
    setPermissionsTarget(admin);
    setPermissionsSelection(
      Array.isArray(admin.permissions)
        ? admin.permissions
        : DEFAULT_HOSPITAL_ADMIN_PERMISSIONS,
    );
  };

  const togglePermissionSelection = (id) => {
    setPermissionsSelection((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  };

  const saveAdminPermissions = async () => {
    if (!permissionsTarget) return;
    setPermissionsBusy(true);
    try {
      const response = await API.patch(
        `/user/admin/admins/${permissionsTarget._id}/permissions`,
        { permissions: permissionsSelection },
      );
      const updated = response.data?.admin;
      if (updated) {
        setAdmins((prev) =>
          prev.map((a) => (a._id === updated._id ? { ...a, permissions: updated.permissions || [] } : a)),
        );
        if (viewingTarget?._id === updated._id) {
          setViewingTarget((prev) => (prev ? { ...prev, permissions: updated.permissions || [] } : prev));
        }
      }
      toast.success(
        response.data.message || "Permissions updated successfully",
      );
      setPermissionsTarget(null);
      await load();
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Failed to update permissions",
      );
    } finally {
      setPermissionsBusy(false);
    }
  };

  const confirmToggleStatus = async () => {
    if (!statusConfirmTarget) return;
    const target = statusConfirmTarget;
    setStatusConfirmTarget(null);
    try {
      await API.patch(`/user/admin/admins/${target._id}/status`, {
        isActive: target.isActive === false,
      });
      toast.success(
        `Hospital Admin ${target.isActive === false ? "activated" : "suspended"}`,
      );
      await load();
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Unable to update admin status",
      );
    }
  };

  const resetAdminPassword = async (event) => {
    event.preventDefault();
    if (!resetTarget) return;
    if (resetMode === "manual" && (!resetPassword || resetPassword.length < 8)) {
      return toast.error("Enter a strong password (minimum 8 characters)");
    }
    setBusy(true);
    try {
      const payload =
        resetMode === "auto"
          ? { generateTemporary: true, currentPassword: resetSuperPwd || undefined }
          : { newPassword: resetPassword, currentPassword: resetSuperPwd || undefined };

      const res = await API.patch(
        `/user/admin/admins/${resetTarget._id}/reset-password`,
        payload,
      );
      toast.success(res.data?.message || "Hospital Admin password reset");

      if (res.data?.temporaryPassword) {
        setIssuedCredential({
          name: resetTarget.name,
          email: resetTarget.email,
          hospitalName: resetTarget.hospitalId?.name || resetTarget.hospitalName || "Assigned Hospital",
          hospitalId: hospitalIdOf(resetTarget.hospitalId),
          temporaryPassword: res.data.temporaryPassword,
        });
      }

      setResetTarget(null);
      setResetPassword("");
      setResetSuperPwd("");
      await load();
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to reset password");
    } finally {
      setBusy(false);
    }
  };

  const confirmDeleteAdmin = async (event) => {
    event.preventDefault();
    if (!deleteTarget) return;
    if (!deletePassword) {
      return toast.error(
        "Enter your current Super Admin password to remove this Hospital Admin",
      );
    }
    setBusy(true);
    try {
      await API.delete(`/user/admin/admins/${deleteTarget._id}`, {
        data: { currentPassword: deletePassword },
      });
      toast.success("Hospital Admin removed");
      setDeleteTarget(null);
      setDeletePassword("");
      await load();
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Unable to remove Hospital Admin",
      );
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (value, label) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied to clipboard`);
    } catch {
      toast.error("Unable to copy automatically");
    }
  };

  return (
    <Layout>
      <section className="page-intro">
        <div>
          <span className="eyebrow">Platform access control</span>
          <h2>Hospital Admins</h2>
          <p>
            Each Hospital Admin is permanently assigned to one hospital (3 admins per hospital).
          </p>
        </div>
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-light"
            onClick={() => load({ isManualRefresh: true })}
            disabled={loading || refreshing}
          >
            <FaSyncAlt className={refreshing ? "sa-spin" : ""} />{" "}
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
          <button type="button" className="btn btn-primary" onClick={startCreate}>
            <FaPlus /> New Hospital Admin
          </button>
        </div>
      </section>

      {/* Summary KPIs */}
      <section
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
          gap: "14px",
          marginBottom: "20px",
        }}
      >
        <div className="panel-card" style={{ padding: "16px 20px" }}>
          <small style={{ color: "#64748b", fontWeight: 700, textTransform: "uppercase", fontSize: "0.72rem" }}>
            Total Hospital Admins
          </small>
          <div style={{ fontSize: "1.65rem", fontWeight: 800, color: "#2563eb", marginTop: "4px" }}>
            {admins.length}
          </div>
          <small style={{ color: "#64748b" }}>
            Across {hospitals.length} existing hospitals
          </small>
        </div>
        <div className="panel-card" style={{ padding: "16px 20px" }}>
          <small style={{ color: "#64748b", fontWeight: 700, textTransform: "uppercase", fontSize: "0.72rem" }}>
            Active Administrators
          </small>
          <div style={{ fontSize: "1.65rem", fontWeight: 800, color: "#16a34a", marginTop: "4px" }}>
            {activeCount}
          </div>
          <small style={{ color: "#64748b" }}>Authorized for portal login</small>
        </div>
        <div className="panel-card" style={{ padding: "16px 20px" }}>
          <small style={{ color: "#64748b", fontWeight: 700, textTransform: "uppercase", fontSize: "0.72rem" }}>
            Suspended Accounts
          </small>
          <div style={{ fontSize: "1.65rem", fontWeight: 800, color: suspendedCount > 0 ? "#dc2626" : "#475569", marginTop: "4px" }}>
            {suspendedCount}
          </div>
          <small style={{ color: "#64748b" }}>Blocked from portal access</small>
        </div>
        <div className="panel-card" style={{ padding: "16px 20px" }}>
          <small style={{ color: "#64748b", fontWeight: 700, textTransform: "uppercase", fontSize: "0.72rem" }}>
            Hospital Coverage
          </small>
          <div style={{ fontSize: "1.65rem", fontWeight: 800, color: "#0284c7", marginTop: "4px" }}>
            {hospitals.filter(
              (h) => admins.filter((a) => String(hospitalIdOf(a.hospitalId)) === String(h._id)).length === 3,
            ).length}
            /{hospitals.length}
          </div>
          <small style={{ color: "#64748b" }}>Hospitals with 3 admins</small>
        </div>
      </section>

      <section className="admin-grid-two">
        <form className="panel-card" onSubmit={submit}>
          <h3>
            <FaUserCog />{" "}
            {editing ? "Edit Hospital Admin" : "Create Hospital Admin"}
          </h3>
          <label className="form-label">
            Admin Name
            <input
              required
              placeholder="e.g. Rohan Deshmukh"
              value={form.name}
              onChange={(event) =>
                setForm({ ...form, name: event.target.value })
              }
            />
          </label>
          <label className="form-label">
            Admin Email
            <input
              required
              type="email"
              placeholder="name@hospital.healpoint.demo"
              value={form.email}
              onChange={(event) =>
                setForm({ ...form, email: event.target.value })
              }
            />
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <label className="form-label">
              Phone Number
              <input
                placeholder="+91 98201 10101"
                value={form.phone}
                onChange={(event) =>
                  setForm({ ...form, phone: event.target.value })
                }
              />
            </label>
            <label className="form-label">
              Designation
              <input
                placeholder="Operations Administrator"
                value={form.designation}
                onChange={(event) =>
                  setForm({ ...form, designation: event.target.value })
                }
              />
            </label>
          </div>
          {!editing && (
            <>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  fontSize: "0.85rem",
                  fontWeight: 600,
                  color: "#1e293b",
                  marginBottom: "10px",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={form.generateTemporary}
                  onChange={(e) =>
                    setForm({ ...form, generateTemporary: e.target.checked, password: "" })
                  }
                />
                Auto-generate unique temporary password (shown once; first-login change required)
              </label>
              {!form.generateTemporary && (
                <label className="form-label">
                  Initial Password
                  <input
                    required
                    type="password"
                    minLength={8}
                    placeholder="Minimum 8 characters"
                    value={form.password}
                    onChange={(event) =>
                      setForm({ ...form, password: event.target.value })
                    }
                  />
                </label>
              )}
            </>
          )}
          <label className="form-label">
            Assign to Hospital
            <select
              required
              value={form.hospitalId}
              onChange={(event) =>
                setForm({ ...form, hospitalId: event.target.value })
              }
            >
              <option value="">Select an existing hospital</option>
              {hospitals.map((hospital) => {
                const count = admins.filter(
                  (admin) => String(hospitalIdOf(admin.hospitalId)) === String(hospital._id),
                ).length;
                return (
                  <option
                    value={hospital._id}
                    key={hospital._id}
                    disabled={!editing && count >= 3}
                  >
                    {hospital.name} ({count}/3 admins)
                  </option>
                );
              })}
            </select>
          </label>
          <label className="form-label">
            Current Super Admin Password
            <input
              required
              type="password"
              value={form.currentPassword}
              onChange={(event) =>
                setForm({ ...form, currentPassword: event.target.value })
              }
            />
          </label>
          <div className="button-row">
            <button className="btn btn-primary" disabled={busy}>
              {busy ? "Saving..." : editing ? "Save Admin" : "Create Admin"}
            </button>
            {editing && (
              <button
                type="button"
                className="btn btn-light"
                onClick={startCreate}
              >
                Cancel
              </button>
            )}
          </div>
        </form>

        <section className="panel-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
            <h3 style={{ margin: 0 }}>Search and Filter</h3>
            {hasActiveFilters && (
              <button
                type="button"
                className="btn btn-light btn-sm"
                onClick={clearFilters}
              >
                Clear Filters
              </button>
            )}
          </div>
          <label className="form-label">
            Search
            <div style={{ position: "relative" }}>
              <input
                placeholder="Name, email, phone, designation or hospital"
                value={filters.search}
                onChange={(event) => {
                  setFilters({ ...filters, search: event.target.value });
                  setPage(1);
                }}
              />
            </div>
          </label>
          <label className="form-label">
            Hospital
            <select
              value={filters.hospitalId}
              onChange={(event) => {
                setFilters({ ...filters, hospitalId: event.target.value });
                setPage(1);
              }}
            >
              <option value="">All hospitals ({hospitals.length})</option>
              {hospitals.map((hospital) => (
                <option key={hospital._id} value={hospital._id}>
                  {hospital.name}
                </option>
              ))}
            </select>
          </label>
          <label className="form-label">
            Status
            <select
              value={filters.status}
              onChange={(event) => {
                setFilters({ ...filters, status: event.target.value });
                setPage(1);
              }}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="pending">Pending 1st Login Reset</option>
              <option value="suspended">Suspended</option>
            </select>
          </label>
          <p className="admin-help-text">
            Showing {visibleAdmins.length} of {admins.length} Hospital Admins.
          </p>
        </section>
      </section>

      <section className="panel-card">
        <div className="section-heading">
          <div>
            <h3>Hospital Admin Directory ({visibleAdmins.length})</h3>
            <small style={{ color: "#64748b" }}>
              Displaying page {safePage} of {totalPages}
            </small>
          </div>
          <button
            type="button"
            className="btn btn-light"
            onClick={() => load({ isManualRefresh: true })}
            disabled={loading || refreshing}
          >
            <FaSyncAlt className={refreshing ? "sa-spin" : ""} />{" "}
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {loading ? (
          <div style={{ padding: "36px", textAlign: "center", color: "#64748b" }}>
            <FaSyncAlt className="sa-spin" style={{ fontSize: "1.4rem", color: "#2563eb", marginBottom: "8px" }} />
            <p style={{ margin: 0, fontWeight: 600 }}>Loading Hospital Admin Directory...</p>
          </div>
        ) : loadError ? (
          <div className="empty-state" style={{ padding: "32px" }}>
            <FaExclamationTriangle style={{ color: "#dc2626", fontSize: "1.5rem" }} />
            <strong>Unable to load Hospital Admins</strong>
            <p>{loadError}</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => load({ isManualRefresh: true })}
            >
              <FaSyncAlt /> Retry
            </button>
          </div>
        ) : (
          <>
            <div className="sa-admin-table-wrap">
              <table className="table sa-table sa-admin-table">
                <thead>
                  <tr>
                    <th>Admin Name &amp; Designation</th>
                    <th>Email</th>
                    <th>Phone</th>
                    <th>Hospital Name</th>
                    <th>Hospital ID</th>
                    <th>Role / Permissions</th>
                    <th>Account Status</th>
                    <th>Created Date</th>
                    <th>Last Login</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedAdmins.map((admin) => {
                    const lastLogin =
                      admin.lastLoginAt || admin.loginHistory?.[0]?.loggedInAt;
                    const hospIdStr = String(hospitalIdOf(admin.hospitalId) || "—");
                    const hospName =
                      admin.hospitalId?.name || admin.hospitalName || "Unassigned";
                    const permCount = Array.isArray(admin.permissions)
                      ? admin.permissions.length
                      : DEFAULT_HOSPITAL_ADMIN_PERMISSIONS.length;
                    const statusMeta = resolveAdminStatus(admin);
                    return (
                      <tr key={admin._id}>
                        <td>
                          <strong style={{ display: "block", color: "#0f172a" }}>
                            {admin.name}
                          </strong>
                          <small style={{ color: "#64748b", display: "block", marginTop: "2px" }}>
                            {admin.designation || "Hospital Administrator"}
                          </small>
                        </td>
                        <td className="sa-cell-nowrap">
                          <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                            <span style={{ fontSize: "0.84rem", fontWeight: 500 }} title={admin.email}>
                              {admin.email}
                            </span>
                            <button
                              type="button"
                              className="sa-copy-mini-btn"
                              title="Copy email address"
                              onClick={() => copyText(admin.email, "Admin Email")}
                            >
                              <FaCopy />
                            </button>
                          </div>
                        </td>
                        <td className="sa-cell-nowrap">
                          <span style={{ fontSize: "0.84rem" }}>
                            {admin.phone || "—"}
                          </span>
                        </td>
                        <td>
                          <span className="sa-hosp-name-cell" title={hospName}>
                            {hospName}
                          </span>
                        </td>
                        <td className="sa-cell-nowrap">
                          <span className="sa-hosp-id-pill" title={hospIdStr}>
                            <span>{hospIdStr}</span>
                            {hospIdStr !== "—" && (
                              <button
                                type="button"
                                className="sa-copy-mini-btn"
                                title="Copy Hospital ID"
                                onClick={() => copyText(hospIdStr, "Hospital ID")}
                              >
                                <FaCopy />
                              </button>
                            )}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: "flex", flexDirection: "column", gap: "5px", alignItems: "flex-start" }}>
                            <span
                              style={{
                                fontSize: "0.72rem",
                                fontWeight: 700,
                                color: "#1d4ed8",
                                background: "#eff6ff",
                                border: "1px solid #bfdbfe",
                                padding: "2px 8px",
                                borderRadius: "999px",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {formatRoleLabel(admin.role)}
                            </span>
                            <button
                              type="button"
                              className="badge"
                              style={{
                                background: "#e0e7ff",
                                color: "#4338ca",
                                border: "1px solid #c7d2fe",
                                cursor: "pointer",
                                padding: "3px 8px",
                                borderRadius: "6px",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                fontWeight: 600,
                                fontSize: "0.74rem",
                                whiteSpace: "nowrap",
                              }}
                              onClick={() => openPermissionsModal(admin)}
                              title="Click to configure module permissions"
                            >
                              <FaShieldAlt /> {permCount}/{ALL_PERMISSION_IDS.length} Modules
                            </button>
                          </div>
                        </td>
                        <td className="sa-cell-nowrap">
                          <div style={{ display: "flex", flexDirection: "column", gap: "4px", alignItems: "flex-start" }}>
                            <span
                              className={statusMeta.badgeClass}
                              style={{
                                padding: "2px 9px",
                                borderRadius: "999px",
                                fontWeight: 700,
                                fontSize: "0.75rem",
                              }}
                            >
                              {statusMeta.label}
                            </span>
                            {admin.isActive !== false && admin.mustChangePassword && (
                              <small style={{ color: "#b45309", fontSize: "0.7rem", fontWeight: 600 }}>
                                Password reset pending
                              </small>
                            )}
                          </div>
                        </td>
                        <td className="sa-cell-nowrap">
                          <span style={{ fontSize: "0.82rem", color: "#334155" }}>
                            {formatConsistentDate(admin.createdAt)}
                          </span>
                        </td>
                        <td className="sa-cell-nowrap">
                          <small style={{ color: lastLogin ? "#0f172a" : "#64748b", fontSize: "0.81rem" }}>
                            {formatConsistentDateTime(lastLogin)}
                          </small>
                        </td>
                        <td className="sa-cell-nowrap">
                          <div className="button-row" style={{ flexWrap: "nowrap" }}>
                            <button
                              type="button"
                              className="btn btn-light"
                              title="View Admin Details"
                              onClick={() => setViewingTarget(admin)}
                            >
                              <FaEye />
                            </button>
                            <button
                              type="button"
                              className="btn btn-light"
                              title="Manage Permissions"
                              onClick={() => openPermissionsModal(admin)}
                            >
                              <FaShieldAlt />
                            </button>
                            <button
                              type="button"
                              className="btn btn-light"
                              title="Edit"
                              onClick={() => startEdit(admin)}
                            >
                              <FaEdit />
                            </button>
                            <button
                              type="button"
                              className="btn btn-light"
                              title="Reset or Generate Temporary Password"
                              onClick={() => {
                                setResetTarget(admin);
                                setResetMode("auto");
                                setResetPassword("");
                                setResetSuperPwd("");
                              }}
                            >
                              <FaKey />
                            </button>
                            <button
                              type="button"
                              className="btn btn-light"
                              title={admin.isActive === false ? "Activate" : "Suspend"}
                              onClick={() => setStatusConfirmTarget(admin)}
                            >
                              {admin.isActive === false ? <FaPlay /> : <FaPause />}
                            </button>
                            <button
                              type="button"
                              className="btn btn-light"
                              title="Remove"
                              onClick={() => {
                                setDeleteTarget(admin);
                                setDeletePassword("");
                              }}
                            >
                              <FaTrash />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {!visibleAdmins.length && (
              <div className="empty-state">
                No Hospital Admins match the selected filters.
              </div>
            )}

            {visibleAdmins.length > 0 && (
              <div className="sa-pagination">
                <span style={{ fontSize: "0.85rem", color: "#64748b", fontWeight: 600 }}>
                  Showing {(safePage - 1) * PAGE_SIZE + 1}–
                  {Math.min(safePage * PAGE_SIZE, visibleAdmins.length)} of{" "}
                  {visibleAdmins.length} admins
                </span>
                <div className="sa-pagination-controls">
                  <button
                    type="button"
                    className="btn btn-light btn-sm"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <FaChevronLeft /> Prev
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((pNum) => (
                    <button
                      type="button"
                      key={pNum}
                      className={`btn btn-sm ${pNum === safePage ? "btn-primary" : "btn-light"}`}
                      onClick={() => setPage(pNum)}
                    >
                      {pNum}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn-light btn-sm"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next <FaChevronRight />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* View Admin Details Modal */}
      {viewingTarget && (() => {
        const detailHospId = String(hospitalIdOf(viewingTarget.hospitalId) || "—");
        const detailHospName =
          viewingTarget.hospitalId?.name || viewingTarget.hospitalName || "Unassigned";
        const detailStatus = resolveAdminStatus(viewingTarget);
        const detailLastLogin =
          viewingTarget.lastLoginAt || viewingTarget.loginHistory?.[0]?.loggedInAt;
        const assignedPerms = Array.isArray(viewingTarget.permissions)
          ? viewingTarget.permissions
          : [];
        return (
          <div className="modal-backdrop" onClick={() => setViewingTarget(null)}>
            <div className="modal-card sa-modal-card-md" onClick={(e) => e.stopPropagation()}>
              <div className="sa-modal-head">
                <div>
                  <h3>
                    <FaUserCog style={{ color: "#0284c7" }} /> {viewingTarget.name}
                  </h3>
                  <span className="sa-modal-sub">
                    {viewingTarget.designation || "Hospital Administrator"} ·{" "}
                    <span
                      className={detailStatus.badgeClass}
                      style={{
                        padding: "1px 8px",
                        borderRadius: "999px",
                        fontSize: "0.72rem",
                        fontWeight: 700,
                      }}
                    >
                      {detailStatus.label}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-light btn-sm"
                  aria-label="Close admin details"
                  onClick={() => setViewingTarget(null)}
                >
                  <FaTimes />
                </button>
              </div>

              <div className="sa-modal-body">
                <div className="sa-detail-grid">
                  <div className="sa-detail-field">
                    <span className="sa-detail-label">Admin Name</span>
                    <div className="sa-detail-value">{viewingTarget.name}</div>
                  </div>
                  <div className="sa-detail-field">
                    <span className="sa-detail-label">Email</span>
                    <div className="sa-detail-value">
                      <span>{viewingTarget.email}</span>
                      <button
                        type="button"
                        className="sa-copy-mini-btn"
                        title="Copy email"
                        onClick={() => copyText(viewingTarget.email, "Email")}
                      >
                        <FaCopy />
                      </button>
                    </div>
                  </div>
                  <div className="sa-detail-field">
                    <span className="sa-detail-label">Phone</span>
                    <div className="sa-detail-value">{viewingTarget.phone || "—"}</div>
                  </div>
                  <div className="sa-detail-field">
                    <span className="sa-detail-label">Designation</span>
                    <div className="sa-detail-value">
                      {viewingTarget.designation || "Hospital Administrator"}
                    </div>
                  </div>
                  <div className="sa-detail-field">
                    <span className="sa-detail-label">Role</span>
                    <div className="sa-detail-value">{formatRoleLabel(viewingTarget.role)}</div>
                  </div>
                  <div className="sa-detail-field">
                    <span className="sa-detail-label">Assigned Hospital</span>
                    <div className="sa-detail-value">{detailHospName}</div>
                  </div>
                  <div className="sa-detail-field">
                    <span className="sa-detail-label">Hospital ID</span>
                    <div className="sa-detail-value">
                      <code style={{ fontSize: "0.78rem" }}>{detailHospId}</code>
                      {detailHospId !== "—" && (
                        <button
                          type="button"
                          className="sa-copy-mini-btn"
                          title="Copy Hospital ID"
                          onClick={() => copyText(detailHospId, "Hospital ID")}
                        >
                          <FaCopy />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="sa-detail-field">
                    <span className="sa-detail-label">Account Status</span>
                    <div className="sa-detail-value">{detailStatus.label}</div>
                  </div>
                  <div className="sa-detail-field">
                    <span className="sa-detail-label">Created Date</span>
                    <div className="sa-detail-value">
                      {formatConsistentDateTime(viewingTarget.createdAt)}
                    </div>
                  </div>
                  <div className="sa-detail-field">
                    <span className="sa-detail-label">Last Login</span>
                    <div className="sa-detail-value">
                      {formatConsistentDateTime(detailLastLogin)}
                    </div>
                  </div>
                  <div className="sa-detail-field" style={{ gridColumn: "1 / -1" }}>
                    <span className="sa-detail-label">Password Reset Pending</span>
                    <div className="sa-detail-value">
                      {viewingTarget.mustChangePassword
                        ? "Yes — Required upon next sign-in"
                        : "No — Custom password set"}
                    </div>
                  </div>
                </div>

                <div className="sa-perm-tags-box">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <strong style={{ fontSize: "0.86rem", color: "#0f172a" }}>
                      Assigned Permissions ({assignedPerms.length}/{ALL_PERMISSION_IDS.length})
                    </strong>
                    <button
                      type="button"
                      className="btn btn-light btn-sm"
                      onClick={() => {
                        const t = viewingTarget;
                        setViewingTarget(null);
                        openPermissionsModal(t);
                      }}
                    >
                      <FaShieldAlt /> Configure Permissions
                    </button>
                  </div>
                  {assignedPerms.length > 0 ? (
                    <div className="sa-perm-tags-wrap">
                      {assignedPerms.map((perm) => {
                        const mod = MODULE_PERMISSIONS.find((m) => m.id === perm);
                        return (
                          <span key={perm} className="sa-perm-chip" title={mod?.description || perm}>
                            {mod?.name || perm}
                          </span>
                        );
                      })}
                    </div>
                  ) : (
                    <p style={{ margin: "8px 0 0", fontSize: "0.82rem", color: "#64748b" }}>
                      No module permissions currently assigned to this administrator.
                    </p>
                  )}
                </div>
              </div>

              <div className="sa-modal-footer">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const t = viewingTarget;
                    setViewingTarget(null);
                    setResetTarget(t);
                    setResetMode("auto");
                  }}
                >
                  <FaKey /> Issue One-Time Temporary Credential
                </button>
                <button
                  type="button"
                  className="btn btn-light"
                  onClick={() => setViewingTarget(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* One-Time Issued Credential Modal (Never stored or logged) */}
      {issuedCredential && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: "520px" }}>
            <h3 style={{ display: "flex", alignItems: "center", gap: "8px", color: "#1d4ed8" }}>
              <FaCheckCircle style={{ color: "#16a34a" }} /> One-Time Administrator Credential Ready
            </h3>
            <p className="admin-help-text">
              Deliver these credentials securely to <strong>{issuedCredential.name}</strong>. For security, this temporary password is shown only once and is never stored in plaintext or logged. The administrator will be prompted to change it upon first login.
            </p>
            <div className="sa-cred-box">
              <div style={{ marginBottom: "8px", fontSize: "0.85rem" }}>
                <strong>Hospital:</strong> {issuedCredential.hospitalName} (<code>{issuedCredential.hospitalId}</code>)
              </div>
              <div style={{ marginBottom: "8px", fontSize: "0.85rem" }}>
                <strong>Login Email:</strong> {issuedCredential.email}
              </div>
              <div style={{ fontSize: "0.85rem" }}>
                <strong>Temporary Password:</strong>
                <div style={{ display: "flex", gap: "8px", alignItems: "center", marginTop: "6px" }}>
                  <div className="sa-cred-code" style={{ flex: 1 }}>
                    {issuedCredential.temporaryPassword}
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => copyText(issuedCredential.temporaryPassword, "Temporary password")}
                  >
                    <FaCopy /> Copy
                  </button>
                </div>
              </div>
            </div>
            <div className="button-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setIssuedCredential(null)}
              >
                <FaCheck /> Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permissions Management Modal */}
      {permissionsTarget && (
        <div className="modal-backdrop" onClick={() => !permissionsBusy && setPermissionsTarget(null)}>
          <div className="modal-card sa-modal-card-lg" onClick={(e) => e.stopPropagation()}>
            <div className="sa-modal-head">
              <div>
                <h3>
                  <FaShieldAlt style={{ color: "#2563eb" }} /> Permissions — {permissionsTarget.name}
                </h3>
                <span className="sa-modal-sub">
                  {permissionsTarget.email} ·{" "}
                  {permissionsTarget.hospitalId?.name || permissionsTarget.hospitalName || "Unassigned Hospital"}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-light btn-sm"
                aria-label="Close permissions modal"
                onClick={() => setPermissionsTarget(null)}
                disabled={permissionsBusy}
              >
                <FaTimes />
              </button>
            </div>

            <div className="sa-modal-toolbar">
              <span style={{ fontSize: "0.82rem", fontWeight: 600, color: "#475569" }}>
                Selected modules:{" "}
                <strong style={{ color: "#1d4ed8" }}>
                  {permissionsSelection.length} / {ALL_PERMISSION_IDS.length}
                </strong>
              </span>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-light btn-sm"
                  onClick={() => setPermissionsSelection(ALL_PERMISSION_IDS)}
                >
                  Select All
                </button>
                <button
                  type="button"
                  className="btn btn-light btn-sm"
                  onClick={() => setPermissionsSelection(DEFAULT_HOSPITAL_ADMIN_PERMISSIONS)}
                >
                  Default Permissions
                </button>
                <button
                  type="button"
                  className="btn btn-light btn-sm"
                  onClick={() => setPermissionsSelection([])}
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="sa-modal-body">
              <div className="sa-perm-grid">
                {MODULE_PERMISSIONS.map((mod) => {
                  const isChecked = permissionsSelection.includes(mod.id);
                  return (
                    <label
                      key={mod.id}
                      className={`sa-perm-card ${isChecked ? "is-selected" : ""}`}
                    >
                      <input
                        type="checkbox"
                        className="sa-perm-checkbox"
                        checked={isChecked}
                        onChange={() => togglePermissionSelection(mod.id)}
                      />
                      <div className="sa-perm-card-content">
                        <div className="sa-perm-card-head">
                          <span className="sa-perm-card-title">{mod.name}</span>
                          <span className="sa-perm-cat">{mod.category}</span>
                        </div>
                        <span className="sa-perm-desc">{mod.description}</span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="sa-modal-footer">
              <button
                type="button"
                className="btn btn-primary"
                disabled={permissionsBusy}
                onClick={saveAdminPermissions}
              >
                <FaSave />{" "}
                {permissionsBusy
                  ? "Saving..."
                  : `Save Permissions (${permissionsSelection.length}/${ALL_PERMISSION_IDS.length})`}
              </button>
              <button
                type="button"
                className="btn btn-light"
                onClick={() => setPermissionsTarget(null)}
                disabled={permissionsBusy}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Status Confirmation Modal */}
      {statusConfirmTarget && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3 style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <FaExclamationTriangle
                style={{
                  color: statusConfirmTarget.isActive === false ? "#16a34a" : "#f59e0b",
                }}
              />
              {statusConfirmTarget.isActive === false ? "Activate" : "Suspend"}{" "}
              {statusConfirmTarget.name}?
            </h3>
            <p className="admin-help-text">
              {statusConfirmTarget.isActive === false
                ? "This will restore administrative access for this Hospital Admin to their assigned facility."
                : "Suspended Hospital Admins are immediately blocked from logging in and all active sessions are revoked."}
            </p>
            <div className="button-row">
              <button
                className={`btn ${statusConfirmTarget.isActive === false ? "btn-primary" : "btn-danger"}`}
                onClick={confirmToggleStatus}
              >
                {statusConfirmTarget.isActive === false ? "Activate Admin" : "Suspend Admin"}
              </button>
              <button
                type="button"
                className="btn btn-light"
                onClick={() => setStatusConfirmTarget(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset / Generate Temporary Password Modal */}
      {resetTarget && (
        <div className="modal-backdrop">
          <form className="modal-card" onSubmit={resetAdminPassword}>
            <h3>Reset Credentials: {resetTarget.name}</h3>
            <p className="admin-help-text">
              Administrator will be required to set a new password upon next login.
            </p>
            <div style={{ display: "flex", gap: "10px", marginBottom: "12px" }}>
              <button
                type="button"
                className={`btn btn-sm ${resetMode === "auto" ? "btn-primary" : "btn-light"}`}
                onClick={() => setResetMode("auto")}
              >
                Auto-Generate Secure Temp Password
              </button>
              <button
                type="button"
                className={`btn btn-sm ${resetMode === "manual" ? "btn-primary" : "btn-light"}`}
                onClick={() => setResetMode("manual")}
              >
                Enter Custom Password
              </button>
            </div>
            {resetMode === "manual" && (
              <label className="form-label">
                New Password (min 8 characters)
                <input
                  autoFocus
                  required
                  minLength={8}
                  type="password"
                  value={resetPassword}
                  onChange={(event) => setResetPassword(event.target.value)}
                />
              </label>
            )}
            <label className="form-label">
              Current Super Admin Password (recommended)
              <input
                type="password"
                placeholder="Enter your Super Admin password"
                value={resetSuperPwd}
                onChange={(event) => setResetSuperPwd(event.target.value)}
              />
            </label>
            <div className="button-row">
              <button className="btn btn-primary" disabled={busy}>
                {busy ? "Processing..." : resetMode === "auto" ? "Generate Credential" : "Reset Password"}
              </button>
              <button
                type="button"
                className="btn btn-light"
                onClick={() => {
                  setResetTarget(null);
                  setResetPassword("");
                  setResetSuperPwd("");
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="modal-backdrop">
          <form className="modal-card" onSubmit={confirmDeleteAdmin}>
            <h3>Remove {deleteTarget.name}?</h3>
            <p className="admin-help-text">
              This permanently removes the Hospital Admin. Confirm with your
              current Super Admin password.
            </p>
            <label className="form-label">
              Current Super Admin Password
              <input
                autoFocus
                required
                type="password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
              />
            </label>
            <div className="button-row">
              <button className="btn btn-primary" disabled={busy}>
                {busy ? "Removing..." : "Remove Admin"}
              </button>
              <button
                type="button"
                className="btn btn-light"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeletePassword("");
                }}
                disabled={busy}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </Layout>
  );
};

export default HospitalAdminManagement;
