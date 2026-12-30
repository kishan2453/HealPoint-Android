const fs = require("fs");
const path = require("path");

function patch(rel, fn) {
  const full = path.join(__dirname, "..", "HealPointSuperAdminWeb", rel);
  const raw = fs.readFileSync(full, "utf8");
  const isCrlf = raw.includes("\r\n");
  let c = raw.replace(/\r\n/g, "\n");
  c = fn(c);
  if (isCrlf) c = c.replace(/\n/g, "\r\n");
  fs.writeFileSync(full, c, "utf8");
  console.log("✓ Updated", rel);
}

patch("src/App.jsx", (c) => {
  c = c.replace(
    `  const isSuperAdmin =
    Boolean(appData?.token) &&
    Boolean(appData?.user?.isAdmin) &&
    appData.user.role === "Super Admin" &&
    appData.user.isActive !== false;`,
    `  const roleNorm = String(appData?.user?.role || "").trim().toLowerCase().replace(/[\\s-]+/g, "_");
  const isSuperAdmin =
    Boolean(appData?.token) &&
    Boolean(appData?.user?.isAdmin) &&
    roleNorm === "super_admin" &&
    appData.user.isActive !== false;`
  );
  c = c.replace(
    `      const isSuper =
        Boolean(appData?.token) &&
        Boolean(appData?.user?.isAdmin) &&
        appData.user.role === "Super Admin";`,
    `      const roleNorm = String(appData?.user?.role || "").trim().toLowerCase().replace(/[\\s-]+/g, "_");
      const isSuper =
        Boolean(appData?.token) &&
        Boolean(appData?.user?.isAdmin) &&
        roleNorm === "super_admin";`
  );
  return c;
});

patch("src/components/Layout/Menus.jsx", (c) => {
  return c.replace(
    `                    to={item.to}
                    title={collapsed ? item.label : undefined}`,
    `                    to={item.to}
                    onClick={() => {
                      if (onNavigate) onNavigate();
                    }}
                    title={collapsed ? item.label : undefined}`
  );
});
