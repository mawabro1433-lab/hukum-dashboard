
"use strict";

/* =========================================================
   HUKUM DASHBOARD
   BIG DADDY SYSTEM
   Frontend Controller
   ========================================================= */

const API = "/api";

const state = {
    user: null,
    stats: {},
    accounts: [],
    bots: [],
    logs: [],
    servers: [],
    currentSection: "overview",
    socket: null,
    voice: {
        connected: false,
        volume: 50
    },
    music: {
        status: "stopped",
        queue: []
    }
};

const $ = (selector, root = document) =>
    root.querySelector(selector);

const $$ = (selector, root = document) =>
    [...root.querySelectorAll(selector)];

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function notify(message, type = "info") {
    let container = $("#toast-container");

    if (!container) {
        container = document.createElement("div");
        container.id = "toast-container";
        container.className = "toast-container";
        document.body.appendChild(container);
    }

    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;

    container.appendChild(toast);

    setTimeout(() => toast.remove(), 4000);
}

async function api(path, options = {}) {
    const config = {
        method: options.method || "GET",
        credentials: "same-origin",
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {})
        },
        ...options
    };

    if (config.body && typeof config.body !== "string") {
        config.body = JSON.stringify(config.body);
    }

    const response = await fetch(API + path, config);

    let data = {};

    try {
        data = await response.json();
    } catch {
        data = {};
    }

    if (response.status === 401) {
        showLogin();
        throw new Error("Please login again.");
    }

    if (!response.ok) {
        throw new Error(data.error || data.message || "Request failed.");
    }

    return data;
}

async function request(path, method = "GET", body = null) {
    return api(path, {
        method,
        ...(body !== null ? { body } : {})
    });
}

/* =========================================================
   APPLICATION STARTUP
   ========================================================= */

document.addEventListener("DOMContentLoaded", async () => {
    bindNavigation();
    bindGlobalActions();
    bindForms();
    bindVoiceControls();
    bindMusicControls();
    bindFilterControls();

    try {
        await checkSession();
    } catch (error) {
        console.error(error);
        showLogin();
    }
});

async function checkSession() {
    try {
        const result = await request("/auth/me");

        state.user = result.user;

        if (!state.user) {
            showLogin();
            return;
        }

        showDashboard();
    } catch {
        showLogin();
    }
}

function showLogin() {
    const login = $("#login-screen");
    const dashboard = $("#dashboard");

    if (login) login.hidden = false;
    if (dashboard) dashboard.hidden = true;
}

function showDashboard() {
    const login = $("#login-screen");
    const dashboard = $("#dashboard");

    if (login) login.hidden = true;
    if (dashboard) dashboard.hidden = false;

    updateUserInterface();
    navigate("overview");
    connectRealtime();
}

function updateUserInterface() {
    if (!state.user) return;

    const name = state.user.username || "Account";
    const role = state.user.role || "user";

    $$("[data-user-name]").forEach(el => {
        el.textContent = name;
    });

    $$("[data-user-role]").forEach(el => {
        el.textContent = role.toUpperCase();
    });

    const superAdmin = role === "superadmin";

    $$("[data-superadmin-only]").forEach(el => {
        el.hidden = !superAdmin;
    });

    $$("[data-admin-only]").forEach(el => {
        el.hidden = !["superadmin", "admin"].includes(role);
    });
}

/* =========================================================
   LOGIN / LOGOUT
   ========================================================= */

async function login(username, password) {
    try {
        const result = await request("/auth/login", "POST", {
            username,
            password
        });

        state.user = result.user;

        notify("Login successful.", "success");
        showDashboard();

    } catch (error) {
        notify(error.message, "error");
    }
}

async function logout() {
    try {
        await request("/auth/logout", "POST");
    } catch (error) {
        console.error(error);
    }

    state.user = null;

    if (state.socket) {
        state.socket.disconnect();
        state.socket = null;
    }

    showLogin();
    notify("Logged out successfully.");
}

/* =========================================================
   NAVIGATION
   ========================================================= */

function bindNavigation() {
    $$("[data-page]").forEach(button => {
        button.addEventListener("click", () => {
            navigate(button.dataset.page);
        });
    });

    const menu = $("#menu-toggle");

    if (menu) {
        menu.addEventListener("click", () => {
            $("#sidebar")?.classList.toggle("active");
        });
    }
}

async function navigate(section) {
    state.currentSection = section;

    $$(".page-section").forEach(page => {
        page.hidden = page.id !== `${section}-page`;
    });

    $$("[data-page]").forEach(button => {
        button.classList.toggle(
            "active",
            button.dataset.page === section
        );
    });

    const title = $("#page-title");

    if (title) {
        title.textContent = section
            .replace(/-/g, " ")
            .replace(/\b\w/g, c => c.toUpperCase());
    }

    $("#sidebar")?.classList.remove("active");

    await loadSection(section);
}

async function loadSection(section) {
    const loaders = {
        overview: loadOverview,
        "bot-manager": loadBots,
        "token-manager": loadBots,
        "all-accounts": loadAccounts,
        "admin-manager": loadAccounts,
        "reseller-manager": loadAccounts,
        "user-manager": loadAccounts,
        servers: loadServers,
        "voice-control": loadServers,
        "voice-filters": loadFilters,
        "music-player": loadMusic,
        announcements: loadAnnouncements,
        "feature-permissions": loadPermissions,
        "master-control": loadPermissions,
        "activity-logs": loadLogs,
        settings: loadSettings
    };

    const loader = loaders[section];

    if (!loader) return;

    try {
        await loader();
    } catch (error) {
        console.error(error);
        notify(error.message, "error");
    }
}

/* =========================================================
   OVERVIEW
   ========================================================= */

async function loadOverview() {
    const data = await request("/dashboard/stats");

    state.stats = data.stats || data;

    const mapping = {
        totalAccounts: "total-accounts",
        totalAdmins: "total-admins",
        totalResellers: "total-resellers",
        totalUsers: "total-users",
        totalBots: "total-bots",
        onlineBots: "online-bots",
        offlineBots: "offline-bots",
        heldAccounts: "held-accounts",
        heldBots: "held-bots",
        totalTokenCapacity: "total-token-capacity"
    };

    Object.entries(mapping).forEach(([key, id]) => {
        const element = document.getElementById(id);

        if (element) {
            element.textContent = Number(state.stats[key] || 0);
        }
    });
}

/* =========================================================
   BOT MANAGER
   ========================================================= */

async function loadBots() {
    const data = await request("/bots");

    state.bots = data.bots || [];

    renderBots();
}

function renderBots() {
    const container = $("#bots-list");

    if (!container) return;

    if (!state.bots.length) {
        container.innerHTML = "<p>No bot accounts found.</p>";
        return;
    }

    container.innerHTML = state.bots.map(bot => `
        <div class="bot-card" data-bot-id="${escapeHTML(bot.id)}">
            <div class="bot-information">
                <h3>${escapeHTML(bot.name)}</h3>
                <span class="status status-${escapeHTML(bot.status)}">
                    ${escapeHTML(bot.status)}
                </span>
                <p>Owner: ${escapeHTML(bot.ownerUsername || "Assigned account")}</p>
            </div>

            <div class="bot-actions">
                <button data-action="start" data-id="${escapeHTML(bot.id)}">
                    Start
                </button>

                <button data-action="stop" data-id="${escapeHTML(bot.id)}">
                    Stop
                </button>

                <button data-action="hold" data-id="${escapeHTML(bot.id)}">
                    Hold
                </button>

                <button data-action="activate" data-id="${escapeHTML(bot.id)}">
                    Activate
                </button>

                <button data-action="activity" data-id="${escapeHTML(bot.id)}">
                    Activity
                </button>

                <button data-action="delete" data-id="${escapeHTML(bot.id)}">
                    Delete
                </button>
            </div>
        </div>
    `).join("");
}

async function addBot(name, token, accountId) {
    if (!name.trim() || !token.trim()) {
        notify("Enter bot name and official bot token.", "error");
        return;
    }

    try {
        await request("/bots", "POST", {
            name: name.trim(),
            token: token.trim(),
            accountId: accountId || undefined
        });

        notify("Bot saved securely.", "success");

        const tokenInput = $("#bot-token");
        if (tokenInput) tokenInput.value = "";

        await loadBots();

    } catch (error) {
        notify(error.message, "error");
    }
}

async function botAction(id, action, extra = {}) {
    const allowed = [
        "start",
        "stop",
        "hold",
        "activate",
        "delete",
        "activity"
    ];

    if (!allowed.includes(action)) return;

    if (
        action === "delete" &&
        !confirm("Permanently delete this bot and its credentials?")
    ) return;

    try {
        const result = await request(
            `/bots/${encodeURIComponent(id)}/${action}`,
            "POST",
            extra
        );

        notify(result.message || "Bot updated.", "success");

        await loadBots();

    } catch (error) {
        notify(error.message, "error");
    }
}

async function updateBotActivity(id, activity) {
    try {
        await request(`/bots/${encodeURIComponent(id)}/activity`, "PUT", {
            activity
        });

        notify("Bot activity updated.", "success");
        await loadBots();

    } catch (error) {
        notify(error.message, "error");
    }
}

/* =========================================================
   TOKEN MANAGER
   ========================================================= */

async function loadTokenUsage() {
    try {
        const data = await request("/tokens/usage");

        const used = $("#tokens-used");
        const maximum = $("#tokens-limit");

        if (used) used.textContent = data.used ?? 0;
        if (maximum) maximum.textContent = data.maximum ?? 0;

    } catch (error) {
        console.error(error);
    }
}

/* =========================================================
   ACCOUNT MANAGER
   ========================================================= */

async function loadAccounts() {
    const data = await request("/accounts");

    state.accounts = data.accounts || [];

    renderAccounts();
}

function renderAccounts() {
    const container = $("#accounts-list");

    if (!container) return;

    if (!state.accounts.length) {
        container.innerHTML = "<p>No accounts found.</p>";
        return;
    }

    container.innerHTML = state.accounts.map(account => `
        <div class="account-card" data-account-id="${escapeHTML(account.id)}">
            <div>
                <h3>${escapeHTML(account.username)}</h3>
                <p>${escapeHTML(account.role)}</p>
                <p>Status: ${escapeHTML(account.status)}</p>
                <p>Tokens:
                    ${Number(account.usedTokens || 0)}
                    /
                    ${Number(account.tokenLimit || 0)}
                </p>
                <p>Expiry: ${escapeHTML(account.expiryDate || "None")}</p>
            </div>

            <div class="account-actions">
                <button data-account-action="hold" data-id="${escapeHTML(account.id)}">
                    Hold
                </button>

                <button data-account-action="activate" data-id="${escapeHTML(account.id)}">
                    Activate
                </button>

                <button data-account-action="edit" data-id="${escapeHTML(account.id)}">
                    Edit
                </button>

                <button data-account-action="reset-password" data-id="${escapeHTML(account.id)}">
                    Reset Password
                </button>

                <button data-account-action="delete" data-id="${escapeHTML(account.id)}">
                    Delete
                </button>
            </div>
        </div>
    `).join("");
}

async function createAccount(details) {
    try {
        await request("/accounts", "POST", details);

        notify("Account created.", "success");
        await loadAccounts();

    } catch (error) {
        notify(error.message, "error");
    }
}

async function accountAction(id, action, details = {}) {
    const allowed = [
        "hold",
        "activate",
        "edit",
        "reset-password",
        "delete"
    ];

    if (!allowed.includes(action)) return;

    if (
        action === "delete" &&
        !confirm("Permanently delete this account?")
    ) return;

    try {
        const method = action === "edit" ? "PUT" : "POST";

        const result = await request(
            `/accounts/${encodeURIComponent(id)}/${action}`,
            method,
            details
        );

        notify(result.message || "Account updated.", "success");

        await loadAccounts();

    } catch (error) {
        notify(error.message, "error");
    }
}

async function setTokenLimit(accountId, limit) {
    const value = Number(limit);

    if (!Number.isInteger(value) || value < 0 || value > 100) {
        notify("Token limit must be between 0 and 100.", "error");
        return;
    }

    try {
        await request(
            `/accounts/${encodeURIComponent(accountId)}/token-limit`,
            "PUT",
            { limit: value }
        );

        notify("Token limit updated.", "success");
        await loadAccounts();

    } catch (error) {
        notify(error.message, "error");
    }
}

/* =========================================================
   ACCOUNT SEARCH AND FILTERS
   ========================================================= */

function filterAccounts(search = "", filter = "all") {
    const query = search.toLowerCase();

    const filtered = state.accounts.filter(account => {
        const matchesSearch =
            account.username?.toLowerCase().includes(query) ||
            account.id?.toLowerCase().includes(query);

        const matchesFilter =
            filter === "all" ||
            account.role === filter ||
            account.status === filter;

        return matchesSearch && matchesFilter;
    });

    const original = state.accounts;

    state.accounts = filtered;
    renderAccounts();
    state.accounts = original;
}

/* =========================================================
   FEATURE PERMISSIONS
   ========================================================= */

const FEATURES = [
    "botManager",
    "tokenManager",
    "serverManagement",
    "voiceControl",
    "voiceFilters",
    "musicPlayer",
    "audioUpload",
    "announcements",
    "repeatCount",
    "delaySettings"
];

async function loadPermissions() {
    const data = await request("/permissions");

    renderPermissions(data.permissions || []);
}

function renderPermissions(permissions) {
    const container = $("#permissions-list");

    if (!container) return;

    if (!permissions.length) {
        container.innerHTML = "<p>No permission records found.</p>";
        return;
    }

    container.innerHTML = permissions.map(item => `
        <div class="permission-card">
            <h3>${escapeHTML(item.username)}</h3>

            ${FEATURES.map(feature => `
                <label class="permission-row">
                    ${escapeHTML(feature)}

                    <input
                        type="checkbox"
                        data-permission-user="${escapeHTML(item.userId)}"
                        data-feature="${escapeHTML(feature)}"
                        ${item.features?.[feature] ? "checked" : ""}
                    >
                </label>
            `).join("")}
        </div>
    `).join("");
}

async function updatePermission(userId, feature, enabled) {
    try {
        await request("/permissions", "PUT", {
            userId,
            feature,
            enabled
        });

        notify("Permission updated.", "success");

    } catch (error) {
        notify(error.message, "error");
        await loadPermissions();
    }
}

async function masterControl(enabled) {
    if (!confirm(
        `${enabled ? "Enable" : "Disable"} all managed features?`
    )) return;

    try {
        await request("/permissions/master", "POST", {
            enabled
        });

        notify("Master permissions updated.", "success");
        await loadPermissions();

    } catch (error) {
        notify(error.message, "error");
    }
}

/* =========================================================
   DISCORD SERVERS
   ========================================================= */

async function loadServers() {
    const data = await request("/discord/servers");

    state.servers = data.servers || [];

    renderServers();
}

function renderServers() {
    const serverSelect = $("#server-select");

    if (!serverSelect) return;

    serverSelect.innerHTML = `
        <option value="">Select Server</option>
        ${state.servers.map(server => `
            <option value="${escapeHTML(server.id)}">
                ${escapeHTML(server.name)}
            </option>
        `).join("")}
    `;

    const savedServer = serverSelect.value;

    if (savedServer) {
        loadChannels(savedServer);
    }
}

async function loadChannels(serverId) {
    if (!serverId) return;

    try {
        const data = await request(
            `/discord/servers/${encodeURIComponent(serverId)}/channels`
        );

        const select = $("#channel-select");

        if (!select) return;

        select.innerHTML = `
            <option value="">Select Voice Channel</option>
            ${(data.channels || []).map(channel => `
                <option value="${escapeHTML(channel.id)}">
                    ${escapeHTML(channel.name)}
                </option>
            `).join("")}
        `;

    } catch (error) {
        notify(error.message, "error");
    }
}

/* =========================================================
   VOICE CONTROL
   ========================================================= */

function bindVoiceControls() {
    $("#server-select")?.addEventListener("change", event => {
        loadChannels(event.target.value);
    });

    $("#volume-slider")?.addEventListener("input", event => {
        const volume = Number(event.target.value);

        state.voice.volume = Math.max(0, Math.min(100, volume));

        const display = $("#volume-value");

        if (display) {
            display.textContent = `${state.voice.volume}%`;
        }
    });

    $("#volume-slider")?.addEventListener("change", () => {
        setVolume(state.voice.volume);
    });
}

async function voiceAction(action) {
    const allowed = ["join", "leave", "reconnect", "mute", "unmute"];

    if (!allowed.includes(action)) return;

    const serverId = $("#server-select")?.value;
    const channelId = $("#channel-select")?.value;

    if (["join", "reconnect"].includes(action) && (!serverId || !channelId)) {
        notify("Select a server and voice channel.", "error");
        return;
    }

    try {
        const result = await request(`/voice/${action}`, "POST", {
            serverId,
            channelId
        });

        if (action === "join" || action === "reconnect") {
            state.voice.connected = true;
        }

        if (action === "leave") {
            state.voice.connected = false;
        }

        updateVoiceStatus(result);
        notify(result.message || "Voice control updated.", "success");

    } catch (error) {
        notify(error.message, "error");
    }
}

async function setVolume(volume) {
    const safeVolume = Math.max(0, Math.min(100, Number(volume)));

    try {
        await request("/voice/volume", "PUT", {
            volume: safeVolume
        });

        state.voice.volume = safeVolume;

    } catch (error) {
        notify(error.message, "error");
    }
}

function updateVoiceStatus(data = {}) {
    const status = $("#voice-status");

    if (!status) return;

    status.textContent =
        data.status ||
        (state.voice.connected ? "Connected" : "Disconnected");

    status.className = state.voice.connected
        ? "status status-online"
        : "status status-offline";
}

/* =========================================================
   VOICE FILTERS
   ========================================================= */

async function loadFilters() {
    const data = await request("/voice/filters");

    renderFilters(data.filters || []);
}

function renderFilters(filters) {
    const container = $("#filters-list");

    if (!container) return;

    container.innerHTML = filters.map(filter => `
        <div class="filter-card">
            <h3>${escapeHTML(filter.name)}</h3>

            <label>
                <input
                    type="checkbox"
                    data-filter="${escapeHTML(filter.id)}"
                    ${filter.enabled ? "checked" : ""}
                >
                Enabled
            </label>

            <input
                type="range"
                min="0"
                max="100"
                value="${Number(filter.intensity || 0)}"
                data-intensity="${escapeHTML(filter.id)}"
            >

            <span>${Number(filter.intensity || 0)}%</span>
        </div>
    `).join("");
}

async function updateFilter(id, enabled, intensity) {
    try {
        await request(`/voice/filters/${encodeURIComponent(id)}`, "PUT", {
            enabled,
            intensity: Math.max(0, Math.min(100, Number(intensity)))
        });

        notify("Voice filter saved.", "success");

    } catch (error) {
        notify(error.message, "error");
    }
}

async function resetFilters() {
    try {
        await request("/voice/filters/reset", "POST");

        await loadFilters();

        notify("Voice filters reset.", "success");

    } catch (error) {
        notify(error.message, "error");
    }
}

/* =========================================================
   MUSIC PLAYER
   ========================================================= */

async function loadMusic() {
    const data = await request("/music");

    state.music = {
        ...state.music,
        ...data
    };

    renderMusic();
}

function renderMusic() {
    const current = $("#current-song");

    if (current) {
        current.textContent = state.music.currentSong || "Nothing playing";
    }

    const status = $("#music-status");

    if (status) {
        status.textContent = state.music.status || "stopped";
    }

    const queue = $("#music-queue");

    if (queue) {
        queue.innerHTML = (state.music.queue || []).map((song, index) => `
            <div class="queue-item">
                ${index + 1}. ${escapeHTML(song.title || song.name)}
            </div>
        `).join("") || "<p>Queue is empty.</p>";
    }
}

async function musicAction(action, details = {}) {
    const allowed = [
        "play",
        "pause",
        "resume",
        "stop",
        "skip",
        "repeat",
        "clear-queue"
    ];

    if (!allowed.includes(action)) return;

    try {
        const result = await request(
            `/music/${action}`,
            "POST",
            details
        );

        notify(result.message || "Music updated.", "success");

        await loadMusic();

    } catch (error) {
        notify(error.message, "error");
    }
}

async function addMusic(source) {
    if (!source.trim()) {
        notify("Enter a song name or supported music URL.", "error");
        return;
    }

    await musicAction("play", { source });
}

/* =========================================================
   AUDIO UPLOAD
   ========================================================= */

async function uploadAudio(file) {
    if (!file) return;

    const maxSize = 10 * 1024 * 1024;

    if (file.size > maxSize) {
        notify("Maximum audio upload size is 10 MB.", "error");
        return;
    }

    const allowedTypes = [
        "audio/mpeg",
        "audio/wav",
        "audio/ogg",
        "audio/mp4"
    ];

    if (!allowedTypes.includes(file.type)) {
        notify("Unsupported audio format.", "error");
        return;
    }

    const formData = new FormData();
    formData.append("audio", file);

    try {
        const response = await fetch(`${API}/music/upload`, {
            method: "POST",
            credentials: "same-origin",
            body: formData
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.error || "Upload failed.");
        }

        notify("Audio uploaded successfully.", "success");

    } catch (error) {
        notify(error.message, "error");
    }
}

/* =========================================================
   ANNOUNCEMENTS
   ========================================================= */

async function loadAnnouncements() {
    const data = await request("/announcements");

    renderAnnouncements(data.announcements || []);
}

function renderAnnouncements(items) {
    const container = $("#announcement-history");

    if (!container) return;

    container.innerHTML = items.map(item => `
        <div class="announcement-item">
            <p>${escapeHTML(item.message)}</p>
            <small>${escapeHTML(item.status)}</small>
        </div>
    `).join("") || "<p>No announcement history.</p>";
}

async function announcementAction(action, details = {}) {
    const allowed = [
        "preview",
        "start",
        "stop",
        "enable",
        "disable"
    ];

    if (!allowed.includes(action)) return;

    try {
        const result = await request(
            `/announcements/${action}`,
            "POST",
            details
        );

        notify(result.message || "Announcement updated.", "success");

        await loadAnnouncements();

    } catch (error) {
        notify(error.message, "error");
    }
}

/* =========================================================
   ACTIVITY LOGS
   ========================================================= */

async function loadLogs() {
    const data = await request("/logs");

    state.logs = data.logs || [];

    renderLogs();
}

function renderLogs() {
    const container = $("#activity-list");

    if (!container) return;

    container.innerHTML = state.logs.map(log => `
        <div class="activity-item">
            <strong>${escapeHTML(log.action)}</strong>
            <p>${escapeHTML(log.description || "")}</p>
            <small>${escapeHTML(log.createdAt || "")}</small>
        </div>
    `).join("") || "<p>No activity recorded.</p>";
}

/* =========================================================
   SETTINGS
   ========================================================= */

async function loadSettings() {
    const data = await request("/settings");

    const container = $("#settings-content");

    if (container && data.settings) {
        const timezone = $("#timezone");

        if (timezone) {
            timezone.value = data.settings.timezone || "UTC";
        }
    }
}

async function saveSettings(settings) {
    try {
        await request("/settings", "PUT", settings);

        notify("Settings saved.", "success");

    } catch (error) {
        notify(error.message, "error");
    }
}

/* =========================================================
   REALTIME SOCKET CONNECTION
   ========================================================= */

function connectRealtime() {
    if (typeof window.io !== "function") return;

    if (state.socket?.connected) return;

    state.socket = window.io({
        transports: ["websocket", "polling"],
        withCredentials: true
    });

    state.socket.on("connect", () => {
        console.log("Dashboard realtime connected.");
    });

    state.socket.on("disconnect", () => {
        console.log("Dashboard realtime disconnected.");
    });

    state.socket.on("bot:update", () => {
        if (["overview", "bot-manager", "token-manager"].includes(
            state.currentSection
        )) {
            loadSection(state.currentSection);
        }
    });

    state.socket.on("stats:update", () => {
        if (state.currentSection === "overview") {
            loadOverview();
        }
    });

    state.socket.on("voice:update", data => {
        updateVoiceStatus(data);
    });

    state.socket.on("announcement:update", () => {
        if (state.currentSection === "announcements") {
            loadAnnouncements();
        }
    });
}

/* =========================================================
   GLOBAL EVENT HANDLERS
   ========================================================= */

function bindGlobalActions() {
    document.addEventListener("click", event => {
        const botButton = event.target.closest("[data-action]");

        if (botButton) {
            const id = botButton.dataset.id;
            const action = botButton.dataset.action;

            if (action === "activity") {
                const activity = prompt("Enter bot activity:");

                if (activity !== null) {
                    updateBotActivity(id, activity);
                }

                return;
            }

            botAction(id, action);
            return;
        }

        const accountButton = event.target.closest("[data-account-action]");

        if (accountButton) {
            accountAction(
                accountButton.dataset.id,
                accountButton.dataset.accountAction
            );

            return;
        }

        const permission = event.target.closest("[data-feature]");

        if (
            permission &&
            permission.type === "checkbox" &&
            permission.dataset.permissionUser
        ) {
            updatePermission(
                permission.dataset.permissionUser,
                permission.dataset.feature,
                permission.checked
            );

            return;
        }

        const filter = event.target.closest("[data-filter]");

        if (filter && filter.type === "checkbox") {
            const id = filter.dataset.filter;
            const intensity = $(`[data-intensity="${CSS.escape(id)}"]`);

            updateFilter(
                id,
                filter.checked,
                intensity?.value || 0
            );
        }
    });

    document.addEventListener("change", event => {
        const intensity = event.target.closest("[data-intensity]");

        if (intensity) {
            const id = intensity.dataset.intensity;
            const enabled = $(`[data-filter="${CSS.escape(id)}"]`)?.checked;

            updateFilter(id, Boolean(enabled), intensity.value);
        }
    });
}

/* =========================================================
   FORM HANDLERS
   ========================================================= */

function bindForms() {
    $("#login-form")?.addEventListener("submit", event => {
        event.preventDefault();

        const username = $("#login-username")?.value || "";
        const password = $("#login-password")?.value || "";

        login(username, password);
    });

    $("#logout-button")?.addEventListener("click", logout);

    $("#add-bot-form")?.addEventListener("submit", event => {
        event.preventDefault();

        addBot(
            $("#bot-name")?.value || "",
            $("#bot-token")?.value || "",
            $("#account-assignment")?.value || ""
        );
    });

    $("#create-account-form")?.addEventListener("submit", event => {
        event.preventDefault();

        createAccount({
            username: $("#new-username")?.value,
            password: $("#new-password")?.value,
            role: $("#new-role")?.value,
            tokenLimit: Number($("#new-token-limit")?.value || 0),
            expiryDate: $("#new-expiry")?.value || null
        });
    });

    $("#account-search")?.addEventListener("input", event => {
        filterAccounts(
            event.target.value,
            $("#account-filter")?.value || "all"
        );
    });

    $("#account-filter")?.addEventListener("change", event => {
        filterAccounts(
            $("#account-search")?.value || "",
            event.target.value
        );
    });

    $("#master-enable")?.addEventListener("click", () => {
        masterControl(true);
    });

    $("#master-disable")?.addEventListener("click", () => {
        masterControl(false);
    });

    $("#audio-upload")?.addEventListener("change", event => {
        uploadAudio(event.target.files?.[0]);
    });

    $("#save-settings")?.addEventListener("click", () => {
        saveSettings({
            timezone: $("#timezone")?.value || "UTC"
        });
    });

    $("#filter-reset")?.addEventListener("click", resetFilters);
}

/* =========================================================
   MUSIC CONTROLS
   ========================================================= */

function bindMusicControls() {
    $("#music-play")?.addEventListener("click", () => {
        addMusic($("#music-source")?.value || "");
    });

    $("#music-pause")?.addEventListener("click", () => {
        musicAction("pause");
    });

    $("#music-resume")?.addEventListener("click", () => {
        musicAction("resume");
    });

    $("#music-stop")?.addEventListener("click", () => {
        musicAction("stop");
    });

    $("#music-skip")?.addEventListener("click", () => {
        musicAction("skip");
    });

    $("#music-repeat")?.addEventListener("click", () => {
        musicAction("repeat");
    });

    $("#music-clear")?.addEventListener("click", () => {
        musicAction("clear-queue");
    });
}

/* =========================================================
   ANNOUNCEMENT CONTROLS
   ========================================================= */

document.addEventListener("click", event => {
    const button = event.target.closest("[data-announcement-action]");

    if (!button) return;

    const action = button.dataset.announcementAction;

    announcementAction(action, {
        message: $("#announcement-message")?.value || "",
        count: Number($("#announcement-count")?.value || 1),
        delay: Number($("#announcement-delay")?.value || 30),
        serverId: $("#server-select")?.value || "",
        channelId: $("#channel-select")?.value || ""
    });
});

/* =========================================================
   VOICE BUTTON CONTROLS
   ========================================================= */

document.addEventListener("click", event => {
    const button = event.target.closest("[data-voice-action]");

    if (!button) return;

    voiceAction(button.dataset.voiceAction);
});

/* =========================================================
   BOT STATUS REFRESH
   ========================================================= */

$("#refresh-bots")?.addEventListener("click", async () => {
    try {
        await loadBots();
        notify("Bot status refreshed.", "success");
    } catch (error) {
        notify(error.message, "error");
    }
});

/* =========================================================
   TOKEN USAGE REFRESH
   ========================================================= */

$("#refresh-token-usage")?.addEventListener("click", loadTokenUsage);

/* =========================================================
   ERROR HANDLING
   ========================================================= */

window.addEventListener("unhandledrejection", event => {
    console.error("Unhandled dashboard error:", event.reason);
});

window.addEventListener("error", event => {
    console.error("Dashboard error:", event.message);
});

console.log("HUKUM DASHBOARD | BIG DADDY SYSTEM loaded.");
