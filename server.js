"use strict";

require("dotenv").config();

const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const csrf = require("csurf");

const app = express();

const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || "development";

const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;
const REDIRECT_URI = process.env.DISCORD_REDIRECT_URI;
const SESSION_SECRET = process.env.SESSION_SECRET;

const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");

if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
    console.error("ERROR: SESSION_SECRET must be at least 32 characters.");
    process.exit(1);
}

if (!CLIENT_ID || !CLIENT_SECRET || !REDIRECT_URI) {
    console.error(
        "ERROR: Set DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET and DISCORD_REDIRECT_URI."
    );
    process.exit(1);
}

fs.mkdirSync(DATA_DIR, { recursive: true });

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(
    helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", "data:", "https://cdn.discordapp.com"],
                connectSrc: [
                    "'self'",
                    "https://discord.com",
                    "https://cdn.discordapp.com"
                ],
                fontSrc: ["'self'", "data:"],
                objectSrc: ["'none'"],
                frameAncestors: ["'none'"]
            }
        }
    })
);

app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "50kb" }));

app.use(
    session({
        name: "hukum.sid",
        store: new SQLiteStore({
            db: "sessions.sqlite",
            dir: DATA_DIR,
            table: "sessions"
        }),
        secret: SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        rolling: true,
        cookie: {
            httpOnly: true,
            secure: NODE_ENV === "production",
            sameSite: "lax",
            maxAge: 7 * 24 * 60 * 60 * 1000
        }
    })
);

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        success: false,
        error: "Too many login attempts. Please try again later."
    }
});

const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 100,
    standardHeaders: "draft-7",
    legacyHeaders: false
});

app.use("/api", apiLimiter);

const csrfProtection = csrf({
    cookie: false
});

function requireLogin(req, res, next) {
    if (!req.session || !req.session.user) {
        return res.status(401).json({
            success: false,
            error: "Please login first."
        });
    }

    next();
}

function safeUser(user) {
    if (!user) return null;

    return {
        id: user.id,
        username: user.username,
        global_name: user.global_name || null,
        avatar: user.avatar || null,
        discriminator: user.discriminator || "0"
    };
}

function discordAvatar(user) {
    if (!user || !user.id) return null;

    if (user.avatar) {
        const extension = user.avatar.startsWith("a_") ? "gif" : "png";

        return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${extension}?size=256`;
    }

    const defaultAvatar = Number(user.discriminator || 0) % 5;

    return `https://cdn.discordapp.com/embed/avatars/${defaultAvatar}.png`;
}

async function exchangeCode(code) {
    const body = new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI
    });

    const response = await fetch("https://discord.com/api/v10/oauth2/token", {
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded"
        },
        body
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error("Discord token exchange failed.");
    }

    return data;
}

async function discordRequest(endpoint, accessToken) {
    const response = await fetch(
        `https://discord.com/api/v10${endpoint}`,
        {
            headers: {
                Authorization: `Bearer ${accessToken}`
            }
        }
    );

    const data = await response.json();

    if (!response.ok) {
        throw new Error("Discord API request failed.");
    }

    return data;
}

/* ------------------------------
   HEALTH CHECK
-------------------------------- */

app.get("/health", (req, res) => {
    res.json({
        success: true,
        name: "HUKUM DASHBOARD",
        brand: "BIG DADDY SYSTEM",
        status: "online"
    });
});

/* ------------------------------
   CSRF TOKEN
-------------------------------- */

app.get("/api/csrf-token", csrfProtection, (req, res) => {
    res.json({
        success: true,
        csrfToken: req.csrfToken()
    });
});

/* ------------------------------
   DISCORD LOGIN
-------------------------------- */

app.get("/auth/discord", loginLimiter, (req, res) => {
    const state = crypto.randomBytes(32).toString("hex");

    req.session.oauthState = state;

    req.session.save((error) => {
        if (error) {
            console.error("Session save error:", error);
            return res.status(500).send("Unable to start login.");
        }

        const params = new URLSearchParams({
            client_id: CLIENT_ID,
            redirect_uri: REDIRECT_URI,
            response_type: "code",
            scope: "identify guilds",
            state
        });

        res.redirect(
            `https://discord.com/oauth2/authorize?${params.toString()}`
        );
    });
});

/* ------------------------------
   DISCORD CALLBACK
-------------------------------- */

app.get("/auth/discord/callback", loginLimiter, async (req, res) => {
    try {
        const { code, state, error } = req.query;

        if (error) {
            return res.redirect("/?login=cancelled");
        }

        if (
            !code ||
            !state ||
            !req.session.oauthState ||
            state !== req.session.oauthState
        ) {
            return res.status(400).send("Invalid OAuth state. Please login again.");
        }

        delete req.session.oauthState;

        const tokenData = await exchangeCode(code);

        const discordUser = await discordRequest(
            "/users/@me",
            tokenData.access_token
        );

        const guilds = await discordRequest(
            "/users/@me/guilds",
            tokenData.access_token
        );

        const user = {
            id: discordUser.id,
            username: discordUser.username,
            global_name: discordUser.global_name || null,
            discriminator: discordUser.discriminator || "0",
            avatar: discordUser.avatar || null
        };

        await new Promise((resolve, reject) => {
            req.session.regenerate((err) => {
                if (err) return reject(err);
                resolve();
            });
        });

        req.session.user = user;
        req.session.accessToken = tokenData.access_token;
        req.session.guilds = Array.isArray(guilds) ? guilds : [];

        req.session.save((error) => {
            if (error) {
                console.error("Login session save error:", error);
                return res.status(500).send("Unable to save login session.");
            }

            res.redirect("/dashboard");
        });
    } catch (error) {
        console.error("Discord login error:", error.message);
        res.redirect("/?login=failed");
    }
});

/* ------------------------------
   CURRENT USER
-------------------------------- */

app.get("/api/me", requireLogin, (req, res) => {
    res.json({
        success: true,
        user: {
            ...safeUser(req.session.user),
            avatarUrl: discordAvatar(req.session.user)
        }
    });
});

/* ------------------------------
   DASHBOARD DATA
-------------------------------- */

app.get("/api/dashboard", requireLogin, (req, res) => {
    const guilds = Array.isArray(req.session.guilds)
        ? req.session.guilds
        : [];

    const manageableGuilds = guilds.filter((guild) => {
        const permissions = BigInt(guild.permissions || "0");

        const ADMINISTRATOR = 0x8n;
        const MANAGE_GUILD = 0x20n;

        return (
            (permissions & ADMINISTRATOR) === ADMINISTRATOR ||
            (permissions & MANAGE_GUILD) === MANAGE_GUILD
        );
    });

    res.json({
        success: true,
        user: safeUser(req.session.user),
        stats: {
            servers: guilds.length,
            manageableServers: manageableGuilds.length
        },
        servers: manageableGuilds.map((guild) => ({
            id: guild.id,
            name: guild.name,
            icon: guild.icon
                ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=128`
                : null,
            owner: Boolean(guild.owner),
            permissions: guild.permissions
        }))
    });
});

/* ------------------------------
   SERVER DETAILS
-------------------------------- */

app.get("/api/servers/:id", requireLogin, (req, res) => {
    const guilds = Array.isArray(req.session.guilds)
        ? req.session.guilds
        : [];

    const guild = guilds.find((item) => item.id === req.params.id);

    if (!guild) {
        return res.status(404).json({
            success: false,
            error: "Server not found or you do not have access."
        });
    }

    res.json({
        success: true,
        server: {
            id: guild.id,
            name: guild.name,
            icon: guild.icon
                ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=128`
                : null,
            owner: Boolean(guild.owner),
            permissions: guild.permissions
        }
    });
});

/* ------------------------------
   LOGOUT
-------------------------------- */

app.post("/api/logout", requireLogin, csrfProtection, (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            console.error("Logout error:", error);

            return res.status(500).json({
                success: false,
                error: "Unable to logout."
            });
        }

        res.clearCookie("hukum.sid", {
            httpOnly: true,
            secure: NODE_ENV === "production",
            sameSite: "lax"
        });

        res.json({
            success: true,
            message: "Logged out successfully."
        });
    });
});

/* ------------------------------
   STATIC WEBSITE
-------------------------------- */

if (!fs.existsSync(PUBLIC_DIR)) {
    fs.mkdirSync(PUBLIC_DIR, { recursive: true });
}

app.use(express.static(PUBLIC_DIR));

app.get("/dashboard", (req, res) => {
    if (!req.session.user) {
        return res.redirect("/");
    }

    res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

/* ------------------------------
   UNKNOWN API ROUTES
-------------------------------- */

app.use("/api", (req, res) => {
    res.status(404).json({
        success: false,
        error: "API route not found."
    });
});

/* ------------------------------
   ERROR HANDLER
-------------------------------- */

app.use((err, req, res, next) => {
    console.error("Server error:", err.message);

    if (err.code === "EBADCSRFTOKEN") {
        return res.status(403).json({
            success: false,
            error: "Invalid security token. Refresh the page and try again."
        });
    }

    res.status(500).json({
        success: false,
        error: "Internal server error."
    });
});

/* ------------------------------
   START SERVER
-------------------------------- */

app.listen(PORT, () => {
    console.log("----------------------------------");
    console.log(" HUKUM DASHBOARD");
    console.log(" BIG DADDY SYSTEM");
    console.log("----------------------------------");
    console.log(`Server running on port ${PORT}`);
    console.log(`Environment: ${NODE_ENV}`);
});
