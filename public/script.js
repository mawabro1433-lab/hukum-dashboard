
const API = "/api";

const $ = (id) => document.getElementById(id);

let currentUser = null;
let dashboardData = {};

// API REQUEST
async function api(url, options = {}) {
  const response = await fetch(API + url, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || data.message || "Request failed");
  }

  return data;
}

function showMessage(element, message, success = false) {
  if (!element) return;
  element.textContent = message;
  element.style.color = success ? "#55e69b" : "#ff7777";
}

function getRole() {
  return String(currentUser?.role || "user").toLowerCase();
}

function isAdmin() {
  return getRole() === "admin";
}

function isReseller() {
  return getRole() === "reseller";
}

// LOGIN
async function login(username, password) {
  const button = $("loginBtn");
  button.disabled = true;
  button.textContent = "PLEASE WAIT...";

  try {
    const result = await api("/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });

    currentUser = result.user || result.account;

    if (!currentUser) {
      throw new Error("Invalid login response");
    }

    await openDashboard();
  } catch (error) {
    showMessage($("loginMessage"), error.message);
  } finally {
    button.disabled = false;
    button.innerHTML = 'SIGN IN <span>→</span>';
  }
}

// LOGOUT
async function logout() {
  try {
    await api("/logout", { method: "POST" });
  } catch (error) {
    console.error(error);
  }

  currentUser = null;
  dashboardData = {};

  $("dashboardPage").hidden = true;
  $("loginPage").hidden = false;
  $("password").value = "";
}

// OPEN DASHBOARD
async function openDashboard() {
  $("loginPage").hidden = true;
  $("dashboardPage").hidden = false;

  const username = currentUser.username || "Account";
  const role = getRole().toUpperCase();

  $("sidebarUsername").textContent = username;
  $("topUsername").textContent = username;
  $("sidebarRole").textContent = role;
  $("accountRole").textContent = role;

  if ($("settingsUsername")) {
    $("settingsUsername").textContent = username;
    $("settingsRole").textContent = role;
  }

  // Role based navigation
  document.querySelectorAll(".admin-menu").forEach(item => {
    item.style.display = isAdmin() ? "" : "none";
  });

  document.querySelectorAll(".nav-btn").forEach(button => {
    const page = button.dataset.page;

    if (["users", "resellers", "settings"].includes(page)) {
      button.style.display = isAdmin() ? "" : "none";
    }
  });

  await loadDashboard();
  showPage("overview");
}

// DASHBOARD DATA
async function loadDashboard() {
  try {
    dashboardData = await api("/dashboard");

    $("totalBots").textContent = dashboardData.totalBots ?? 0;
    $("totalServers").textContent = dashboardData.totalServers ?? 0;
    $("totalUsers").textContent = dashboardData.totalUsers ?? 0;
    $("totalResellers").textContent = dashboardData.totalResellers ?? 0;

    await loadBots();
  } catch (error) {
    console.error("Dashboard:", error);
  }
}

// PAGE NAVIGATION
function showPage(page) {
  const section = $(page);

  if (!section) return;

  document.querySelectorAll(".page-section").forEach(item => {
    item.hidden = true;
  });

  section.hidden = false;

  document.querySelectorAll(".nav-btn").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.page === page
    );
  });

  const titles = {
    overview: "Dashboard",
    bots: "Bot Management",
    tokens: "Bot Tokens",
    servers: "Discord Servers",
    music: "Music Control",
    announcement: "Announcements",
    users: "User Management",
    resellers: "Reseller Management",
    settings: "Settings"
  };

  $("pageTitle").textContent = titles[page] || "Dashboard";

  $("sidebar").classList.remove("open");

  if (page === "servers") loadServers();
  if (page === "tokens") loadTokens();
  if (page === "users" && isAdmin()) loadUsers();
  if (page === "resellers" && isAdmin()) loadResellers();
}

// BOT LIST
async function loadBots() {
  try {
    const result = await api("/bots");
    const bots = result.bots || [];

    $("botList").innerHTML = "";

    if (!bots.length) {
      $("botList").textContent = "No bots added yet.";
      return;
    }

    bots.forEach(bot => {
      const card = document.createElement("div");
      card.className = "info-row";

      const name = document.createElement("strong");
      name.textContent = bot.name || "Discord Bot";

      const status = document.createElement("span");
      status.textContent = bot.status || "Unknown";

      card.append(name, status);
      $("botList").appendChild(card);
    });
  } catch (error) {
    console.error(error);
  }
}

// TOKEN MANAGEMENT
async function loadTokens() {
  try {
    const result = await api("/tokens");
    const tokens = result.tokens || [];

    $("tokenList").innerHTML = "";

    if (!tokens.length) {
      $("tokenList").textContent = "No bot tokens registered.";
      return;
    }

    tokens.forEach(token => {
      const item = document.createElement("div");
      item.className = "info-row";

      const name = document.createElement("strong");
      name.textContent = token.name || "Bot";

      const status = document.createElement("span");
      status.textContent = token.status || "Saved";

      item.append(name, status);
      $("tokenList").appendChild(item);
    });
  } catch (error) {
    console.error(error);
  }
}

$("tokenForm").addEventListener("submit", async event => {
  event.preventDefault();

  const name = $("botName").value.trim();
  const token = $("botToken").value.trim();

  if (!name || !token) return;

  try {
    await api("/tokens", {
      method: "POST",
      body: JSON.stringify({ name, token })
    });

    $("botToken").value = "";
    $("botName").value = "";

    alert("Bot token saved securely.");
    await loadTokens();
    await loadDashboard();
  } catch (error) {
    alert(error.message);
  }
});

// SERVER MANAGEMENT
async function loadServers() {
  try {
    const result = await api("/servers");
    const servers = result.servers || [];

    const select = $("serverSelect");
    select.innerHTML = '<option value="">Select Server</option>';

    servers.forEach(server => {
      const option = document.createElement("option");
      option.value = server.id;
      option.textContent = server.name;
      select.appendChild(option);
    });

  } catch (error) {
    console.error(error);
  }
}

// VOICE CHANNELS
$("serverSelect").addEventListener("change", async event => {
  const serverId = event.target.value;
  const container = $("voiceChannels");

  container.innerHTML = "";

  if (!serverId) return;

  try {
    const result = await api(
      "/servers/" + encodeURIComponent(serverId) + "/channels"
    );

    (result.channels || []).forEach(channel => {
      const item = document.createElement("div");
      item.className = "info-row";

      const name = document.createElement("span");
      name.textContent = channel.name;

      const join = document.createElement("button");
      join.textContent = "JOIN";
      join.onclick = () => voiceAction("join", serverId, channel.id);

      const leave = document.createElement("button");
      leave.textContent = "LEAVE";
      leave.onclick = () => voiceAction("leave", serverId, channel.id);

      item.append(name, join, leave);
      container.appendChild(item);
    });

  } catch (error) {
    alert(error.message);
  }
});

async function voiceAction(action, serverId, channelId) {
  try {
    await api("/voice/" + action, {
      method: "POST",
      body: JSON.stringify({ serverId, channelId })
    });

    alert("Voice action completed.");
  } catch (error) {
    alert(error.message);
  }
}

// MUSIC CONTROLS
async function musicAction(action) {
  const botId = dashboardData.selectedBotId;

  try {
    await api("/music/" + action, {
      method: "POST",
      body: JSON.stringify({
        botId,
        url: $("musicUrl").value.trim(),
        volume: Number($("volume").value)
      })
    });

  } catch (error) {
    alert(error.message);
  }
}

$("playBtn").onclick = () => musicAction("play");
$("pauseBtn").onclick = () => musicAction("pause");
$("resumeBtn").onclick = () => musicAction("resume");
$("stopBtn").onclick = () => musicAction("stop");

$("volume").addEventListener("input", event => {
  $("volumeValue").textContent = event.target.value + "%";
});

// ANNOUNCEMENT
$("announcementForm").addEventListener("submit", async event => {
  event.preventDefault();

  try {
    await api("/announcement", {
      method: "POST",
      body: JSON.stringify({
        serverId: $("announcementServer").value,
        channelId: $("announcementChannel").value,
        message: $("announcementMessage").value.trim()
      })
    });

    alert("Announcement sent.");
    $("announcementMessage").value = "";

  } catch (error) {
    alert(error.message);
  }
});

// USER MANAGEMENT
async function loadUsers() {
  if (!isAdmin()) return;

  try {
    const result = await api("/admin/users");
    const list = $("userList");

    list.innerHTML = "";

    (result.users || []).forEach(user => {
      const item = document.createElement("div");
      item.className = "info-row";

      const name = document.createElement("strong");
      name.textContent = user.username;

      const role = document.createElement("span");
      role.textContent = user.role;

      item.append(name, role);
      list.appendChild(item);
    });
  } catch (error) {
    console.error(error);
  }
}

// RESELLER MANAGEMENT
async function loadResellers() {
  if (!isAdmin()) return;

  try {
    const result = await api("/admin/resellers");
    const list = $("resellerList");

    list.innerHTML = "";

    (result.resellers || []).forEach(reseller => {
      const item = document.createElement("div");
      item.className = "info-row";

      const name = document.createElement("strong");
      name.textContent = reseller.username;

      const limit = document.createElement("span");
      limit.textContent = "Limit: " + (reseller.limit ?? 0);

      item.append(name, limit);
      list.appendChild(item);
    });
  } catch (error) {
    console.error(error);
  }
}

// SIDEBAR BUTTONS
document.querySelectorAll("[data-page]").forEach(button => {
  button.addEventListener("click", () => {
    showPage(button.dataset.page);
  });
});

// MOBILE MENU
$("menuToggle").addEventListener("click", () => {
  $("sidebar").classList.toggle("open");
});

// LOGOUT BUTTON
$("logoutBtn").addEventListener("click", logout);

// LOGIN FORM
$("loginForm").addEventListener("submit", event => {
  event.preventDefault();

  login(
    $("username").value.trim(),
    $("password").value
  );
});

// CHECK EXISTING SESSION
async function checkSession() {
  try {
    const result = await api("/me");
    currentUser = result.user || result.account;

    if (currentUser) {
      await openDashboard();
    }
  } catch (error) {
    $("loginPage").hidden = false;
    $("dashboardPage").hidden = true;
  }
}

checkSession();
