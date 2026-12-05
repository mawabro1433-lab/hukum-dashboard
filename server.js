
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();

const PORT = process.env.PORT || 3000;
const SECRET = process.env.APP_SECRET;
const ADMIN_USER = process.env.ADMIN_USER;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

if (!SECRET || !ADMIN_USER || !ADMIN_PASSWORD) {
    throw new Error("Set APP_SECRET, ADMIN_USER and ADMIN_PASSWORD.");
}

if (ADMIN_PASSWORD.length < 12) {
    throw new Error("Admin password must be at least 12 characters.");
}

const DATA_FILE = path.join(__dirname, "data.json");

app.set("trust proxy", 1);
app.use(express.json({ limit: "20kb" }));

app.use(session({
    name: "hukum.sid",
    secret: SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 60 * 60 * 1000
    }
}));

app.use(express.static(path.join(__dirname, "public")));

// DATABASE
function loadData() {
    if (!fs.existsSync(DATA_FILE)) {
        return {
            users: [],
            announcements: [],
            voice: {
                volume: 100,
                filters: []
            }
        };
    }

    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
}

let db = loadData();

function saveData() {
    const temp = DATA_FILE + ".tmp";

    fs.writeFileSync(temp, JSON.stringify(db, null, 2));
    fs.renameSync(temp, DATA_FILE);
}

// INITIAL ADMIN
async function initializeAdmin() {
    const existing = db.users.find(
        user => user.username === ADMIN_USER
    );

    if (!existing) {
        db.users.push({
            id: crypto.randomUUID(),
            username: ADMIN_USER,
            passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 12),
            role: "admin",
            quota: 100,
            active: true,
            createdBy: "SYSTEM"
        });

        saveData();
        console.log("HUKUM ADMIN CREATED");
    }
}

// AUTHENTICATION
function requireAuth(req, res, next) {
    if (!req.session.userId) {
        return res.status(401).json({
            error: "Please login first."
        });
    }

    const user = db.users.find(
        item => item.id === req.session.userId
    );

    if (!user || !user.active) {
        return res.status(401).json({
            error: "Account unavailable."
        });
    }

    req.user = user;
    next();
}

function requireAdmin(req, res, next) {
    if (req.user.role !== "admin") {
        return res.status(403).json({
            error: "Admin permission required."
        });
    }

    next();
}

function safeUser(user) {
    return {
        id: user.id,
        username: user.username,
        role: user.role,
        quota: user.quota,
        active: user.active
    };
}

// LOGIN
app.post("/api/login", async (req, res) => {
    try {
        const { username, password } = req.body;

        if (
            typeof username !== "string" ||
            typeof password !== "string"
        ) {
            return res.status(400).json({
                error: "Invalid login details."
            });
        }

        const user = db.users.find(
            item => item.username === username.trim()
        );

        if (
            !user ||
            !user.active ||
            !(await bcrypt.compare(password, user.passwordHash))
        ) {
            return res.status(401).json({
                error: "Incorrect username or password."
            });
        }

        req.session.regenerate(err => {
            if (err) {
                return res.status(500).json({
                    error: "Session error."
                });
            }

            req.session.userId = user.id;

            res.json(safeUser(user));
        });

    } catch (error) {
        res.status(500).json({
            error: "Login failed."
        });
    }
});

// CURRENT USER
app.get("/api/me", requireAuth, (req, res) => {
    res.json(safeUser(req.user));
});

// LOGOUT
app.post("/api/logout", requireAuth, (req, res) => {
    req.session.destroy(() => {
        res.clearCookie("hukum.sid");
        res.json({
            response: "Logged out."
        });
    });
});

// DASHBOARD STATUS
app.get("/api/status", requireAuth, (req, res) => {
    res.json({
        isRunning: false,
        botCount: 0,
        guilds: 0,
        name: "BIG DADDY",
        response: "Dashboard online. Discord bot backend not connected."
    });
});

// SERVER LIST
app.get("/api/servers", requireAuth, (req, res) => {
    res.json({
        servers: []
    });
});

// BOT CONTROL PLACEHOLDERS
// Official Discord bot integration is required.

app.post("/api/bot/start", requireAuth, (req, res) => {
    res.status(503).json({
        error: "Official bot backend is not connected yet."
    });
});

app.post("/api/bot/stop", requireAuth, (req, res) => {
    res.status(503).json({
        error: "Official bot backend is not connected yet."
    });
});

app.post("/api/activity", requireAuth, (req, res) => {
    res.status(503).json({
        error: "Official bot backend is not connected yet."
    });
});

// VOICE SETTINGS
const allowedFilters = [
    "pungi",
    "blast",
    "siren",
    "bassboost",
    "nightcore",
    "vaporwave",
    "8d",
    "echo",
    "treble",
    "karaoke",
    "equalizer",
    "clear_voice",
    "noise_reduction"
];

app.post("/api/voice/settings", requireAuth, (req, res) => {
    const { volume, filters } = req.body;

    if (
        !Number.isInteger(volume) ||
        volume < 0 ||
        volume > 2000
    ) {
        return res.status(400).json({
            error: "Volume must be between 0 and 2000."
        });
    }

    if (
        !Array.isArray(filters) ||
        filters.length > allowedFilters.length ||
        !filters.every(item => allowedFilters.includes(item))
    ) {
        return res.status(400).json({
            error: "Invalid voice filters."
        });
    }

    db.voice = {
        volume,
        filters: [...new Set(filters)]
    };

    saveData();

    res.json({
        response: "Voice preferences saved. Audio engine is not connected."
    });
});

// USER LIST
app.get("/api/users", requireAuth, (req, res) => {
    if (req.user.role === "user") {
        return res.status(403).json({
            error: "Permission denied."
        });
    }

    const users = db.users
        .filter(user => user.role !== "admin")
        .map(safeUser);

    res.json({ users });
});

// CREATE USER / RESELLER
app.post("/api/users", requireAuth, requireAdmin, async (req, res) => {
    try {
        const { username, password, role, quota } = req.body;

        if (
            typeof username !== "string" ||
            typeof password !== "string" ||
            username.trim().length < 3 ||
            username.trim().length > 24
        ) {
            return res.status(400).json({
                error: "Username must contain 3-24 characters."
            });
        }

        if (password.length < 8 || password.length > 128) {
            return res.status(400).json({
                error: "Password must contain 8-128 characters."
            });
        }

        if (!["user", "reseller"].includes(role)) {
            return res.status(400).json({
                error: "Invalid account role."
            });
        }

        if (
            !Number.isInteger(quota) ||
            quota < 0 ||
            quota > 100
        ) {
            return res.status(400).json({
                error: "Quota maximum is 100."
            });
        }

        const cleanUsername = username.trim();

        if (db.users.some(
            user => user.username.toLowerCase() === cleanUsername.toLowerCase()
        )) {
            return res.status(409).json({
                error: "Username already exists."
            });
        }

        const newUser = {
            id: crypto.randomUUID(),
            username: cleanUsername,
            passwordHash: await bcrypt.hash(password, 12),
            role,
            quota,
            active: true,
            createdBy: req.user.username
        };

        db.users.push(newUser);
        saveData();

        res.json({
            response: "Account created successfully.",
            user: safeUser(newUser)
        });

    } catch (error) {
        res.status(500).json({
            error: "Account creation failed."
        });
    }
});

// ADMIN UPDATE ACCOUNT
app.patch("/api/users/:id", requireAuth, requireAdmin, (req, res) => {
    const user = db.users.find(
        item => item.id === req.params.id
    );

    if (!user || user.role === "admin") {
        return res.status(404).json({
            error: "Account not found."
        });
    }

    const { quota, active } = req.body;

    if (quota !== undefined) {
        if (
            !Number.isInteger(quota) ||
            quota < 0 ||
            quota > 100
        ) {
            return res.status(400).json({
                error: "Quota must be between 0 and 100."
            });
        }

        user.quota = quota;
    }

    if (active !== undefined) {
        if (typeof active !== "boolean") {
            return res.status(400).json({
                error: "Invalid account status."
            });
        }

        user.active = active;
    }

    saveData();

    res.json({
        response: "Account updated.",
        user: safeUser(user)
    });
});

// ANNOUNCEMENTS
app.post("/api/announcements", requireAuth, requireAdmin, (req, res) => {
    const { message } = req.body;

    if (
        typeof message !== "string" ||
        !message.trim() ||
        message.length > 2000
    ) {
        return res.status(400).json({
            error: "Announcement must be 1-2000 characters."
        });
    }

    db.announcements.unshift({
        id: crypto.randomUUID(),
        message: message.trim(),
        author: req.user.username,
        date: new Date().toISOString()
    });

    db.announcements = db.announcements.slice(0, 100);
    saveData();

    res.json({
        response: "Announcement saved."
    });
});

// ANNOUNCEMENT LIST
app.get("/api/announcements", requireAuth, (req, res) => {
    res.json({
        announcements: db.announcements
    });
});

// START SERVER
initializeAdmin().then(() => {
    app.listen(PORT, "0.0.0.0", () => {
        console.log("HUKUM SERVER RUNNING ON PORT " + PORT);
    });
}).catch(error => {
    console.error("Startup failed:", error);
    process.exit(1);
});
