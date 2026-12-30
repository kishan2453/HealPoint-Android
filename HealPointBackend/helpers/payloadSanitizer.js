export const stripOversizedDataUri = (value, maxLength = 24000) => {
  if (!value || typeof value !== "string") return value || "";
  if (value.length > maxLength && !value.startsWith("http://") && !value.startsWith("https://")) {
    return "";
  }
  return value;
};

export const sanitizeDoctorRecord = (doc) => {
  if (!doc || typeof doc !== "object") return doc;
  const plain = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  delete plain.password;
  if (plain.image) plain.image = stripOversizedDataUri(plain.image);
  if (plain.hdProfilePicture) plain.hdProfilePicture = stripOversizedDataUri(plain.hdProfilePicture);
  if (plain.coverBanner) plain.coverBanner = stripOversizedDataUri(plain.coverBanner);
  if (Array.isArray(plain.documents)) {
    plain.documents = plain.documents.map((d) => ({
      ...d,
      url: stripOversizedDataUri(d?.url || ""),
    }));
  }
  return plain;
};

export const sanitizePatientRecord = (user) => {
  if (!user || typeof user !== "object") return user;
  const plain = typeof user.toObject === "function" ? user.toObject() : { ...user };
  delete plain.password;
  delete plain.loginHistory;
  if (plain.image) plain.image = stripOversizedDataUri(plain.image);
  if (plain.hdProfilePicture) plain.hdProfilePicture = stripOversizedDataUri(plain.hdProfilePicture);
  if (Array.isArray(plain.familyMembers)) {
    plain.familyMembers = plain.familyMembers.map((m) => ({
      ...m,
      image: stripOversizedDataUri(m?.image || ""),
    }));
  }
  return plain;
};

export const sanitizeAppointmentRecord = (apt) => {
  if (!apt || typeof apt !== "object") return apt;
  const plain = typeof apt.toObject === "function" ? apt.toObject() : { ...apt };
  if (plain.userId && typeof plain.userId === "object") {
    plain.userId = sanitizePatientRecord(plain.userId);
  }
  if (plain.patient && typeof plain.patient === "object") {
    plain.patient = sanitizePatientRecord(plain.patient);
  }
  if (plain.doctorId && typeof plain.doctorId === "object") {
    plain.doctorId = sanitizeDoctorRecord(plain.doctorId);
  }
  if (plain.hospitalId && typeof plain.hospitalId === "object") {
    plain.hospitalId = {
      ...plain.hospitalId,
      logo: stripOversizedDataUri(plain.hospitalId.logo || ""),
      coverImage: stripOversizedDataUri(plain.hospitalId.coverImage || ""),
    };
  }
  if (Array.isArray(plain.medicalReports)) {
    plain.medicalReports = plain.medicalReports.map((r) => ({
      ...r,
      url: stripOversizedDataUri(r?.url || ""),
      hasAttachment: Boolean(r?.url),
    }));
  }
  return plain;
};

export const sanitizeReviewRecord = (review) => {
  if (!review || typeof review !== "object") return review;
  const plain = typeof review.toObject === "function" ? review.toObject() : { ...review };
  if (plain.avatar) plain.avatar = stripOversizedDataUri(plain.avatar);
  if (plain.userId && typeof plain.userId === "object") {
    plain.userId = sanitizePatientRecord(plain.userId);
  }
  if (plain.patientId && typeof plain.patientId === "object") {
    plain.patientId = sanitizePatientRecord(plain.patientId);
  }
  if (plain.doctorId && typeof plain.doctorId === "object") {
    plain.doctorId = sanitizeDoctorRecord(plain.doctorId);
  }
  return plain;
};
