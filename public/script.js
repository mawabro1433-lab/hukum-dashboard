
"use strict";

/* ==========================================
   HUKUM DASHBOARD
   BIG DADDY SYSTEM
   Frontend Application
========================================== */

const API = "/api";

const state = {
  user: null,
  csrfToken: "",
  bots: [],
  overview: {},
  logs: [],
  currentPage: "overview",
  loading: false
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function showMessage(element, message, type = "success") {
  if (!element) return;

  element.textContent = message;
  element.className = `notice ${type}`;
  element.classList.remove("hidden");
}

function setLoginFeedback(type, message) {
  const feedback = $("#loginFeedback");
  const icon = $("#feedbackIcon");
  const text = $("#feedbackText");

  if (!feedback) return;

  feedback.className = `login-feedback ${type}`;
  feedback.classList.remove("hidden");

  if (icon) {
    icon.textContent = type === "success" ? "✓" : "✕";
    icon.className = "feedback-icon";
  }

  if (text) text.textContent = message;
}

function clearLoginFeedback() {
  const feedback = $("#loginFeedback");
  if (feedback) {
    feedback.className = "login-feedback hidden";
  }
}

async function apiRequest(path, options = {}) {
  const headers = {
    ...(options.headers || {})
  };

  if (options.body && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  if (options.method && !["GET", "HEAD", "OPTIONS"].includes(options.method.toUpperCase())) {
    headers["x-csrf-token"] = state.csrfToken;
  }

  const response = await fetch(`${API}${path}`, {
    ...options,
    headers,
    credentials: "same-origin"
  });

  const contentType = response.headers.get("content-type") || "";
  let data = {};

  if (contentType.includes("application/json")) {
    data = await response.json();
  } else {
    const message = await response.text();
    data = { message };
  }

  if (!response.ok) {
    throw new Error(data.error || data.message || `Request failed (${response.status})`);
  }

  return data;
}

/* ==========================================
   CSRF
========================================== */

async function loadCSRF() {
  const result = await apiRequest("/csrf");
  state.csrfToken = result.csrfToken || result.token || result.csrf || "";
  return state.csrfToken;
}

/* ==========================================
   LOGIN
========================================== */

function showLoginScreen() {
  $("#loginScreen")?.classList.remove("hidden");
  $("#dashboardScreen")?.classList.add("hidden");
}

function showDashboardScreen() {
  $("#loginScreen")?.classList.add("hidden");
  $("#dashboardScreen")?.classList.remove("hidden");
}

async function handleLogin(event) {
  event.preventDefault();

  if (state.loading) return;

  const username = $("#username")?.value.trim();
  const password = $("#password")?.value;

  if (!username || !password) {
    setLoginFeedback("error", "Please enter username and password.");
    return;
  }

  const button = $("#loginButton");
  state.loading = true;
  clearLoginFeedback();

  if (button) {
    button.disabled = true;
    button.textContent = "VERIFYING...";
  }

  try {
    if (!state.csrfToken) {
      await loadCSRF();
    }

    await apiRequest("/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });

    const me = await apiRequest("/me");
    state.user = me.user || me.account || me;

    setLoginFeedback("success", "Correct — Login Successful!");

    if ($("#password")) $("#password").value = "";

    await new Promise(resolve => setTimeout(resolve, 850));

    showDashboardScreen();
    updateUserInformation();
    navigateTo("overview");

    await refreshDashboard();

  } catch (error) {
    setLoginFeedback("error", "Incorrect — " + error.message);

    if ($("#password")) {
      $("#password").value = "";
      $("#password").focus();
    }
  } finally {
    state.loading = false;

    if (button) {
      button.disabled = false;
      button.textContent = "LOGIN TO DASHBOARD";
    }
  }
}

/* ==========================================
   USER INFORMATION
========================================== */

function updateUserInformation() {
  const user = state.user || {};

  const name = user.username || user.name || "Administrator";
  const role = user.role || user.accountType || "Admin";

  const nameElement = $("#sidebarUsername");
  const roleElement = $("#sidebarRole");

  if (nameElement) nameElement.textContent = name;
  if (roleElement) roleElement.textContent = role.toUpperCase();
}

/* ==========================================
   NAVIGATION
========================================== */

function navigateTo(pageName) {
  if (!pageName) return;

  state.currentPage = pageName;

  $$(".page").forEach(page => {
    page.classList.remove("active");
  });

  const target =
    $(`#page-${CSS.escape(pageName)}`) ||
    $(`#${CSS.escape(pageName)}`);

  if (target) target.classList.add("active");

  $$(".nav-link").forEach(link => {
    link.classList.toggle(
      "active",
      link.dataset.page === pageName
    );
  });

  const title = $("#pageTitle");
  if (title) {
    const activeLink = $(`.nav-link[data-page="${CSS.escape(pageName)}"]`);
    title.textContent = activeLink?.textContent.trim() || pageName;
  }

  $("#sidebar")?.classList.remove("open");

  if (pageName === "overview") refreshOverview();
  if (pageName === "bots" || pageName === "bot-manager") refreshBots();
  if (pageName === "logs" || pageName === "activity-logs") refreshLogs();
  if (pageName === "settings") refreshSettings();
}

function initializeNavigation() {
  $$(".nav-link").forEach(link => {
    link.addEventListener("click", () => {
      navigateTo(link.dataset.page);
    });
  });

  $("#menuToggle")?.addEventListener("click", () => {
    $("#sidebar")?.classList.toggle("open");
  });
}

/* ==========================================
   OVERVIEW
========================================== */

function updateStat(id, value) {
  const element = $(`#${id}`);
  if (element) {
    element.textContent = Number(value ?? 0).toLocaleString();
  }
}

async function refreshOverview() {
  try {
    const data = await apiRequest("/overview");
    state.overview = data.stats || data.overview || data;

    const stats = state.overview;

    updateStat("totalAccounts", stats.totalAccounts);
    updateStat("totalAdmins", stats.totalAdmins);
    updateStat("totalResellers", stats.totalResellers);
    updateStat("totalUsers", stats.totalUsers);
    updateStat("totalBots", stats.totalBots ?? stats.totalBotEntries);
    updateStat("onlineBots", stats.onlineBots);
    updateStat("offlineBots", stats.offlineBots);
    updateStat("heldAccounts", stats.heldAccounts);
    updateStat("heldBots", stats.heldBots);
    updateStat("tokenCapacity", stats.tokenCapacity ?? stats.totalTokenCapacity);

  } catch (error) {
    console.error("Overview error:", error);
    showGlobalError(error.message);
  }
}

/* ==========================================
   BOT MANAGER
========================================== */

function getBotContainer() {
  return $("#botList") || $("#botsList") || $("#botTableBody");
}

function renderBots() {
  const container = getBotContainer();
  if (!container) return;

  if (!state.bots.length) {
    container.innerHTML = `
      <div class="empty-state">
        No bot entries found. Add an official Discord bot to begin.
      </div>
    `;
    return;
  }

  const rows = state.bots.map(bot => {
    const online = String(bot.status).toLowerCase() === "online";

    return `
      <tr>
        <td>${escapeHTML(bot.name)}</td>
        <td>
          <span class="status-badge ${online ? "status-online" : "status-offline"}">
            ${online ? "ONLINE" : "OFFLINE"}
          </span>
        </td>
        <td>${escapeHTML(bot.createdAt || "—")}</td>
        <td>
          <div class="action-group">
            <button class="btn btn-success" data-bot-action="start"
              data-bot-id="${escapeHTML(bot.id)}"
              ${online ? "disabled" : ""}>Start</button>
            <button class="btn btn-danger" data-bot-action="stop"
              data-bot-id="${escapeHTML(bot.id)}"
              ${!online ? "disabled" : ""}>Stop</button>
            <button class="btn btn-secondary" data-bot-action="delete"
              data-bot-id="${escapeHTML(bot.id)}">Delete</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  if (container.tagName === "TBODY") {
    container.innerHTML = rows;
  } else {
    container.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Bot Name</th>
              <th>Status</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }
}

async function refreshBots() {
  try {
    const data = await apiRequest("/bots");
    state.bots = Array.isArray(data) ? data : (data.bots || []);
    renderBots();
  } catch (error) {
    console.error("Bot refresh error:", error);
    showGlobalError(error.message);
  }
}

async function addBot(event) {
  event.preventDefault();

  const form = event.currentTarget;
  const name = form.querySelector('[name="botName"]')?.value.trim()
    || $("#botName")?.value.trim();

  const token = form.querySelector('[name="botToken"]')?.value.trim()
    || $("#botToken")?.value.trim();

  if (!name || !token) {
    showGlobalError("Bot name and official bot token are required.");
    return;
  }

  try {
    await apiRequest("/bots", {
      method: "POST",
      body: JSON.stringify({ name, token })
    });

    form.reset();
    showGlobalSuccess("Bot saved securely.");
    await refreshBots();
    await refreshOverview();

  } catch (error) {
    showGlobalError(error.message);
  }
}

async function performBotAction(action, botId) {
  if (!botId) return;

  if (action === "delete" &&
      !window.confirm("Permanently delete this bot and its stored credentials?")) {
    return;
  }

  try {
    if (action === "delete") {
      await apiRequest(`/bots/${encodeURIComponent(botId)}`, {
        method: "DELETE"
      });
    } else {
      await apiRequest(`/bots/${encodeURIComponent(botId)}/${action}`, {
        method: "POST",
        body: JSON.stringify({})
      });
    }

    showGlobalSuccess(`Bot ${action} request completed.`);
    await refreshBots();
    await refreshOverview();

  } catch (error) {
    showGlobalError(error.message);
  }
}

/* ==========================================
   ACTIVITY LOGS
========================================== */

async function refreshLogs() {
  try {
    const data = await apiRequest("/logs");
    state.logs = Array.isArray(data) ? data : (data.logs || []);
    renderLogs();
  } catch (error) {
    console.error("Logs error:", error);
    showGlobalError(error.message);
  }
}

function renderLogs() {
  const container = $("#activityLogList") || $("#logsList") || $("#logsTableBody");
  if (!container) return;

  if (!state.logs.length) {
    container.innerHTML = `<div class="empty-state">No activity logs available.</div>`;
    return;
  }

  const rows = state.logs.map(log => `
    <tr>
      <td>${escapeHTML(log.createdAt || log.timestamp || "—")}</td>
      <td>${escapeHTML(log.action || log.event || "Activity")}</td>
      <td>${escapeHTML(log.username || log.actor || "System")}</td>
      <td>${escapeHTML(log.details || log.message || "—")}</td>
    </tr>
  `).join("");

  if (container.tagName === "TBODY") {
    container.innerHTML = rows;
  } else {
    container.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Action</th>
              <th>Account</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }
}

/* ==========================================
   SETTINGS
========================================== */

async function refreshSettings() {
  try {
    const data = await apiRequest("/settings");
    const settings = data.settings || data;

    const appName = $("#settingAppName");
    const refreshInterval = $("#settingRefreshInterval");

    if (appName && settings.appName) appName.value = settings.appName;
    if (refreshInterval && settings.refreshInterval) {
      refreshInterval.value = settings.refreshInterval;
    }
  } catch (error) {
    console.error("Settings error:", error);
  }
}

async function saveSettings(event) {
  event.preventDefault();

  const form = event.currentTarget;
  const settings = {};

  const appName = $("#settingAppName");
  const refreshInterval = $("#settingRefreshInterval");

  if (appName) settings.appName = appName.value.trim();
  if (refreshInterval) settings.refreshInterval = Number(refreshInterval.value);

  try {
    await apiRequest("/settings", {
      method: "PUT",
      body: JSON.stringify(settings)
    });

    showGlobalSuccess("Settings saved.");
  } catch (error) {
    showGlobalError(error.message);
  }
}

/* ==========================================
   GLOBAL NOTIFICATIONS
========================================== */

function showGlobalError(message) {
  const element = $("#globalMessage");
  if (element) {
    showMessage(element, message, "error");
    return;
  }
  console.error(message);
}

function showGlobalSuccess(message) {
  const element = $("#globalMessage");
  if (element) {
    showMessage(element, message, "success");
    return;
  }
  console.info(message);
}

/* ==========================================
   DASHBOARD REFRESH
========================================== */

async function refreshDashboard() {
  await Promise.allSettled([
    refreshOverview(),
    refreshBots(),
    refreshLogs()
  ]);
}

/* ==========================================
   LOGOUT
========================================== */

async function handleLogout() {
  try {
    await apiRequest("/logout", {
      method: "POST",
      body: JSON.stringify({})
    });
  } catch (error) {
    console.error("Logout error:", error);
  }

  state.user = null;
  state.bots = [];
  state.logs = [];

  showLoginScreen();
  clearLoginFeedback();

  if ($("#loginForm")) $("#loginForm").reset();

  try {
    await loadCSRF();
  } catch (error) {
    console.error("CSRF refresh error:", error);
  }
}

/* ==========================================
   EVENT LISTENERS
========================================== */

function initializeEvents() {
  $("#loginForm")?.addEventListener("submit", handleLogin);

  $("#logoutButton")?.addEventListener("click", handleLogout);

  $("#addBotForm")?.addEventListener("submit", addBot);
  $("#botForm")?.addEventListener("submit", addBot);

  $("#settingsForm")?.addEventListener("submit", saveSettings);

  document.addEventListener("click", event => {
    const actionButton = event.target.closest("[data-bot-action]");

    if (actionButton) {
      performBotAction(
        actionButton.dataset.botAction,
        actionButton.dataset.botId
      );
    }

    const refreshButton = event.target.closest("[data-refresh]");
    if (refreshButton) {
      const type = refreshButton.dataset.refresh;

      if (type === "bots") refreshBots();
      if (type === "overview") refreshOverview();
      if (type === "logs") refreshLogs();
      if (type === "all") refreshDashboard();
    }
  });

  $("#password")?.addEventListener("input", clearLoginFeedback);
  $("#username")?.addEventListener("input", clearLoginFeedback);
}

/* ==========================================
   INITIAL SESSION CHECK
========================================== */

async function initializeApplication() {
  initializeEvents();
  initializeNavigation();

  try {
    await loadCSRF();

    const session = await apiRequest("/me");

    state.user = session.user || session.account || session;

    showDashboardScreen();
    updateUserInformation();
    navigateTo("overview");

    await refreshDashboard();

  } catch (error) {
    showLoginScreen();
  }
}

document.addEventListener("DOMContentLoaded", initializeApplication);
