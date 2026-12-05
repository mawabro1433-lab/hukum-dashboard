
"use strict";

const API = "/api";

const loginPage = document.getElementById("loginPage");
const dashboardPage = document.getElementById("dashboardPage");
const loginButton = document.getElementById("discordLogin");
const loginError = document.getElementById("loginError");
const userName = document.getElementById("userName");
const userAvatar = document.getElementById("userAvatar");
const pageTitle = document.getElementById("pageTitle");
const pageContent = document.getElementById("pageContent");
const sidebar = document.getElementById("sidebar");
const menuButton = document.getElementById("menuButton");
const logoutButton = document.getElementById("logoutButton");
const toast = document.getElementById("toast");

let currentUser = null;
let dashboardData = null;
let csrfToken = null;

const pages = {
  overview: "Overview",
  bots: "Bot Manager",
  tokens: "Token Manager",
  accounts: "All Accounts",
  admins: "Admin Manager",
  resellers: "Reseller Manager",
  users: "User Manager",
  servers: "Servers",
  voice: "Voice Control",
  filters: "Voice Filters",
  music: "Music Player",
  announcements: "Announcements",
  permissions: "Feature Permissions",
  logs: "Activity Logs",
  settings: "Settings"
};

async function apiRequest(endpoint, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };

  if (csrfToken && options.method && options.method !== "GET") {
    headers["CSRF-Token"] = csrfToken;
  }

  const response = await fetch(API + endpoint, {
    ...options,
    headers,
    credentials: "same-origin"
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Request failed.");
  }

  return data;
}

async function getCsrfToken() {
  try {
    const data = await fetch("/api/csrf-token", {
      credentials: "same-origin"
    }).then(response => response.json());

    csrfToken = data.csrfToken || null;
  } catch (error) {
    console.error("CSRF token error:", error);
  }
}

function showToast(message) {
  if (!toast) return;

  toast.textContent = message;
  toast.classList.add("show");

  setTimeout(() => {
    toast.classList.remove("show");
  }, 3000);
}

function showLogin(errorMessage = "") {
  loginPage.hidden = false;
  dashboardPage.hidden = true;

  if (errorMessage) {
    loginError.textContent = errorMessage;
    loginError.hidden = false;
  } else {
    loginError.hidden = true;
  }
}

function showDashboard() {
  loginPage.hidden = true;
  dashboardPage.hidden = false;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

/* ------------------------------
   LOGIN
-------------------------------- */

if (loginButton) {
  loginButton.addEventListener("click", () => {
    loginButton.disabled = true;
    loginButton.textContent = "Redirecting to Discord...";
    window.location.href = "/auth/discord";
  });
}

/* ------------------------------
   AUTHENTICATION CHECK
-------------------------------- */

async function checkAuthentication() {
  const params = new URLSearchParams(window.location.search);

  if (params.get("login") === "failed") {
    showLogin("Discord login failed. Please try again.");
    window.history.replaceState({}, document.title, "/");
    return;
  }

  if (params.get("login") === "cancelled") {
    showLogin("Login was cancelled.");
    window.history.replaceState({}, document.title, "/");
    return;
  }

  try {
    const data = await apiRequest("/me");

    if (!data.success || !data.user) {
      showLogin();
      return;
    }

    currentUser = data.user;

    if (userName) {
      userName.textContent =
        currentUser.global_name ||
        currentUser.username ||
        "Discord User";
    }

    if (userAvatar) {
      userAvatar.src = currentUser.avatarUrl ||
        "https://cdn.discordapp.com/embed/avatars/0.png";

      userAvatar.onerror = () => {
        userAvatar.src =
          "https://cdn.discordapp.com/embed/avatars/0.png";
      };
    }

    showDashboard();

    await loadDashboard();

    if (window.location.pathname === "/") {
      window.history.replaceState({}, document.title, "/dashboard");
    }

    const activePage = document.querySelector(".nav-link.active");

    if (activePage) {
      openPage(activePage.dataset.page || "overview");
    } else {
      openPage("overview");
    }

  } catch (error) {
    console.error("Authentication error:", error);
    showLogin();
  }
}

/* ------------------------------
   DASHBOARD DATA
-------------------------------- */

async function loadDashboard() {
  pageContent.innerHTML =
    '<div class="loading-state">Loading dashboard...</div>';

  try {
    dashboardData = await apiRequest("/dashboard");
  } catch (error) {
    pageContent.innerHTML = `
      <div class="content-card">
        <h3>Dashboard connection error</h3>
        <p>${escapeHTML(error.message)}</p>
        <button class="primary-button" id="retryDashboard">
          Retry
        </button>
      </div>
    `;

    document.getElementById("retryDashboard")
      ?.addEventListener("click", loadDashboard);
  }
}

/* ------------------------------
   OVERVIEW PAGE
-------------------------------- */

function renderOverview() {
  const stats = dashboardData?.stats || {};
  const servers = dashboardData?.servers || [];

  const serverHTML = servers.length
    ? servers.map(server => `
      <div class="server-item">
        <img
          src="${escapeHTML(server.icon || "https://cdn.discordapp.com/embed/avatars/0.png")}"
          alt=""
          onerror="this.src='https://cdn.discordapp.com/embed/avatars/0.png'"
        >
        <div>
          <strong>${escapeHTML(server.name)}</strong>
          <small>ID: ${escapeHTML(server.id)}</small>
        </div>
        <span class="badge">${server.owner ? "OWNER" : "MANAGE"}</span>
      </div>
    `).join("")
    : '<div class="empty-state">No manageable servers found.</div>';

  pageContent.innerHTML = `
    <div class="welcome-banner">
      <h1>Welcome to <span>HUKUM</span></h1>
      <p>BIG DADDY SYSTEM · Discord Management Dashboard</p>
    </div>

    <div class="stats-grid">
      <div class="stat-card">
        <small>Discord Servers</small>
        <h2>${Number(stats.servers || 0)}</h2>
      </div>

      <div class="stat-card">
        <small>Manageable Servers</small>
        <h2>${Number(stats.manageableServers || 0)}</h2>
      </div>

      <div class="stat-card">
        <small>Account Status</small>
        <h2 style="font-size:19px;color:#22c55e">Active</h2>
      </div>

      <div class="stat-card">
        <small>System Status</small>
        <h2 style="font-size:19px;color:#22c55e">Online</h2>
      </div>
    </div>

    <div class="content-card">
      <h3>Your Manageable Discord Servers</h3>
      <div class="server-list">${serverHTML}</div>
    </div>
  `;
}

/* ------------------------------
   GENERIC MODULE PAGES
-------------------------------- */

function renderModule(title, description) {
  pageContent.innerHTML = `
    <div class="content-card">
      <h3>${escapeHTML(title)}</h3>
      <p style="color:var(--muted);font-size:13px;line-height:1.8">
        ${escapeHTML(description)}
      </p>
      <div class="empty-state">
        This module is waiting for its backend implementation.
      </div>
    </div>
  `;
}

/* ------------------------------
   SERVERS PAGE
-------------------------------- */

function renderServers() {
  const servers = dashboardData?.servers || [];

  pageContent.innerHTML = `
    <div class="content-card">
      <h3>Discord Server Management</h3>
      <div class="server-list">
        ${
          servers.length
            ? servers.map(server => `
              <div class="server-item">
                <img
                  src="${escapeHTML(server.icon || "https://cdn.discordapp.com/embed/avatars/0.png")}"
                  alt=""
                >
                <div style="flex:1;min-width:0">
                  <strong>${escapeHTML(server.name)}</strong>
                  <small>${escapeHTML(server.id)}</small>
                </div>
                <span class="badge">
                  ${server.owner ? "OWNER" : "MANAGE"}
                </span>
              </div>
            `).join("")
            : '<div class="empty-state">No manageable servers found.</div>'
        }
      </div>
    </div>
  `;
}

/* ------------------------------
   NAVIGATION
-------------------------------- */

function openPage(page) {
  if (!pages[page]) page = "overview";

  pageTitle.textContent = pages[page];

  document.querySelectorAll(".nav-link").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.page === page
    );
  });

  if (page === "overview") {
    renderOverview();
  } else if (page === "servers") {
    renderServers();
  } else {
    const descriptions = {
      bots: "Manage your official Discord bots.",
      tokens: "Manage securely stored bot credentials.",
      accounts: "View registered dashboard accounts.",
      admins: "Manage dashboard administrators.",
      resellers: "Manage reseller accounts and access.",
      users: "Manage dashboard users.",
      voice: "Control supported Discord bot voice sessions.",
      filters: "Configure supported voice effects.",
      music: "Manage supported bot music sessions.",
      announcements: "Create and manage announcements.",
      permissions: "Configure dashboard feature permissions.",
      logs: "Review dashboard activity records.",
      settings: "Configure dashboard preferences."
    };

    renderModule(pages[page], descriptions[page] || "Dashboard module.");
  }

  if (sidebar) sidebar.classList.remove("open");
}

document.querySelectorAll(".nav-link").forEach(button => {
  button.addEventListener("click", () => {
    openPage(button.dataset.page);
  });
});

/* ------------------------------
   MOBILE SIDEBAR
-------------------------------- */

if (menuButton) {
  menuButton.addEventListener("click", () => {
    sidebar.classList.toggle("open");
  });
}

/* ------------------------------
   LOGOUT
-------------------------------- */

if (logoutButton) {
  logoutButton.addEventListener("click", async () => {
    const confirmed = window.confirm(
      "Are you sure you want to logout?"
    );

    if (!confirmed) return;

    try {
      await getCsrfToken();

      await apiRequest("/logout", {
        method: "POST",
        headers: {
          "CSRF-Token": csrfToken || ""
        },
        body: JSON.stringify({})
      });

      currentUser = null;
      dashboardData = null;

      showLogin();
      window.history.replaceState({}, document.title, "/");

      showToast("Logged out successfully.");

    } catch (error) {
      showToast(error.message || "Logout failed.");
    }
  });
}

/* ------------------------------
   START APPLICATION
-------------------------------- */

async function startApplication() {
  showLogin();

  await getCsrfToken();
  await checkAuthentication();
}

startApplication();
