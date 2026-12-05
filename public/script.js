
"use strict";

/* =========================================================
   HUKUM DASHBOARD
   BIG DADDY SYSTEM
   Frontend controller
========================================================= */

const API_BASE = "/api";

let csrfToken = "";
let currentAccount = null;
let currentFeatures = {};
let accountCache = [];
let botCache = [];
let socket = null;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function showToast(message, type = "info") {
    let toast = $("#toastContainer");

    if (!toast) {
        toast = document.createElement("div");
        toast.id = "toastContainer";
        toast.style.cssText = `
            position:fixed;
            right:20px;
            bottom:20px;
            z-index:99999;
            display:flex;
            flex-direction:column;
            gap:10px;
            max-width:calc(100vw - 40px);
        `;
        document.body.appendChild(toast);
    }

    const item = document.createElement("div");
    item.textContent = message;
    item.style.cssText = `
        padding:13px 18px;
        border-radius:12px;
        background:${type === "error" ? "#7f1d1d" : type === "success" ? "#14532d" : "#25203b"};
        color:white;
        border:1px solid rgba(255,255,255,.15);
        box-shadow:0 8px 30px rgba(0,0,0,.3);
        font-size:14px;
        animation:toastIn .25s ease;
    `;

    toast.appendChild(item);
    setTimeout(() => item.remove(), 3500);
}

async function getCsrfToken() {
    try {
        const response = await fetch(`${API_BASE}/csrf`, {
            method: "GET",
            credentials: "same-origin",
            headers: { "Accept": "application/json" }
        });

        const data = await response.json();

        if (data.csrfToken) {
            csrfToken = data.csrfToken;
        }

        return csrfToken;
    } catch (error) {
        console.error("CSRF initialization failed:", error);
        return "";
    }
}

async function api(path, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const headers = {
        "Accept": "application/json",
        ...(options.headers || {})
    };

    if (options.body && typeof options.body !== "string") {
        headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(options.body);
    }

    if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
        if (!csrfToken) await getCsrfToken();

        if (csrfToken) {
            headers["x-csrf-token"] = csrfToken;
        }
    }

    const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        method,
        headers,
        credentials: "same-origin"
    });

    const contentType = response.headers.get("content-type") || "";
    let data = {};

    if (contentType.includes("application/json")) {
        data = await response.json();
    } else {
        const text = await response.text();
        data = { message: text || "Unexpected server response." };
    }

    if (!response.ok) {
        const error = new Error(data.message || data.error || `Request failed (${response.status})`);
        error.status = response.status;
        error.data = data;
        throw error;
    }

    return data;
}

/* =========================================================
   LOGIN ANIMATIONS
========================================================= */

function setLoginFeedback(type, message) {
    const feedback = $("#loginFeedback");
    const icon = $("#feedbackIcon");
    const text = $("#feedbackText");
    const card = $(".login-card");

    if (feedback) {
        feedback.classList.remove("error", "success");
        feedback.classList.add(type);
        feedback.style.display = "flex";
    }

    if (icon) {
        icon.textContent = type === "success" ? "✓" : "!";
    }

    if (text) {
        text.textContent = message;
    }

    if (card && type === "error") {
        card.classList.remove("shake");
        void card.offsetWidth;
        card.classList.add("shake");
    }
}

function clearLoginFeedback() {
    const feedback = $("#loginFeedback");
    const card = $(".login-card");

    if (feedback) {
        feedback.classList.remove("error", "success");
        feedback.style.display = "none";
    }

    if (card) card.classList.remove("shake");
}

function setLoginLoading(loading) {
    const button = $("#loginButton");

    if (!button) return;

    button.disabled = loading;

    if (!button.dataset.originalText) {
        button.dataset.originalText = button.textContent.trim();
    }

    button.textContent = loading
        ? "AUTHENTICATING..."
        : button.dataset.originalText;
}

async function handleLogin(event) {
    event.preventDefault();

    const username = $("#username")?.value.trim();
    const password = $("#password")?.value;

    if (!username || !password) {
        setLoginFeedback("error", "Please enter your username and password.");
        return;
    }

    clearLoginFeedback();
    setLoginLoading(true);

    try {
        const result = await api("/login", {
            method: "POST",
            body: { username, password }
        });

        if (!result.success) {
            setLoginFeedback("error", "INCORRECT — Incorrect username or password.");
            return;
        }

        if (result.csrfToken) {
            csrfToken = result.csrfToken;
        }

        currentAccount = result.account || null;

        setLoginFeedback("success", "LOGIN SUCCESSFUL");

        await sleep(700);

        await loadCurrentAccount();
        showDashboard();
        await loadDashboardData();

        showToast("Welcome to HUKUM DASHBOARD.", "success");

    } catch (error) {
        if (error.status === 401) {
            setLoginFeedback("error", "INCORRECT — Incorrect username or password.");
        } else {
            setLoginFeedback("error", error.message || "Login failed. Please try again.");
        }
    } finally {
        setLoginLoading(false);
    }
}

/* =========================================================
   AUTHENTICATION AND DASHBOARD DISPLAY
========================================================= */

function showDashboard() {
    const login = $("#loginScreen");
    const dashboard = $("#dashboard");

    if (login) login.style.display = "none";
    if (dashboard) dashboard.style.display = "flex";

    updateProfile();
    connectSocket();
    navigateTo("overview");
}

function showLogin() {
    const login = $("#loginScreen");
    const dashboard = $("#dashboard");

    if (login) login.style.display = "";
    if (dashboard) dashboard.style.display = "none";

    const password = $("#password");
    if (password) password.value = "";

    currentAccount = null;
    currentFeatures = {};
}

async function loadCurrentAccount() {
    const result = await api("/me");

    currentAccount = result.account || result.user || result;
    currentFeatures = currentAccount.features || {};

    updateProfile();
    applyPermissions();
}

function updateProfile() {
    if (!currentAccount) return;

    const name =
        currentAccount.username ||
        currentAccount.name ||
        currentAccount.email ||
        "Dashboard User";

    const role = currentAccount.role || "user";

    const nameElements = [
        "#profileName",
        "#userName",
        "#accountName",
        "[data-profile-name]"
    ];

    const roleElements = [
        "#profileRole",
        "#userRole",
        "#accountRole",
        "[data-profile-role]"
    ];

    nameElements.forEach(selector => {
        $$(selector).forEach(element => {
            element.textContent = name;
        });
    });

    roleElements.forEach(selector => {
        $$(selector).forEach(element => {
            element.textContent = role.toUpperCase();
        });
    });
}

function isAdmin() {
    return currentAccount?.role === "admin";
}

function hasFeature(feature) {
    if (isAdmin()) return true;
    return currentFeatures?.[feature] === true;
}

function applyPermissions() {
    const adminOnly = [
        '[data-admin-only]',
        '[data-page="admins"]',
        '[data-page="permissions"]',
        '[data-page="logs"]',
        '[data-page="settings"]',
        '[data-page="master"]'
    ];

    adminOnly.forEach(selector => {
        $$(selector).forEach(element => {
            element.style.display = isAdmin() ? "" : "none";
        });
    });

    const featurePages = {
        "botManager": ["bots"],
        "tokenManager": ["tokens"]
    };

    Object.entries(featurePages).forEach(([feature, pages]) => {
        pages.forEach(page => {
            $$(`[data-page="${page}"]`).forEach(element => {
                element.style.display = hasFeature(feature) ? "" : "none";
            });
        });
    });
}

async function handleLogout() {
    try {
        await api("/logout", { method: "POST" });
    } catch (error) {
        console.warn("Logout request:", error.message);
    }

    if (socket) {
        socket.disconnect();
        socket = null;
    }

    showLogin();
    clearLoginFeedback();
    showToast("Logged out successfully.", "success");
}

/* =========================================================
   NAVIGATION
========================================================= */

function navigateTo(pageName) {
    const pageId = `${pageName}Page`;
    const page = document.getElementById(pageId);

    if (!page) {
        showToast(`Page "${pageName}" was not found.`, "error");
        return;
    }

    if (pageName === "permissions" && !isAdmin()) return;
    if (pageName === "logs" && !isAdmin()) return;
    if (pageName === "settings" && !isAdmin()) return;
    if (pageName === "master" && !isAdmin()) return;
    if (pageName === "admins" && !isAdmin()) return;

    if (pageName === "bots" && !hasFeature("botManager")) return;
    if (pageName === "tokens" && !hasFeature("tokenManager")) return;

    $$("[id$='Page']").forEach(element => {
        element.style.display = "none";
    });

    page.style.display = "";

    $$("[data-page]").forEach(element => {
        element.classList.toggle(
            "active",
            element.dataset.page === pageName
        );
    });

    const title = $("#pageTitle");
    if (title) {
        title.textContent = pageName
            .replace(/([A-Z])/g, " $1")
            .replace(/^./, char => char.toUpperCase());
    }

    if (pageName === "overview") loadOverview();
    if (pageName === "bots") loadBots();
    if (pageName === "tokens") loadBots();
    if (["accounts", "admins", "resellers", "users"].includes(pageName)) {
        loadAccounts(pageName);
    }
    if (pageName === "permissions") loadPermissions();
    if (pageName === "logs") loadLogs();
    if (pageName === "settings") loadSettings();
}

/* =========================================================
   OVERVIEW
========================================================= */

function setText(selector, value) {
    const element = $(selector);
    if (element) element.textContent = value ?? "0";
}

async function loadOverview() {
    try {
        const result = await api("/overview");
        const data = result.overview || result.stats || result;

        setText("#totalBots", data.totalBots ?? data.bots ?? 0);
        setText("#totalAccounts", data.totalAccounts ?? data.accounts ?? 0);
        setText("#activeBots", data.activeBots ?? data.runningBots ?? 0);
        setText("#totalUsers", data.totalUsers ?? data.users ?? 0);

        const status = $("#systemStatus");
        if (status) {
            status.textContent = "ONLINE";
            status.classList.add("online");
        }
    } catch (error) {
        console.error("Overview:", error.message);
        showToast("Could not load overview information.", "error");
    }
}

async function loadDashboardData() {
    await loadOverview();

    if (hasFeature("botManager")) {
        await loadBots(true);
    }

    if (isAdmin()) {
        await loadAccounts("all", true);
    }
}

/* =========================================================
   BOT MANAGER
========================================================= */

async function loadBots(silent = false) {
    if (!hasFeature("botManager")) return;

    try {
        const result = await api("/bots");
        botCache = result.bots || [];

        renderBots();

    } catch (error) {
        console.error("Bots:", error.message);

        if (!silent) {
            showToast(error.message || "Unable to load bots.", "error");
        }

        const container = $("#botsList") || $("#botList");
        if (container) {
            container.textContent = "Bot information is unavailable.";
        }
    }
}

function renderBots() {
    const containers = [
        $("#botsList"),
        $("#botList"),
        $("#tokenBotsList")
    ].filter(Boolean);

    const html = botCache.length
        ? botCache.map(bot => {
            const id = encodeURIComponent(bot.id);
            const name = escapeHTML(bot.name || "Unnamed Bot");
            const status = escapeHTML(bot.status || "stopped");

            return `
                <div class="bot-card" data-bot-id="${id}">
                    <div class="bot-card-info">
                        <strong>${name}</strong>
                        <span class="bot-status">${status.toUpperCase()}</span>
                    </div>

                    <div class="bot-card-actions">
                        <button type="button" data-action="start-bot" data-id="${id}">
                            Start
                        </button>
                        <button type="button" data-action="stop-bot" data-id="${id}">
                            Stop
                        </button>
                        ${isAdmin() ? `
                            <button type="button" data-action="hold-bot" data-id="${id}">
                                Hold
                            </button>
                        ` : ""}
                        <button type="button" data-action="bot-activity" data-id="${id}">
                            Activity
                        </button>
                        ${isAdmin() ? `
                            <button type="button" data-action="delete-bot" data-id="${id}">
                                Delete
                            </button>
                        ` : ""}
                    </div>
                </div>
            `;
        }).join("")
        : `<p class="empty-state">No bots added yet.</p>`;

    containers.forEach(container => {
        container.innerHTML = html;
    });
}

async function addBot(event) {
    event.preventDefault();

    const name = $("#botName")?.value.trim();
    const token = $("#botToken")?.value.trim();

    if (!name || !token) {
        showToast("Enter bot name and bot token.", "error");
        return;
    }

    try {
        await api("/bots", {
            method: "POST",
            body: { name, token }
        });

        if ($("#botName")) $("#botName").value = "";
        if ($("#botToken")) $("#botToken").value = "";

        showToast("Bot saved successfully.", "success");
        await loadBots();
        await loadOverview();

    } catch (error) {
        showToast(error.message || "Unable to save bot.", "error");
    }
}

async function botAction(action, id) {
    const encodedId = encodeURIComponent(id);

    try {
        if (action === "start-bot") {
            await api(`/bots/${encodedId}/start`, { method: "POST" });
            showToast("Bot start request completed.", "success");
        }

        if (action === "stop-bot") {
            await api(`/bots/${encodedId}/stop`, { method: "POST" });
            showToast("Bot stop request completed.", "success");
        }

        if (action === "hold-bot") {
            if (!isAdmin()) return;

            await api(`/bots/${encodedId}`, {
                method: "PATCH",
                body: { held: true }
            });

            showToast("Bot hold setting updated.", "success");
        }

        if (action === "delete-bot") {
            if (!isAdmin()) return;

            if (!confirm("Delete this bot from the dashboard?")) return;

            await api(`/bots/${encodedId}`, { method: "DELETE" });
            showToast("Bot deleted.", "success");
        }

        if (action === "bot-activity") {
            const message = prompt("Enter activity message:");
            if (!message) return;

            await api(`/bots/${encodedId}/activity`, {
                method: "POST",
                body: { message }
            });

            showToast("Activity message saved.", "success");
        }

        await loadBots();
        await loadOverview();

    } catch (error) {
        showToast(error.message || "Bot action failed.", "error");
    }
}

/* =========================================================
   ACCOUNT MANAGEMENT
========================================================= */

async function loadAccounts(view = "all", silent = false) {
    try {
        const result = await api("/accounts");
        accountCache = result.accounts || [];

        renderAccounts(view);

    } catch (error) {
        console.error("Accounts:", error.message);

        if (!silent) {
            showToast(error.message || "Unable to load accounts.", "error");
        }
    }
}

function renderAccounts(view = "all") {
    let accounts = [...accountCache];

    if (view === "admins") {
        accounts = accounts.filter(account => account.role === "admin");
    } else if (view === "resellers") {
        accounts = accounts.filter(account => account.role === "reseller");
    } else if (view === "users") {
        accounts = accounts.filter(account => account.role === "user");
    }

    const search = $("#accountSearch")?.value.toLowerCase().trim();

    if (search) {
        accounts = accounts.filter(account =>
            String(account.username || "").toLowerCase().includes(search) ||
            String(account.role || "").toLowerCase().includes(search)
        );
    }

    const container =
        $("#accountsList") ||
        $("#accountList") ||
        $("#usersList");

    if (!container) return;

    container.innerHTML = accounts.length
        ? accounts.map(account => {
            const id = encodeURIComponent(account.id);
            const username = escapeHTML(account.username);
            const role = escapeHTML(account.role);
            const status = escapeHTML(account.status || "active");

            return `
                <div class="account-card" data-account-id="${id}">
                    <div>
                        <strong>${username}</strong>
                        <span>${role.toUpperCase()}</span>
                        <span>${status.toUpperCase()}</span>
                    </div>

                    ${isAdmin() ? `
                        <div class="account-actions">
                            <button type="button"
                                data-action="account-features"
                                data-id="${id}">
                                Features
                            </button>
                            <button type="button"
                                data-action="account-status"
                                data-id="${id}">
                                Hold / Activate
                            </button>
                            <button type="button"
                                data-action="delete-account"
                                data-id="${id}">
                                Delete
                            </button>
                        </div>
                    ` : ""}
                </div>
            `;
        }).join("")
        : `<p class="empty-state">No accounts found.</p>`;
}

async function createAccount(event) {
    event.preventDefault();

    const username = $("#newUsername")?.value.trim();
    const password = $("#newPassword")?.value;
    const role = $("#newRole")?.value || "user";
    const tokenLimit = Number($("#newLimit")?.value || 0);

    if (!username || !password) {
        showToast("Enter username and password.", "error");
        return;
    }

    try {
        await api("/accounts", {
            method: "POST",
            body: {
                username,
                password,
                role,
                tokenLimit
            }
        });

        if ($("#newUsername")) $("#newUsername").value = "";
        if ($("#newPassword")) $("#newPassword").value = "";
        if ($("#newLimit")) $("#newLimit").value = "";

        showToast("Account created successfully.", "success");
        await loadAccounts("all");
        await loadOverview();

    } catch (error) {
        showToast(error.message || "Account creation failed.", "error");
    }
}

async function accountAction(action, id) {
    if (!isAdmin()) {
        showToast("Admin permission required.", "error");
        return;
    }

    const encodedId = encodeURIComponent(id);

    try {
        if (action === "delete-account") {
            if (!confirm("Permanently delete this account?")) return;

            await api(`/accounts/${encodedId}`, {
                method: "DELETE"
            });

            showToast("Account deleted.", "success");
        }

        if (action === "account-status") {
            const account = accountCache.find(item => String(item.id) === String(id));
            if (!account) return;

            const nextStatus = account.status === "hold" ? "active" : "hold";

            await api(`/accounts/${encodedId}`, {
                method: "PATCH",
                body: { status: nextStatus }
            });

            showToast(`Account status: ${nextStatus}`, "success");
        }

        if (action === "account-features") {
            openFeatureEditor(id);
            return;
        }

        await loadAccounts("all");
        await loadOverview();

    } catch (error) {
        showToast(error.message || "Account action failed.", "error");
    }
}

/* =========================================================
   FEATURE PERMISSIONS
========================================================= */

const FEATURE_LABELS = {
    botManager: "Bot Manager",
    tokenManager: "Token Manager",
    voiceControl: "Voice Control",
    voiceFilters: "Voice Filters",
    musicPlayer: "Music Player",
    announcements: "Announcements"
};

function openFeatureEditor(accountId) {
    const account = accountCache.find(item => String(item.id) === String(accountId));

    if (!account) {
        showToast("Account not found.", "error");
        return;
    }

    const current = account.features || {};

    const choices = Object.entries(FEATURE_LABELS).map(([key, label]) => {
        const enabled = current[key] === true;
        return `${enabled ? "[x]" : "[ ]"} ${label}`;
    });

    const answer = prompt(
        `Feature permissions for ${account.username}\n\n` +
        choices.join("\n") +
        "\n\nEnter enabled feature keys separated by commas.\n" +
        "Available: " + Object.keys(FEATURE_LABELS).join(", ")
    );

    if (answer === null) return;

    const selected = answer
        .split(",")
        .map(value => value.trim())
        .filter(Boolean);

    const features = {};

    Object.keys(FEATURE_LABELS).forEach(key => {
        features[key] = selected.includes(key);
    });

    saveFeatures(accountId, features);
}

async function saveFeatures(accountId, features) {
    try {
        await api(`/accounts/${encodeURIComponent(accountId)}/features`, {
            method: "PUT",
            body: { features }
        });

        showToast("Feature permissions updated.", "success");
        await loadAccounts("all");

    } catch (error) {
        showToast(error.message || "Could not update permissions.", "error");
    }
}

async function loadPermissions() {
    if (!isAdmin()) return;

    await loadAccounts("all", true);

    const container = $("#permissionsList");
    if (!container) return;

    container.innerHTML = accountCache.map(account => `
        <div class="permission-card">
            <strong>${escapeHTML(account.username)}</strong>
            <span>${escapeHTML(account.role)}</span>
            <button type="button"
                data-action="account-features"
                data-id="${encodeURIComponent(account.id)}">
                Manage Features
            </button>
        </div>
    `).join("") || "<p>No accounts available.</p>";
}

/* =========================================================
   ACTIVITY LOGS
========================================================= */

async function loadLogs() {
    if (!isAdmin()) return;

    try {
        const result = await api("/logs");
        const logs = result.logs || [];
        const container = $("#logsList") || $("#activityLogs");

        if (!container) return;

        container.innerHTML = logs.length
            ? logs.map(log => `
                <div class="log-item">
                    <strong>${escapeHTML(log.action || log.event || "Activity")}</strong>
                    <span>${escapeHTML(log.username || "System")}</span>
                    <small>${escapeHTML(log.created_at || log.createdAt || "")}</small>
                </div>
            `).join("")
            : "<p>No activity logs found.</p>";

    } catch (error) {
        showToast(error.message || "Could not load activity logs.", "error");
    }
}

/* =========================================================
   SETTINGS
========================================================= */

async function loadSettings() {
    if (!isAdmin()) return;

    try {
        const result = await api("/settings");
        const settings = result.settings || result;

        if ($("#siteName") && settings.siteName) {
            $("#siteName").value = settings.siteName;
        }

        if ($("#maintenanceMode")) {
            $("#maintenanceMode").checked =
                settings.maintenanceMode === true ||
                settings.maintenanceMode === "true";
        }

    } catch (error) {
        console.error("Settings:", error.message);
    }
}

async function saveSettings(event) {
    if (event) event.preventDefault();

    if (!isAdmin()) return;

    const settings = {
        siteName: $("#siteName")?.value.trim() || "HUKUM DASHBOARD",
        maintenanceMode: $("#maintenanceMode")?.checked || false
    };

    try {
        await api("/settings", {
            method: "PUT",
            body: settings
        });

        showToast("Settings saved.", "success");

    } catch (error) {
        showToast(error.message || "Settings could not be saved.", "error");
    }
}

/* =========================================================
   MASTER CONTROL
========================================================= */

async function setAllFeatures(enabled) {
    if (!isAdmin()) {
        showToast("Admin permission required.", "error");
        return;
    }

    if (!confirm(
        enabled
            ? "Enable all dashboard features for all accounts?"
            : "Disable all dashboard features for all accounts?"
    )) return;

    try {
        await loadAccounts("all", true);

        const features = {};

        Object.keys(FEATURE_LABELS).forEach(key => {
            features[key] = enabled;
        });

        for (const account of accountCache) {
            if (account.role === "admin") continue;

            await api(`/accounts/${encodeURIComponent(account.id)}/features`, {
                method: "PUT",
                body: { features }
            });
        }

        showToast(
            enabled ? "Features enabled." : "Features disabled.",
            "success"
        );

        await loadAccounts("all");
        await loadPermissions();

    } catch (error) {
        showToast(error.message || "Master control operation failed.", "error");
    }
}

/* =========================================================
   VOICE / MUSIC / ANNOUNCEMENT PLACEHOLDER HANDLERS
========================================================= */

function unavailableIntegration(feature) {
    showToast(
        `${feature} integration is not configured in this build.`,
        "info"
    );
}

function setupPlaceholderControls() {
    const unavailableButtons = [
        "#connectVoice",
        "#disconnectVoice",
        "#joinVoice",
        "#leaveVoice",
        "#playMusic",
        "#pauseMusic",
        "#resumeMusic",
        "#stopMusic",
        "#applyVoiceFilter",
        "#uploadAudio",
        "#playAnnouncement",
        "#refreshServers"
    ];

    unavailableButtons.forEach(selector => {
        const element = $(selector);
        if (!element) return;

        element.addEventListener("click", event => {
            event.preventDefault();
            unavailableIntegration("This feature");
        });
    });

    const volume = $("#volume");
    const volumeValue = $("#volumeValue");

    if (volume && volumeValue) {
        volume.addEventListener("input", () => {
            volumeValue.textContent = volume.value;
        });
    }

    const preview = $("#previewAnnouncement");

    if (preview) {
        preview.addEventListener("click", () => {
            const message =
                $("#announcementText")?.value.trim() ||
                $("#announcementMessage")?.value.trim();

            if (!message) {
                showToast("Enter announcement text first.", "error");
                return;
            }

            showToast("Announcement preview: " + message, "info");
        });
    }
}

/* =========================================================
   SOCKET CONNECTION
========================================================= */

function connectSocket() {
    if (typeof io !== "function" || socket) return;

    try {
        socket = io({
            withCredentials: true
        });

        socket.on("connect", () => {
            const status = $("#connectionStatus");
            if (status) status.textContent = "CONNECTED";
        });

        socket.on("disconnect", () => {
            const status = $("#connectionStatus");
            if (status) status.textContent = "DISCONNECTED";
        });

        socket.on("connect_error", error => {
            console.warn("Socket connection:", error.message);
        });

    } catch (error) {
        console.warn("Socket unavailable:", error.message);
    }
}

/* =========================================================
   EVENT LISTENERS
========================================================= */

function setupNavigation() {
    $$("[data-page]").forEach(element => {
        element.addEventListener("click", event => {
            event.preventDefault();
            navigateTo(element.dataset.page);
        });
    });
}

function setupEventListeners() {
    $("#loginForm")?.addEventListener("submit", handleLogin);
    $("#logoutButton")?.addEventListener("click", handleLogout);
    $("#logoutBtn")?.addEventListener("click", handleLogout);

    $("#botForm")?.addEventListener("submit", addBot);
    $("#addBotForm")?.addEventListener("submit", addBot);

    $("#accountForm")?.addEventListener("submit", createAccount);
    $("#createAccountForm")?.addEventListener("submit", createAccount);

    $("#settingsForm")?.addEventListener("submit", saveSettings);

    $("#accountSearch")?.addEventListener("input", () => {
        const currentPage = $("[data-page].active")?.dataset.page || "all";
        renderAccounts(currentPage);
    });

    $("#refreshBots")?.addEventListener("click", () => loadBots());
    $("#refreshAccounts")?.addEventListener("click", () => loadAccounts("all"));
    $("#refreshLogs")?.addEventListener("click", loadLogs);
    $("#refreshOverview")?.addEventListener("click", loadOverview);

    $("#enableAll")?.addEventListener("click", () => setAllFeatures(true));
    $("#disableAll")?.addEventListener("click", () => setAllFeatures(false));

    setupNavigation();
    setupPlaceholderControls();

    document.addEventListener("click", event => {
        const button = event.target.closest("[data-action]");
        if (!button) return;

        const action = button.dataset.action;
        const id = button.dataset.id;

        if (!id) return;

        if (action.endsWith("-bot")) {
            botAction(action, id);
        } else if (action === "hold-bot" || action === "delete-bot" || action === "bot-activity") {
            botAction(action, id);
        } else if (
            action === "delete-account" ||
            action === "account-status" ||
            action === "account-features"
        ) {
            accountAction(action, id);
        }
    });
}

/* =========================================================
   INITIALIZATION
========================================================= */

async function initializeDashboard() {
    setupEventListeners();

    await getCsrfToken();

    try {
        await loadCurrentAccount();
        showDashboard();
        await loadDashboardData();

    } catch (error) {
        showLogin();
    }

    console.log("HUKUM DASHBOARD initialized.");
}

document.addEventListener("DOMContentLoaded", initializeDashboard);
