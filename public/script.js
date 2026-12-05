
const $ = id => document.getElementById(id);

let currentUser = null;

async function api(url, method = "GET", body = null) {
    const options = {
        method,
        headers: { "Content-Type": "application/json" }
    };

    if (body !== null) {
        options.body = JSON.stringify(body);
    }

    const response = await fetch(url, options);
    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.error || "Request failed");
    }

    return data;
}

// ACTIVITY LOG
function addLog(message) {
    const log = $("activityLog");
    if (!log) return;

    const item = document.createElement("div");
    item.className = "server-item";
    item.textContent =
        `[${new Date().toLocaleTimeString()}] ${message}`;

    log.prepend(item);

    while (log.children.length > 50) {
        log.lastChild.remove();
    }
}

// LOGIN
$("loginForm").addEventListener("submit", async event => {
    event.preventDefault();

    $("loginError").textContent = "";

    try {
        const result = await api("/api/login", "POST", {
            username: $("username").value.trim(),
            password: $("password").value
        });

        currentUser = result;

        await loadDashboard();

    } catch (error) {
        $("loginError").textContent = error.message;
    }
});

// DASHBOARD
async function loadDashboard() {
    try {
        const user = await api("/api/me");

        currentUser = user;

        $("loginPage").hidden = true;
        $("dashboardPage").hidden = false;

        $("displayUsername").textContent = user.username;
        $("displayRole").textContent = user.role.toUpperCase();
        $("accountName").textContent = user.username.toUpperCase();
        $("accountQuota").textContent = user.quota;

        document.querySelectorAll(".admin-only").forEach(element => {
            element.hidden = user.role !== "admin";
        });

        if (user.role === "user") {
            document.querySelector('[data-section="users"]').hidden = true;
        }

        addLog("Dashboard connected successfully.");

        await refreshBots();
        await refreshUsers();

    } catch (error) {
        $("systemStatus").textContent = error.message;
    }
}

// NAVIGATION
document.querySelectorAll(".nav-btn").forEach(button => {
    button.addEventListener("click", () => {
        const section = button.dataset.section;

        document.querySelectorAll(".page-section").forEach(page => {
            page.hidden = page.id !== section;
        });

        document.querySelectorAll(".nav-btn").forEach(nav => {
            nav.classList.toggle("active", nav === button);
        });

        $("pageTitle").textContent =
            section.charAt(0).toUpperCase() + section.slice(1);
    });
});

// LOGOUT
$("logoutBtn").addEventListener("click", async () => {
    try {
        await api("/api/logout", "POST");
    } catch (error) {
        console.error(error);
    }

    location.reload();
});

// BOT STATUS
async function refreshBots() {
    try {
        const data = await api("/api/status");

        $("botCount").textContent = data.botCount || 0;
        $("serverCount").textContent = data.guilds || 0;

        $("botStatus").textContent =
            data.isRunning ? "ONLINE" : "OFFLINE";

        $("botIndicator").style.background =
            data.isRunning ? "#00e676" : "#ff5252";

        $("botList").textContent =
            data.name || "BIG DADDY";

        $("systemStatus").textContent =
            data.response || "Bot status updated.";

    } catch (error) {
        addLog("Bot status: " + error.message);
    }
}

$("refreshBots").addEventListener("click", refreshBots);

$("refreshServers").addEventListener("click", async () => {
    try {
        const data = await api("/api/servers");

        const list = $("serverList");
        list.replaceChildren();

        (data.servers || []).forEach(server => {
            const item = document.createElement("div");
            item.className = "server-item";
            item.textContent = server.name;
            list.appendChild(item);
        });

    } catch (error) {
        $("serverList").textContent = error.message;
    }
});

// BOT START / STOP
$("startBot").addEventListener("click", async () => {
    try {
        const result = await api("/api/bot/start", "POST");

        addLog(result.response || "Bot start requested.");
        await refreshBots();

    } catch (error) {
        addLog(error.message);
    }
});

$("stopBot").addEventListener("click", async () => {
    try {
        const result = await api("/api/bot/stop", "POST");

        addLog(result.response || "Bot stop requested.");
        await refreshBots();

    } catch (error) {
        addLog(error.message);
    }
});

// CUSTOM ACTIVITY
$("updateActivity").addEventListener("click", async () => {
    const activity = $("botActivity").value.trim();

    if (!activity) {
        addLog("Enter bot activity first.");
        return;
    }

    try {
        const result = await api("/api/activity", "POST", {
            activity
        });

        addLog(result.response || "Activity update requested.");

    } catch (error) {
        addLog(error.message);
    }
});

// MASTER VOLUME
const volume = $("masterVolume");

volume.addEventListener("input", () => {
    $("volumeValue").textContent = volume.value;
});

// VOLUME PRESETS
document.querySelectorAll(".volume-preset").forEach(button => {
    button.addEventListener("click", () => {
        volume.value = button.dataset.volume;
        $("volumeValue").textContent = volume.value;
    });
});

// SELECTED FILTERS
function getSelectedFilters() {
    const filters = [];

    document.querySelectorAll(".voiceFilter:checked").forEach(input => {
        filters.push(input.value);
    });

    if ($("clearVoice").checked) {
        filters.push("clear_voice");
    }

    if ($("noiseReduction").checked) {
        filters.push("noise_reduction");
    }

    return filters;
}

// SAVE VOICE SETTINGS
async function saveVoiceSettings() {
    const settings = {
        volume: Number(volume.value),
        filters: getSelectedFilters()
    };

    try {
        const result = await api(
            "/api/voice/settings",
            "POST",
            settings
        );

        $("voiceStatus").textContent =
            result.response || "Settings saved.";

        $("filterStatus").textContent =
            result.response || "Filters saved.";

        addLog("Voice settings submitted.");

    } catch (error) {
        $("voiceStatus").textContent = error.message;
        $("filterStatus").textContent = error.message;
    }
}

$("saveVoice").addEventListener("click", saveVoiceSettings);
$("applyFilters").addEventListener("click", saveVoiceSettings);

// CREATE USER / RESELLER
$("createUser").addEventListener("click", async () => {
    const username = $("newUsername").value.trim();
    const password = $("newPassword").value;
    const role = $("newRole").value;
    const quota = Number($("newLimit").value);

    $("createUserStatus").textContent = "";

    if (!username || !password) {
        $("createUserStatus").textContent =
            "Enter username and password.";
        return;
    }

    if (password.length < 8) {
        $("createUserStatus").textContent =
            "Password must contain at least 8 characters.";
        return;
    }

    if (!Number.isInteger(quota) || quota < 0 || quota > 100) {
        $("createUserStatus").textContent =
            "Account limit must be between 0 and 100.";
        return;
    }

    try {
        const result = await api("/api/users", "POST", {
            username,
            password,
            role,
            quota
        });

        $("createUserStatus").textContent =
            result.response || "Account created.";

        $("newUsername").value = "";
        $("newPassword").value = "";

        await refreshUsers();

    } catch (error) {
        $("createUserStatus").textContent = error.message;
    }
});

// USER MANAGER
async function refreshUsers() {
    if (!currentUser || currentUser.role === "user") return;

    try {
        const data = await api("/api/users");
        const list = $("userList");

        list.replaceChildren();

        (data.users || []).forEach(user => {
            const item = document.createElement("div");
            item.className = "user-item";

            const info = document.createElement("p");
            info.textContent =
                `${user.username} | ${user.role.toUpperCase()} | ` +
                `LIMIT: ${user.quota}/100 | ` +
                `${user.active ? "ACTIVE" : "DISABLED"}`;

            item.appendChild(info);

            if (currentUser.role === "admin") {
                const limit = document.createElement("input");
                limit.type = "number";
                limit.min = "0";
                limit.max = "100";
                limit.value = user.quota;

                const save = document.createElement("button");
                save.className = "secondary-btn";
                save.textContent = "SAVE LIMIT";

                save.addEventListener("click", async () => {
                    const quota = Number(limit.value);

                    if (!Number.isInteger(quota) ||
                        quota < 0 || quota > 100) {
                        alert("Limit must be between 0 and 100.");
                        return;
                    }

                    try {
                        await api(
                            `/api/users/${user.id}`,
                            "PATCH",
                            { quota }
                        );

                        await refreshUsers();

                    } catch (error) {
                        alert(error.message);
                    }
                });

                const toggle = document.createElement("button");
                toggle.className = "secondary-btn";
                toggle.textContent =
                    user.active ? "DISABLE" : "ENABLE";

                toggle.addEventListener("click", async () => {
                    try {
                        await api(
                            `/api/users/${user.id}`,
                            "PATCH",
                            { active: !user.active }
                        );

                        await refreshUsers();

                    } catch (error) {
                        alert(error.message);
                    }
                });

                item.append(limit, save, toggle);
            }

            list.appendChild(item);
        });

    } catch (error) {
        $("userList").textContent = error.message;
    }
}

$("refreshUsers").addEventListener("click", refreshUsers);

// ANNOUNCEMENTS
$("sendAnnouncement").addEventListener("click", async () => {
    const message = $("announcementMessage").value.trim();

    if (!message) {
        $("announcementStatus").textContent =
            "Write an announcement first.";
        return;
    }

    try {
        const result = await api(
            "/api/announcements",
            "POST",
            { message }
        );

        $("announcementStatus").textContent =
            result.response || "Announcement saved.";

    } catch (error) {
        $("announcementStatus").textContent = error.message;
    }
});

// AUTO LOGIN CHECK
(async () => {
    try {
        await loadDashboard();
    } catch (error) {
        console.log("Login required.");
    }
})();
