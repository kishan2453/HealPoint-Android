const fs = require("fs");
const path = require("path");

const cssPath = path.join(__dirname, "..", "HealPointSuperAdminWeb", "src", "SuperAdminPro.css");
let raw = fs.readFileSync(cssPath, "utf8");
const isCrlf = raw.includes("\r\n");
let c = raw.replace(/\r\n/g, "\n");

// 1. Fix [data-sa-portal] .admin-shell -> [data-sa-portal].admin-shell everywhere
c = c.replace(/\[data-sa-portal\]\s+\.admin-shell/g, "[data-sa-portal].admin-shell");

// 2. Replace Section 1 Shell rules to enforce fixed sidebar + scrollable main content only
const s1Start = "/* 1. Shell                                                            */";
const s2Start = "/* 2. Sidebar                                                          */";
const i1 = c.indexOf(s1Start);
const i2 = c.indexOf(s2Start);
if (i1 === -1 || i2 === -1) throw new Error("Section 1/2 markers not found in SuperAdminPro.css");

const newShellCss = `/* 1. Shell                                                            */
/* ------------------------------------------------------------------ */
[data-sa-portal].admin-shell {
  display: grid !important;
  grid-template-columns: 260px minmax(0, 1fr) !important;
  height: 100vh !important;
  min-height: 100vh !important;
  max-height: 100vh !important;
  overflow: hidden !important;
  background: var(--sa-bg) !important;
  color: var(--sa-ink) !important;
  transition: grid-template-columns 0.22s cubic-bezier(0.4, 0, 0.2, 1) !important;
}

[data-sa-portal].admin-shell.sa-shell-collapsed {
  grid-template-columns: 76px minmax(0, 1fr) !important;
}

[data-sa-portal] .admin-sidebar {
  position: relative !important;
  top: 0 !important;
  height: 100vh !important;
  max-height: 100vh !important;
  padding: 0 !important;
  background: #ffffff !important;
  border-right: 1px solid var(--sa-border) !important;
  border-left: none !important;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02) !important;
  z-index: 40;
  overflow: hidden !important;
  display: flex !important;
  flex-direction: column !important;
  transition: width 0.22s cubic-bezier(0.4, 0, 0.2, 1), transform 0.24s ease !important;
}

[data-sa-portal] .admin-main {
  min-width: 0;
  height: 100vh !important;
  max-height: 100vh !important;
  overflow-y: auto !important;
  overflow-x: hidden !important;
  background: var(--sa-bg) !important;
  display: flex !important;
  flex-direction: column !important;
}

[data-sa-portal] .admin-topbar {
  position: sticky !important;
  top: 0 !important;
  z-index: 30 !important;
  flex-shrink: 0 !important;
}

[data-sa-portal] .admin-content {
  padding: 24px 28px 42px !important;
  max-width: 1600px;
  margin: 0 auto;
  width: 100%;
  box-sizing: border-box;
  flex: 1 0 auto !important;
}

.sa-mobile-backdrop {
  display: none;
}

/* ------------------------------------------------------------------ */
`;

c = c.slice(0, i1) + newShellCss + c.slice(i2);

// 3. Replace responsive 860px block with proper mobile/tablet collapsible drawer (<= 960px)
const oldMob = `@media (max-width: 860px) {
  [data-sa-portal].admin-shell {
    display: block !important;
  }

  [data-sa-portal] .admin-sidebar {
    position: static !important;
    height: auto !important;
    overflow: visible !important;
  }

  [data-sa-portal] .sa-menu {
    height: auto !important;
  }`;

const newMob = `@media (max-width: 960px) {
  [data-sa-portal].admin-shell,
  [data-sa-portal].admin-shell.sa-shell-collapsed {
    display: flex !important;
    flex-direction: column !important;
    height: 100vh !important;
    max-height: 100vh !important;
    overflow: hidden !important;
  }

  [data-sa-portal] .admin-sidebar {
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    bottom: 0 !important;
    width: 272px !important;
    height: 100vh !important;
    max-height: 100vh !important;
    z-index: 70 !important;
    transform: translateX(-100%) !important;
    box-shadow: 12px 0 36px rgba(15, 23, 42, 0.18) !important;
  }

  [data-sa-portal].admin-shell.sa-mobile-open .admin-sidebar {
    transform: translateX(0) !important;
  }

  [data-sa-portal].admin-shell.sa-mobile-open .sa-mobile-backdrop {
    display: block !important;
    position: fixed !important;
    inset: 0 !important;
    z-index: 60 !important;
    background: rgba(15, 23, 42, 0.45) !important;
    border: 0 !important;
    padding: 0 !important;
    cursor: pointer !important;
  }

  [data-sa-portal] .admin-main {
    width: 100% !important;
    height: 100vh !important;
    overflow-y: auto !important;
  }
}

@media (max-width: 860px) {`;

if (!c.includes(oldMob)) {
  throw new Error("oldMob block not found in SuperAdminPro.css");
}
c = c.replace(oldMob, newMob);

// 4. Append sa-spin & Hospital Admin Directory / Credential Modal helper styles if not present
if (!c.includes(".sa-spin")) {
  c += `
/* Refresh spin animation & Directory Helpers */
@keyframes saSpinAnim {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.sa-spin {
  animation: saSpinAnim 0.85s linear infinite;
}
.sa-cred-box {
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  border-radius: 12px;
  padding: 16px;
  margin: 12px 0;
}
.sa-cred-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 1rem;
  font-weight: 700;
  color: #1e3a8a;
  background: #ffffff;
  border: 1px solid #93c5fd;
  border-radius: 8px;
  padding: 8px 12px;
  letter-spacing: 0.04em;
  word-break: break-all;
}
.sa-pagination {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid #e2e8f0;
}
.sa-pagination-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
`;
}

if (isCrlf) c = c.replace(/\n/g, "\r\n");
fs.writeFileSync(cssPath, c, "utf8");
console.log("✓ SuperAdminPro.css layout, [data-sa-portal].admin-shell, and responsive drawer updated");
