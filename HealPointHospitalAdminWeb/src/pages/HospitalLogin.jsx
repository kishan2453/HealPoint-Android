import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import {
  FaBuilding,
  FaCheck,
  FaChevronDown,
  FaEnvelope,
  FaEye,
  FaEyeSlash,
  FaHeartbeat,
  FaLock,
  FaPhoneAlt,
  FaSyncAlt,
} from "react-icons/fa";
import api from "../services/api";
import "./HospitalLogin.css";
import "../PremiumAuth.css";

export default function HospitalLogin() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ hospital: "", email: "", password: "" });
  const [hospitals, setHospitals] = useState([]);
  const [hospitalsLoading, setHospitalsLoading] = useState(true);
  const [hospitalsError, setHospitalsError] = useState("");
  const [hospitalSearch, setHospitalSearch] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const dropdownRef = useRef(null);

  const loadHospitals = async () => {
    setHospitalsLoading(true);
    setHospitalsError("");
    try {
      const { data } = await api.get("/api/v1/hospital/get-all");
      const list = (data?.hospitals || []).filter((h) => h && h._id && h.name);
      setHospitals(list);
      if (list.length === 0) {
        setHospitalsError("No active hospitals found in the directory.");
      }
    } catch (err) {
      const isUnavailable =
        !err.response ||
        err.response.status >= 502 ||
        /ECONNREFUSED|Network Error|timeout/i.test(String(err.message || ""));
      setHospitalsError(
        isUnavailable
          ? "Backend server unavailable. Ensure HealPoint Backend is running and click Retry."
          : err.response?.data?.message || "Unable to load hospital directory",
      );
    } finally {
      setHospitalsLoading(false);
    }
  };

  useEffect(() => {
    loadHospitals();
  }, []);

  useEffect(() => {
    const handleOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const selectedHospital = useMemo(
    () => hospitals.find((h) => String(h._id) === String(form.hospital)) || null,
    [hospitals, form.hospital],
  );

  const filteredHospitals = useMemo(() => {
    const q = hospitalSearch.trim().toLowerCase();
    if (!q || (selectedHospital && hospitalSearch === selectedHospital.name)) {
      return hospitals;
    }
    return hospitals.filter((h) => {
      const city = h.location?.city || "";
      const addr = h.location?.address || h.address || "";
      const phone =
        h.phone || h.contact?.reception || h.contact?.phone || h.emergencyPhone || "";
      return [h.name, city, addr, phone, h._id, h.slug]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [hospitals, hospitalSearch, selectedHospital]);

  const handleSelectHospital = (hospitalDoc) => {
    setForm((prev) => ({ ...prev, hospital: String(hospitalDoc._id) }));
    setHospitalSearch(hospitalDoc.name);
    setDropdownOpen(false);
  };

  const submit = async (event) => {
    event.preventDefault();
    const trimmedSearch = hospitalSearch.trim().toLowerCase();
    const resolvedHospitalId =
      form.hospital ||
      hospitals.find(
        (h) =>
          String(h.name || "").trim().toLowerCase() === trimmedSearch ||
          String(h._id || "").trim().toLowerCase() === trimmedSearch,
      )?._id ||
      "";
    if (!resolvedHospitalId) {
      setDropdownOpen(true);
      return toast.error("Please select your assigned hospital from the list");
    }
    setLoading(true);
    try {
      const { data } = await api.post("/api/v1/hospital-admin/login", {
        hospital: resolvedHospitalId,
        email: form.email.trim(),
        password: form.password,
      });
      localStorage.setItem("hospitalAdminApp", JSON.stringify(data));
      toast.success("Login successful");
      navigate("/dashboard");
    } catch (error) {
      toast.error(error.response?.data?.message || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="hospital-login-page hp-auth-page hp-auth-page-hospital">
      <div className="hp-auth-visual" aria-hidden="true">
        <div className="hp-auth-visual-mark">
          <FaHeartbeat />
        </div>
        <span>HealPoint care network</span>
        <strong>
          Manage appointments
          <br />
          for your hospital.
        </strong>
        <small>Keep every doctor, patient and booking moving together.</small>
      </div>
      <section className="hospital-login-card hp-auth-card">
        <div className="hospital-login-brand hp-auth-brand">
          <img
            src="/logo.png"
            alt="HealPoint"
            width={44}
            height={44}
            style={{ borderRadius: 12, flexShrink: 0 }}
          />
          <div>
            <h1>HealPoint Hospital Admin</h1>
            <p>Sign in to manage your hospital workspace securely.</p>
          </div>
        </div>
        <form onSubmit={submit}>
          <div className="hp-field-wrap" ref={dropdownRef}>
            <label htmlFor="hospital-search-select">
              Select Hospital
            </label>
            <div className="hospital-input hp-dropdown-trigger-wrap">
              <FaBuilding />
              <input
                id="hospital-search-select"
                type="text"
                role="combobox"
                aria-expanded={dropdownOpen}
                aria-controls="hospital-dropdown-listbox"
                autoComplete="off"
                placeholder={
                  hospitalsLoading
                    ? "Loading hospitals..."
                    : "Search or select your hospital..."
                }
                value={hospitalSearch}
                onFocus={() => setDropdownOpen(true)}
                onChange={(e) => {
                  const val = e.target.value;
                  setHospitalSearch(val);
                  setDropdownOpen(true);
                  if (selectedHospital && val !== selectedHospital.name) {
                    setForm((prev) => ({ ...prev, hospital: "" }));
                  }
                }}
              />
              <button
                type="button"
                aria-label="Toggle hospital list"
                onClick={() => setDropdownOpen((open) => !open)}
              >
                <FaChevronDown
                  style={{
                    transform: dropdownOpen ? "rotate(180deg)" : "rotate(0deg)",
                    transition: "transform 0.16s ease",
                  }}
                />
              </button>
            </div>
            {hospitalsError && (
              <div className="hp-dropdown-error">
                <span>{hospitalsError}</span>
                <button type="button" onClick={loadHospitals}>
                  <FaSyncAlt /> Retry
                </button>
              </div>
            )}
            {selectedHospital && (
              <div className="hp-selected-hospital-meta">
                <span>
                  <FaPhoneAlt />{" "}
                  {selectedHospital.phone ||
                    selectedHospital.contact?.reception ||
                    selectedHospital.contact?.phone ||
                    "Phone not listed"}
                </span>
                {(selectedHospital.location?.city || selectedHospital.address) && (
                  <small>
                    {selectedHospital.location?.city || selectedHospital.address}
                  </small>
                )}
              </div>
            )}
            {dropdownOpen && !hospitalsLoading && (
              <ul
                id="hospital-dropdown-listbox"
                role="listbox"
                className="hp-hospital-dropdown"
              >
                {filteredHospitals.length === 0 ? (
                  <li className="hp-hospital-empty">
                    No hospitals match "{hospitalSearch}"
                  </li>
                ) : (
                  filteredHospitals.map((h) => {
                    const isSelected = String(h._id) === String(form.hospital);
                    const place =
                      h.location?.city || h.location?.address || h.address || "";
                    const phone =
                      h.phone || h.contact?.reception || h.contact?.phone || "";
                    const subtitle = [place, phone].filter(Boolean).join(" • ");
                    return (
                      <li
                        key={h._id}
                        role="option"
                        aria-selected={isSelected}
                        className={`hp-hospital-option${isSelected ? " selected" : ""}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleSelectHospital(h);
                        }}
                      >
                        <div className="hp-hospital-option-text">
                          <strong>{h.name}</strong>
                          {subtitle && <small>{subtitle}</small>}
                        </div>
                        {isSelected && <FaCheck className="hp-hospital-check" />}
                      </li>
                    );
                  })
                )}
              </ul>
            )}
          </div>
          <label>
            Email
            <div className="hospital-input">
              <FaEnvelope />
              <input
                required
                type="email"
                placeholder="e.g. admin@hospital.org"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
          </label>
          <label>
            Password
            <div className="hospital-input">
              <FaLock />
              <input
                required
                type={showPassword ? "text" : "password"}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((value) => !value)}
              >
                {showPassword ? <FaEyeSlash /> : <FaEye />}
              </button>
            </div>
          </label>
          <button className="hospital-login-submit" disabled={loading}>
            {loading ? "Signing in…" : "Login securely"}
          </button>
        </form>
      </section>
    </main>
  );
}
