const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, '..', 'HealPointDoctorWeb', 'src', 'pages', 'DoctorPortal.jsx');
let c = fs.readFileSync(filePath, 'utf8');
const isCrlf = c.includes('\r\n');
c = c.replace(/\r\n/g, '\n');

const t1 = `  const selectedAppointmentId =
    params.id || (activeView === "appointments" ? subRouteId : null);`;

const r1 = `  const selectedAppointmentId =
    params.id ||
    (["appointments", "today", "upcoming", "pending", "completed", "cancelled"].includes(activeView)
      ? subRouteId
      : null);`;

const t2 = `        {activeView === "appointments" && selectedAppointmentId && (`;
const r2 = `        {["appointments", "today", "upcoming", "pending", "completed", "cancelled"].includes(activeView) && selectedAppointmentId && (`;

let count = 0;
if (c.includes(t1)) {
  c = c.replace(t1, r1);
  count++;
  console.log('✓ Patched selectedAppointmentId definition');
} else {
  console.log('Target 1 not found');
}

if (c.includes(t2)) {
  c = c.replace(t2, r2);
  count++;
  console.log('✓ Patched AppointmentDetailsView conditional render');
} else {
  console.log('Target 2 not found');
}

if (count > 0) {
  if (isCrlf) c = c.replace(/\n/g, '\r\n');
  fs.writeFileSync(filePath, c, 'utf8');
  console.log('DoctorPortal.jsx successfully updated');
}

