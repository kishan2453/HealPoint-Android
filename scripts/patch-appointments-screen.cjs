const fs = require('fs');
const path = require('path');

// 1. Patch hooks/use-appointments.ts
const useApptsPath = path.join(__dirname, '..', 'hooks', 'use-appointments.ts');
let useApptsContent = fs.readFileSync(useApptsPath, 'utf8');

const oldClassification = `  const today = appointments
    .filter(
      (appointment) =>
        UPCOMING_STATUSES.includes(appointment.status) &&
        appointment.slotDate === todayKey(),
    )
    .sort((a, b) => (a.slotTime || "").localeCompare(b.slotTime || ""));

  const todayAll = appointments
    .filter((appointment) => appointment.slotDate === todayKey())
    .sort((a, b) => (a.slotTime || "").localeCompare(b.slotTime || ""));

  const todayCancelled = appointments
    .filter(
      (appointment) =>
        (appointment.status === "cancel" || appointment.status === "missed") &&
        appointment.slotDate === todayKey(),
    )
    .sort((a, b) => (a.slotTime || "").localeCompare(b.slotTime || ""));

  const upcoming = appointments
    .filter(
      (appointment) =>
        UPCOMING_STATUSES.includes(appointment.status) &&
        appointment.slotDate !== todayKey(),
    )
    .sort((a, b) => dateValue(a.slotDate) - dateValue(b.slotDate));

  const completed = appointments
    .filter((appointment) => appointment.status === "completed")
    .sort((a, b) => dateValue(b.slotDate) - dateValue(a.slotDate));

  const cancelled = appointments
    .filter(
      (appointment) =>
        appointment.status === "cancel" || appointment.status === "missed",
    )
    .sort((a, b) => dateValue(b.slotDate) - dateValue(a.slotDate));

  const past = appointments
    .filter((appointment) => !UPCOMING_STATUSES.includes(appointment.status))
    .sort((a, b) => dateValue(b.slotDate) - dateValue(a.slotDate));`;

const newClassification = `  // Accurate Asia/Kolkata IST date classification
  const getTodayIST = (): { dateStr: string; timestamp: number } => {
    try {
      const formatter = new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      const parts = formatter.formatToParts(new Date());
      const day = parts.find((p) => p.type === "day")?.value || "01";
      const month = parts.find((p) => p.type === "month")?.value || "01";
      const year = parts.find((p) => p.type === "year")?.value || "2026";
      const dateStr = \`\${day}-\${month}-\${year}\`;
      const timestamp = new Date(Number(year), Number(month) - 1, Number(day)).getTime();
      return { dateStr, timestamp };
    } catch {
      const d = new Date();
      const day = String(d.getDate()).padStart(2, "0");
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const dateStr = \`\${day}-\${month}-\${d.getFullYear()}\`;
      const timestamp = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      return { dateStr, timestamp };
    }
  };

  const { dateStr: todayStr, timestamp: todayStartMs } = getTodayIST();

  const today = appointments
    .filter(
      (appointment) =>
        UPCOMING_STATUSES.includes(appointment.status) &&
        appointment.slotDate === todayStr,
    )
    .sort((a, b) => (a.slotTime || "").localeCompare(b.slotTime || ""));

  const todayAll = appointments
    .filter((appointment) => appointment.slotDate === todayStr)
    .sort((a, b) => (a.slotTime || "").localeCompare(b.slotTime || ""));

  const todayCancelled = appointments
    .filter(
      (appointment) =>
        (appointment.status === "cancel" || appointment.status === "missed") &&
        appointment.slotDate === todayStr,
    )
    .sort((a, b) => (a.slotTime || "").localeCompare(b.slotTime || ""));

  // Strictly FUTURE active appointments (slotDate > today in IST)
  const upcoming = appointments
    .filter((appointment) => {
      if (!UPCOMING_STATUSES.includes(appointment.status)) return false;
      const aptTime = dateValue(appointment.slotDate);
      return aptTime > todayStartMs;
    })
    .sort((a, b) => dateValue(a.slotDate) - dateValue(b.slotDate));

  // Completed or historical concluded visits: explicitly marked completed OR historical date before today
  const completed = appointments
    .filter((appointment) => {
      if (appointment.status === "completed") return true;
      if (appointment.status === "cancel" || appointment.status === "missed") return false;
      const aptTime = dateValue(appointment.slotDate);
      return aptTime > 0 && aptTime < todayStartMs;
    })
    .sort((a, b) => dateValue(b.slotDate) - dateValue(a.slotDate));

  const cancelled = appointments
    .filter(
      (appointment) =>
        appointment.status === "cancel" || appointment.status === "missed",
    )
    .sort((a, b) => dateValue(b.slotDate) - dateValue(a.slotDate));

  const past = appointments
    .filter((appointment) => {
      const aptTime = dateValue(appointment.slotDate);
      return !UPCOMING_STATUSES.includes(appointment.status) || (aptTime > 0 && aptTime < todayStartMs);
    })
    .sort((a, b) => dateValue(b.slotDate) - dateValue(a.slotDate));`;

const normalizedUseAppts = useApptsContent.replace(/\r\n/g, '\n');
const normalizedOldClass = oldClassification.replace(/\r\n/g, '\n');

if (normalizedUseAppts.includes(normalizedOldClass)) {
  const isCrlf = useApptsContent.includes('\r\n');
  const replaced = normalizedUseAppts.replace(normalizedOldClass, newClassification.replace(/\r\n/g, '\n'));
  fs.writeFileSync(useApptsPath, isCrlf ? replaced.replace(/\n/g, '\r\n') : replaced, 'utf8');
  console.log('✓ hooks/use-appointments.ts patched with strict IST past vs upcoming classification');
} else {
  console.error('hooks/use-appointments.ts oldClassification did not match');
}

// 2. Patch components/AppointmentCard.tsx for hospital numberOfLines=2 and flexShrink: 0
const cardPath = path.join(__dirname, '..', 'components', 'AppointmentCard.tsx');
let cardContent = fs.readFileSync(cardPath, 'utf8');

if (cardContent.includes('{hospital ? (\n            <Text style={styles.hospital} numberOfLines={1}>')) {
  cardContent = cardContent.replace(
    '{hospital ? (\n            <Text style={styles.hospital} numberOfLines={1}>',
    '{hospital ? (\n            <Text style={styles.hospital} numberOfLines={2}>'
  );
  console.log('✓ components/AppointmentCard.tsx hospital numberOfLines updated to 2');
} else if (cardContent.includes('{hospital ? (\r\n            <Text style={styles.hospital} numberOfLines={1}>')) {
  cardContent = cardContent.replace(
    '{hospital ? (\r\n            <Text style={styles.hospital} numberOfLines={1}>',
    '{hospital ? (\r\n            <Text style={styles.hospital} numberOfLines={2}>'
  );
  console.log('✓ components/AppointmentCard.tsx hospital numberOfLines updated to 2 (CRLF)');
}

// 3. Patch lib/appointment-intelligence.ts to handle past confirmed appointments
const intelPath = path.join(__dirname, '..', 'lib', 'appointment-intelligence.ts');
let intelContent = fs.readFileSync(intelPath, 'utf8');

const oldConfirmedBlock = `  } else if (isConfirmed) {
    currentStatusKey = "confirmed";
    currentStatusLabel = "Confirmed";
    currentStatusVariant = "success";
    currentStatusDesc = "Doctor confirmed your booking";
  }`;

const newConfirmedBlock = `  } else if (isConfirmed) {
    if (isPast) {
      currentStatusKey = "concluded";
      currentStatusLabel = "Past Visit";
      currentStatusVariant = "neutral";
      currentStatusDesc = "Scheduled consultation time has passed";
    } else {
      currentStatusKey = "confirmed";
      currentStatusLabel = "Confirmed";
      currentStatusVariant = "success";
      currentStatusDesc = "Doctor confirmed your booking";
    }
  }`;

const normalizedIntel = intelContent.replace(/\r\n/g, '\n');
const normalizedOldConf = oldConfirmedBlock.replace(/\r\n/g, '\n');

if (normalizedIntel.includes(normalizedOldConf)) {
  const isCrlf = intelContent.includes('\r\n');
  const replaced = normalizedIntel.replace(normalizedOldConf, newConfirmedBlock.replace(/\r\n/g, '\n'));
  fs.writeFileSync(intelPath, isCrlf ? replaced.replace(/\n/g, '\r\n') : replaced, 'utf8');
  console.log('✓ lib/appointment-intelligence.ts patched with past confirmed appointment status');
} else {
  console.log('lib/appointment-intelligence.ts already patched or pattern differed');
}

// 4. Patch app/(drawer)/appointments.tsx styles to add flexShrink: 0
const apptsScreenPath = path.join(__dirname, '..', 'app', '(drawer)', 'appointments.tsx');
let apptsScreenContent = fs.readFileSync(apptsScreenPath, 'utf8');

if (!apptsScreenContent.includes('flexShrink: 0')) {
  apptsScreenContent = apptsScreenContent.replace(
    'tab: {\n    flexDirection: "row",',
    'tab: {\n    flexShrink: 0,\n    flexDirection: "row",'
  ).replace(
    'tab: {\r\n    flexDirection: "row",',
    'tab: {\r\n    flexShrink: 0,\r\n    flexDirection: "row",'
  ).replace(
    'familyChip: {\n    flexDirection: "row",',
    'familyChip: {\n    flexShrink: 0,\n    flexDirection: "row",'
  ).replace(
    'familyChip: {\r\n    flexDirection: "row",',
    'familyChip: {\r\n    flexShrink: 0,\r\n    flexDirection: "row",'
  );
  fs.writeFileSync(apptsScreenPath, apptsScreenContent, 'utf8');
  console.log('✓ app/(drawer)/appointments.tsx styles updated with flexShrink: 0');
}

fs.writeFileSync(cardPath, cardContent, 'utf8');
console.log('Finished updating mobile appointments files');

