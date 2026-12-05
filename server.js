
require("dotenv").config();

const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const fs = require("fs");
const http = require("http");
const { Client, GatewayIntentBits } = require("discord.js");

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT || 10000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || "./data");
const PUBLIC_DIR = path.join(__dirname, "public");

if (!process.env.APP_SECRET || process.env.APP_SECRET.length < 32) {
    console.error("APP_SECRET must contain at least 32 characters.");
    process.exit(1);
}

if (!process.env.ADMIN_USER || !process.env.ADMIN_PASSWORD) {
    console.error("Set ADMIN_USER and ADMIN_PASSWORD environment variables.");
    process.exit(1);
}

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, "hukum.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS bots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    token TEXT NOT NULL,
    status TEXT DEFAULT 'stopped',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
);
`);

const encryptionKey = crypto
    .createHash("sha256")
    .update(process.env.APP_SECRET)
    .digest();

function encrypt(value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
    const encrypted = Buffer.concat([
        cipher.update(value, "utf8"),
        cipher.final()
    ]);
    const tag = cipher.getAuthTag();

    return [
        iv.toString("hex"),
        tag.toString("hex"),
        encrypted.toString("hex")
    ].join(":");
}

function decrypt(value) {
    const [ivHex, tagHex, encryptedHex] = value.split(":");

    const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        encryptionKey,
        Buffer.from(ivHex, "hex")
    );

    decipher.setAuthTag(Buffer.from(tagHex, "hex"));

    return Buffer.concat([
        decipher.update(Buffer.from(encryptedHex, "hex")),
        decipher.final()
    ]).toString("utf8");
}

function log(type, message) {
    db.prepare(
        "INSERT INTO logs (type, message) VALUES (?, ?)"
    ).run(type, String(message).slice(0, 1000));
}

app.disable("x-powered-by");

app.use(helmet({
    contentSecurityPolicy: false
}));

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));

app.use(session({
    store: new SQLiteStore({
        db: "sessions.sqlite",
        dir: DATA_DIR,
        concurrentDB: true
    }),
    name: "hukum.sid",
    secret: process.env.APP_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        maxAge: 1000 * 60 * 60 * 8
    }
}));

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false
});

const runningBots = new Map();

function requireLogin(req, res, next) {
    if (!req.session.authenticated) {
        return res.status(401).json({
            success: false,
            message: "Please login first."
        });
    }
    next();
}

function requireCsrf(req, res, next) {
    const safeMethods = ["GET", "HEAD", "OPTIONS"];

    if (safeMethods.includes(req.method)) {
        return next();
    }

    const supplied = req.get("x-csrf-token");
    const expected = req.session.csrfToken;

    if (
        !supplied ||
        !expected ||
        supplied.length !== expected.length ||
        !crypto.timingSafeEqual(
            Buffer.from(supplied),
            Buffer.from(expected)
        )
    ) {
        return res.status(403).json({
            success: false,
            message: "Invalid security token. Refresh and try again."
        });
    }

    next();
}

function protect(req, res, next) {
    requireLogin(req, res, () => requireCsrf(req, res, next));
}

function createCsrfToken() {
    return crypto.randomBytes(32).toString("hex");
}

function publicBot(bot) {
    return {
        id: bot.id,
        name: bot.name,
        status: runningBots.has(bot.id) ? "online" : "stopped",
        createdAt: bot.created_at
    };
}

app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        status: "online",
        application: "HUKUM DASHBOARD"
    });
});

app.get("/api/csrf", (req, res) => {
    req.session.csrfToken = createCsrfToken();

    res.json({
        success: true,
        csrfToken: req.session.csrfToken
    });
});

app.post("/api/login", loginLimiter, async (req, res) => {
    try {
        const username = String(req.body.username || "");
        const password = String(req.body.password || "");

        const validUsername = username === process.env.ADMIN_USER;
        const validPassword = await bcrypt.compare(
            password,
            await bcrypt.hash(
                process.env.ADMIN_PASSWORD,
                10
            )
        );

        if (!validUsername || !validPassword) {
            log("LOGIN_FAILED", `Failed login attempt for ${username}`);

            return res.status(401).json({
                success: false,
                message: "Incorrect username or password."
            });
        }

        req.session.regenerate((error) => {
            if (error) {
                return res.status(500).json({
                    success: false,
                    message: "Could not create login session."
                });
            }

            req.session.authenticated = true;
            req.session.username = username;
            req.session.csrfToken = createCsrfToken();

            req.session.save((saveError) => {
                if (saveError) {
                    return res.status(500).json({
                        success: false,
                        message: "Could not save login session."
                    });
                }

                log("LOGIN", `${username} logged in`);

                res.json({
                    success: true,
                    message: "Login successful.",
                    account: {
                        username,
                        role: "superadmin"
                    },
                    csrfToken: req.session.csrfToken
                });
            });
        });
    } catch (error) {
        console.error("Login error:", error);

        res.status(500).json({
            success: false,
            message: "Login failed."
        });
    }
});

app.get("/api/me", requireLogin, (req, res) => {
    res.json({
        success: true,
        account: {
            username: req.session.username,
            role: "superadmin"
        },
        csrfToken: req.session.csrfToken
    });
});

app.post("/api/logout", protect, (req, res) => {
    const username = req.session.username;

    req.session.destroy((error) => {
        if (error) {
            return res.status(500).json({
                success: false,
                message: "Logout failed."
            });
        }

        log("LOGOUT", `${username} logged out`);

        res.clearCookie("hukum.sid");

        res.json({
            success: true,
            message: "Logged out successfully."
        });
    });
});

app.get("/api/overview", requireLogin, (req, res) => {
    const totalBots = db.prepare(
        "SELECT COUNT(*) AS count FROM bots"
    ).get().count;

    const onlineBots = runningBots.size;

    const totalLogs = db.prepare(
        "SELECT COUNT(*) AS count FROM logs"
    ).get().count;

    res.json({
        success: true,
        overview: {
            totalBots,
            onlineBots,
            offlineBots: totalBots - onlineBots,
            totalLogs
        }
    });
});

app.get("/api/bots", requireLogin, (req, res) => {
    const bots = db.prepare(
        "SELECT * FROM bots ORDER BY id DESC"
    ).all();

    res.json({
        success: true,
        bots: bots.map(publicBot)
    });
});

app.post("/api/bots", protect, (req, res) => {
    const name = String(req.body.name || "").trim();
    const token = String(req.body.token || "").trim();

    if (!name || !token) {
        return res.status(400).json({
            success: false,
            message: "Bot name and token are required."
        });
    }

    if (name.length > 60 || token.length > 300) {
        return res.status(400).json({
            success: false,
            message: "Input is too long."
        });
    }

    const result = db.prepare(`
        INSERT INTO bots (name, token)
        VALUES (?, ?)
    `).run(name, encrypt(token));

    log("BOT_ADDED", `Bot added: ${name}`);

    res.json({
        success: true,
        message: "Bot added successfully.",
        id: Number(result.lastInsertRowid)
    });
});

app.post("/api/bots/:id/start", protect, async (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid bot ID."
        });
    }

    if (runningBots.has(id)) {
        return res.json({
            success: true,
            message: "Bot is already online."
        });
    }

    const bot = db.prepare(
        "SELECT * FROM bots WHERE id = ?"
    ).get(id);

    if (!bot) {
        return res.status(404).json({
            success: false,
            message: "Bot not found."
        });
    }

    try {
        const client = new Client({
            intents: [
                GatewayIntentBits.Guilds,
                GatewayIntentBits.GuildMessages
            ]
        });

        client.once("ready", () => {
            log("BOT_ONLINE", `${bot.name} connected to Discord`);
        });

        client.on("error", (error) => {
            log("BOT_ERROR", `${bot.name}: ${error.message}`);
        });

        await client.login(decrypt(bot.token));

        runningBots.set(id, client);

        res.json({
            success: true,
            message: `${bot.name} is online.`
        });
    } catch (error) {
        log("BOT_START_FAILED", `${bot.name}: ${error.message}`);

        res.status(400).json({
            success: false,
            message: "Could not start bot. Check the bot token."
        });
    }
});

app.post("/api/bots/:id/stop", protect, async (req, res) => {
    const id = Number(req.params.id);
    const client = runningBots.get(id);

    if (!client) {
        return res.status(404).json({
            success: false,
            message: "Bot is not running."
        });
    }

    try {
        client.destroy();
        runningBots.delete(id);

        log("BOT_STOPPED", `Bot ${id} stopped`);

        res.json({
            success: true,
            message: "Bot stopped."
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: "Could not stop bot."
        });
    }
});

app.delete("/api/bots/:id", protect, async (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid bot ID."
        });
    }

    const client = runningBots.get(id);

    if (client) {
        client.destroy();
        runningBots.delete(id);
    }

    const result = db.prepare(
        "DELETE FROM bots WHERE id = ?"
    ).run(id);

    if (!result.changes) {
        return res.status(404).json({
            success: false,
            message: "Bot not found."
        });
    }

    log("BOT_DELETED", `Bot ${id} deleted`);

    res.json({
        success: true,
        message: "Bot deleted."
    });
});

app.get("/api/logs", requireLogin, (req, res) => {
    const logs = db.prepare(`
        SELECT id, type, message, created_at
        FROM logs
        ORDER BY id DESC
        LIMIT 100
    `).all();

    res.json({
        success: true,
        logs
    });
});

app.get("/api/settings", requireLogin, (req, res) => {
    const rows = db.prepare(
        "SELECT key, value FROM settings"
    ).all();

    const settings = {};

    for (const row of rows) {
        settings[row.key] = row.value;
    }

    res.json({
        success: true,
        settings
    });
});

app.put("/api/settings", protect, (req, res) => {
    const entries = Object.entries(req.body || {});

    if (entries.length > 30) {
        return res.status(400).json({
            success: false,
            message: "Too many settings."
        });
    }

    const save = db.prepare(`
        INSERT INTO settings (key, value)
        VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);

    const transaction = db.transaction((items) => {
        for (const [key, value] of items) {
            if (
                typeof key !== "string" ||
                key.length > 80 ||
                typeof value !== "string" ||
                value.length > 1000
            ) {
                throw new Error("Invalid setting.");
            }

            save.run(key, value);
        }
    });

    try {
        transaction(entries);
        log("SETTINGS_UPDATED", "Dashboard settings updated");

        res.json({
            success: true,
            message: "Settings saved."
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: error.message
        });
    }
});

app.use(express.static(PUBLIC_DIR));

app.get("/", (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "Route not found."
    });
});

app.use((error, req, res, next) => {
    console.error("Server error:", error);

    if (res.headersSent) {
        return next(error);
    }

    res.status(500).json({
        success: false,
        message: "Internal server error."
    });
});

async function shutdown() {
    console.log("Shutting down HUKUM DASHBOARD...");

    for (const client of runningBots.values()) {
        client.destroy();
    }

    runningBots.clear();
    db.close();

    server.close(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

server.listen(PORT, "0.0.0.0", () => {
    console.log(`HUKUM DASHBOARD running on port ${PORT}`);
});
