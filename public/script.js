
const $ = (id) => document.getElementById(id);

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Request failed");
  }

  return data;
}

function showLogin() {
  $("loginPage").hidden = false;
  $("dashboardPage").hidden = true;
}

function showDashboard(user) {
  $("loginPage").hidden = true;
  $("dashboardPage").hidden = false;

  $("displayUsername").textContent = user.username;
  $("displayRole").textContent = user.role.toUpperCase();
  $("accountName").textContent = user.username;
  $("accountRole").textContent = user.role;
  $("roleCard").textContent = user.role.toUpperCase();

  document.querySelectorAll(".admin-only").forEach(el => {
    el.hidden = user.role !== "admin";
  });

  loadDashboard();
}

// LOGIN
$("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  const button = $("loginBtn");
  const error = $("loginError");

  button.disabled = true;
  button.textContent = "PLEASE WAIT...";
  error.textContent = "";

  try {
    const user = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({
        username: $("username").value.trim(),
        password: $("password").value
      })
    });

    showDashboard(user);

  } catch (err) {
    error.textContent = err.message;
  } finally {
    button.disabled = false;
    button.textContent = "LOGIN TO DASHBOARD";
  }
});

// NAVIGATION
document.querySelectorAll(".nav-btn").forEach(button => {
  button.addEventListener("click", () => {
    const section = button.dataset.section;

    document.querySelectorAll(".page-section").forEach(el => {
      el.hidden = true;
    });

    const target = $(section);
    if (target) target.hidden = false;

    document.querySelectorAll(".nav-btn").forEach(el => {
      el.classList.remove("active");
    });

    button.classList.add("active");

    $("pageTitle").textContent =
      button.textContent.trim();
  });
});

// LOGOUT
$("logoutBtn").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST" });
  } catch {}

  location.reload();
});

// DASHBOARD DATA
let bots = [];
let servers = [];

async function loadDashboard() {
  try {
    await refreshServers();
    await loadUsers();
  } catch (err) {
    console.error(err);
  }
}

// BOT AND SERVER DATA
async function refreshServers() {
  try {
    bots = await api("/api/bots");
    servers = [];

    for (const bot of bots) {
      try {
        await api(`/api/bots/${bot.id}/connect`, {
          method: "POST"
        });

        const guilds = await api(
          `/api/bots/${bot.id}/guilds`
        );

        guilds.forEach(guild => {
          servers.push({
            ...guild,
            botId: bot.id
          });
        });
      } catch (err) {
        console.warn("Bot connection failed:", err.message);
      }
    }

    $("botCount").textContent = bots.length;
    $("serverCount").textContent = servers.length;

    renderServers();
    fillGuildSelects();

  } catch (err) {
    console.error(err);
  }
}

function renderServers() {
  const list = $("serverList");
  list.replaceChildren();

  if (!servers.length) {
    list.textContent = "No connected servers found.";
    return;
  }

  servers.forEach(server => {
    const item = document.createElement("div");
    item.className = "server-item";
    item.textContent =
      `${server.name} (${server.memberCount} members)`;

    list.appendChild(item);
  });
}

function fillGuildSelects() {
  [
    "voiceGuild",
    "musicGuild",
    "announceGuild"
  ].forEach(id => {
    const select = $(id);
    const first = select.options[0];

    select.replaceChildren(first);

    servers.forEach(server => {
      const option = document.createElement("option");
      option.value = server.id;
      option.textContent = server.name;
      select.appendChild(option);
    });
  });
}

$("refreshServers").addEventListener(
  "click",
  refreshServers
);

// VOICE CHANNEL LIST
$("voiceGuild").addEventListener("change", async () => {
  const guildId = $("voiceGuild").value;
  const channelSelect = $("voiceChannel");

  channelSelect.replaceChildren(
    new Option("Select Voice Channel", "")
  );

  const server = servers.find(s => s.id === guildId);
  if (!server) return;

  try {
    const channels = await api(
      `/api/bots/${server.botId}/guilds/${guildId}/voice`
    );

    channels.forEach(channel => {
      channelSelect.add(
        new Option(channel.name, channel.id)
      );
    });
  } catch (err) {
    $("voiceStatus").textContent = err.message;
  }
});

// MUSIC AND VOICE STATUS
$("joinVoice").addEventListener("click", () => {
  $("voiceStatus").textContent =
    "Voice join endpoint is not configured in server.js yet.";
});

$("leaveVoice").addEventListener("click", () => {
  $("voiceStatus").textContent =
    "Voice leave endpoint is not configured in server.js yet.";
});

["playMusic", "pauseMusic", "resumeMusic", "stopMusic"]
  .forEach(id => {
    $(id).addEventListener("click", () => {
      $("musicStatus").textContent =
        "Music API is not configured yet.";
    });
  });

$("musicVolume").addEventListener("input", event => {
  $("volumeValue").textContent =
    event.target.value + "%";
});

// CREATE USER
$("createUser").addEventListener("click", async () => {
  const status = $("createUserStatus");

  try {
    await api("/api/users", {
      method: "POST",
      body: JSON.stringify({
        username: $("newUsername").value.trim(),
        password: $("newPassword").value,
        role: $("newRole").value
      })
    });

    status.textContent = "Account created successfully.";

    $("newUsername").value = "";
    $("newPassword").value = "";

    await loadUsers();

  } catch (err) {
    status.textContent = err.message;
  }
});

// USER LIST
async function loadUsers() {
  try {
    const users = await api("/api/users");
    const list = $("userList");

    list.replaceChildren();

    users.forEach(user => {
      const item = document.createElement("div");
      item.className = "user-item";

      const name = document.createElement("strong");
      name.textContent = user.username;

      const role = document.createElement("span");
      role.textContent =
        ` — ${user.role.toUpperCase()} — ${
          user.active ? "ACTIVE" : "DISABLED"
        }`;

      item.append(name, role);
      list.appendChild(item);
    });

  } catch (err) {
    console.error("User list:", err);
  }
}

// SESSION RESTORE
(async function init() {
  try {
    const user = await api("/api/me");
    showDashboard(user);
  } catch {
    showLogin();
  }
})();
