
require("dotenv").config();

const express = require("express");
const path = require("path");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const Database = require("better-sqlite3");

const {
  Client,
  GatewayIntentBits,
  ChannelType
} = require("discord.js");

const app = express();
const PORT = process.env.PORT || 3000;

// SECURITY
app.use(helmet());
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 150
}));

// DASHBOARD WEBSITE FIX
const publicDir = path.join(__dirname, "public");

app.use(express.static(publicDir));

app.get("/", (req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

// ENVIRONMENT
const JWT_SECRET = process.env.JWT_SECRET;
const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY;

if (
  !JWT_SECRET ||
  !ENCRYPTION_KEY ||
  !/^[a-f0-9]{64}$/i.test(ENCRYPTION_KEY)
) {
  throw new Error(
    "Set JWT_SECRET and 64-character hex ENCRYPTION_KEY"
  );
}

// DATABASE
const db = new Database("hukum.sqlite");

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','reseller','user')),
  active INTEGER DEFAULT 1,
  session_id TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  token TEXT NOT NULL,
  active INTEGER DEFAULT 1,
  FOREIGN KEY(owner_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id INTEGER,
  message TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

// ENCRYPTION
function encrypt(value) {
  const iv = crypto.randomBytes(12);

  const cipher = crypto.createCipheriv(
    "aes-256-gcm",
    Buffer.from(ENCRYPTION_KEY, "hex"),
    iv
  );

  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final()
  ]);

  return [
    iv.toString("hex"),
    cipher.getAuthTag().toString("hex"),
    encrypted.toString("hex")
  ].join(":");
}

function decrypt(value) {
  const [iv, tag, data] = value.split(":");

  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    Buffer.from(ENCRYPTION_KEY, "hex"),
    Buffer.from(iv, "hex")
  );

  decipher.setAuthTag(Buffer.from(tag, "hex"));

  return Buffer.concat([
    decipher.update(Buffer.from(data, "hex")),
    decipher.final()
  ]).toString("utf8");
}

// JWT
function signToken(user, sessionId) {
  return jwt.sign({
    id: user.id,
    username: user.username,
    role: user.role,
    sessionId
  }, JWT_SECRET, {
    expiresIn: "12h"
  });
}

// AUTHENTICATION
function auth(req, res, next) {
  try {
    const token = req.cookies.hukum ||
      req.headers.authorization?.replace(/^Bearer /, "");

    if (!token) {
      return res.status(401).json({
        error: "Login required"
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET);

    const user = db.prepare(
      "SELECT * FROM users WHERE id = ? AND active = 1"
    ).get(decoded.id);

    if (!user || user.session_id !== decoded.sessionId) {
      return res.status(401).json({
        error: "Session expired"
      });
    }

    req.user = user;
    next();

  } catch {
    res.status(401).json({
      error: "Invalid session"
    });
  }
}

// ROLE PERMISSIONS
function allow(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: "Permission denied"
      });
    }

    next();
  };
}

// INITIAL ADMIN
if (db.prepare("SELECT COUNT(*) AS n FROM users").get().n === 0) {
  if (!process.env.ADMIN_USERNAME ||
      !process.env.ADMIN_PASSWORD) {
    throw new Error(
      "Set ADMIN_USERNAME and ADMIN_PASSWORD first"
    );
  }

  const password = bcrypt.hashSync(
    process.env.ADMIN_PASSWORD,
    12
  );

  db.prepare(`
    INSERT INTO users (username, password, role)
    VALUES (?, ?, 'admin')
  `).run(process.env.ADMIN_USERNAME, password);
}

// LOGIN
app.post("/api/login", async (req, res) => {
  const { username, password } = req.body;

  if (typeof username !== "string" ||
      typeof password !== "string") {
    return res.status(400).json({
      error: "Invalid details"
    });
  }

  const user = db.prepare(
    "SELECT * FROM users WHERE username = ? AND active = 1"
  ).get(username);

  if (!user || !(await bcrypt.compare(password, user.password))) {
    return res.status(401).json({
      error: "Invalid login"
    });
  }

  const sessionId = crypto.randomUUID();

  db.prepare(
    "UPDATE users SET session_id = ? WHERE id = ?"
  ).run(sessionId, user.id);

  const token = signToken(user, sessionId);

  res.cookie("hukum", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: 12 * 60 * 60 * 1000
  });

  res.json({
    success: true,
    username: user.username,
    role: user.role
  });
});

// LOGOUT
app.post("/api/logout", auth, (req, res) => {
  db.prepare(
    "UPDATE users SET session_id = NULL WHERE id = ?"
  ).run(req.user.id);

  res.clearCookie("hukum");

  res.json({ success: true });
});

// CURRENT USER
app.get("/api/me", auth, (req, res) => {
  res.json({
    username: req.user.username,
    role: req.user.role
  });
});

// CREATE USER / RESELLER
app.post("/api/users", auth, allow("admin", "reseller"), async (req, res) => {
  const { username, password, role } = req.body;

  if (
    typeof username !== "string" ||
    !/^[a-zA-Z0-9_-]{3,30}$/.test(username) ||
    typeof password !== "string" ||
    password.length < 10 ||
    password.length > 128 ||
    !["user", "reseller"].includes(role)
  ) {
    return res.status(400).json({
      error: "Invalid user details"
    });
  }

  if (req.user.role === "reseller" && role !== "user") {
    return res.status(403).json({
      error: "Resellers can create users only"
    });
  }

  try {
    const hash = await bcrypt.hash(password, 12);

    db.prepare(`
      INSERT INTO users (username, password, role)
      VALUES (?, ?, ?)
    `).run(username, hash, role);

    res.json({ success: true });

  } catch {
    res.status(409).json({
      error: "Username already exists"
    });
  }
});

// USER LIST
app.get("/api/users", auth, allow("admin", "reseller"), (req, res) => {
  const users = req.user.role === "admin"
    ? db.prepare(
        "SELECT id, username, role, active FROM users"
      ).all()
    : db.prepare(
        "SELECT id, username, role, active FROM users WHERE role = 'user'"
      ).all();

  res.json(users);
});

// DISABLE USER
app.patch("/api/users/:id", auth, allow("admin"), (req, res) => {
  const id = Number(req.params.id);
  const active = req.body.active;

  if (!Number.isSafeInteger(id) ||
      typeof active !== "boolean") {
    return res.status(400).json({
      error: "Invalid request"
    });
  }

  db.prepare(`
    UPDATE users
    SET active = ?, session_id = NULL
    WHERE id = ?
  `).run(active ? 1 : 0, id);

  res.json({ success: true });
});

// ADD BOT
app.post("/api/bots", auth, allow("admin", "reseller", "user"), (req, res) => {
  const { name, token } = req.body;

  if (
    typeof name !== "string" ||
    name.length < 1 ||
    name.length > 60 ||
    typeof token !== "string" ||
    token.length < 30 ||
    token.length > 200
  ) {
    return res.status(400).json({
      error: "Invalid bot details"
    });
  }

  const result = db.prepare(`
    INSERT INTO bots (owner_id, name, token)
    VALUES (?, ?, ?)
  `).run(req.user.id, name, encrypt(token));

  res.json({
    success: true,
    botId: result.lastInsertRowid
  });
});

// BOT LIST
app.get("/api/bots", auth, (req, res) => {
  const bots = req.user.role === "admin"
    ? db.prepare(
        "SELECT id, owner_id, name, active FROM bots"
      ).all()
    : db.prepare(
        "SELECT id, name, active FROM bots WHERE owner_id = ?"
      ).all(req.user.id);

  res.json(bots);
});

// DISCORD BOT CONNECTIONS
const clients = new Map();

async function getBot(req, res, next) {
  const id = Number(req.params.id);

  const bot = db.prepare(
    "SELECT * FROM bots WHERE id = ? AND active = 1"
  ).get(id);

  if (!bot) {
    return res.status(404).json({
      error: "Bot not found"
    });
  }

  if (req.user.role !== "admin" &&
      bot.owner_id !== req.user.id) {
    return res.status(403).json({
      error: "Permission denied"
    });
  }

  let client = clients.get(id);

  if (!client) {
    client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildVoiceStates
      ]
    });

    try {
      await client.login(decrypt(bot.token));
      clients.set(id, client);

    } catch {
      client.destroy();

      return res.status(400).json({
        error: "Discord connection failed"
      });
    }
  }

  req.discordBot = client;
  next();
}

// CONNECT BOT
app.post("/api/bots/:id/connect", auth, getBot, (req, res) => {
  res.json({
    success: true,
    bot: req.discordBot.user.username
  });
});

// GUILD LIST
app.get("/api/bots/:id/guilds", auth, getBot, (req, res) => {
  res.json(
    req.discordBot.guilds.cache.map(g => ({
      id: g.id,
      name: g.name,
      memberCount: g.memberCount
    }))
  );
});

// VOICE CHANNEL LIST
app.get(
  "/api/bots/:id/guilds/:guildId/voice",
  auth,
  getBot,
  (req, res) => {
    const guild = req.discordBot.guilds.cache.get(
      req.params.guildId
    );

    if (!guild) {
      return res.status(404).json({
        error: "Guild not found"
      });
    }

    const channels = guild.channels.cache
      .filter(c => c.type === ChannelType.GuildVoice)
      .map(c => ({
        id: c.id,
        name: c.name
      }));

    res.json(channels);
  }
);

// ANNOUNCEMENT
app.post("/api/bots/:id/announce", auth, getBot, async (req, res) => {
  const { guildId, channelId, message } = req.body;

  if (
    typeof message !== "string" ||
    message.length < 1 ||
    message.length > 2000
  ) {
    return res.status(400).json({
      error: "Invalid message"
    });
  }

  const guild = req.discordBot.guilds.cache.get(guildId);

  if (!guild) {
    return res.status(404).json({
      error: "Guild not found"
    });
  }

  const channel = guild.channels.cache.get(channelId);

  if (
    !channel ||
    !channel.isTextBased() ||
    !channel.permissionsFor(req.discordBot.user)?.has("SendMessages")
  ) {
    return res.status(403).json({
      error: "Channel unavailable"
    });
  }

  await channel.send({
    content: message,
    allowedMentions: { parse: [] }
  });

  res.json({ success: true });
});

// DELETE BOT
app.delete("/api/bots/:id", auth, (req, res) => {
  const id = Number(req.params.id);

  const bot = db.prepare(
    "SELECT * FROM bots WHERE id = ?"
  ).get(id);

  if (!bot) {
    return res.status(404).json({
      error: "Bot not found"
    });
  }

  if (req.user.role !== "admin" &&
      bot.owner_id !== req.user.id) {
    return res.status(403).json({
      error: "Permission denied"
    });
  }

  const client = clients.get(id);

  if (client) {
    client.destroy();
    clients.delete(id);
  }

  db.prepare(
    "DELETE FROM bots WHERE id = ?"
  ).run(id);

  res.json({ success: true });
});

// ANNOUNCEMENT HISTORY
app.post("/api/announcements", auth, (req, res) => {
  const { message } = req.body;

  if (
    typeof message !== "string" ||
    message.length < 1 ||
    message.length > 2000
  ) {
    return res.status(400).json({
      error: "Invalid message"
    });
  }

  db.prepare(`
    INSERT INTO announcements (author_id, message)
    VALUES (?, ?)
  `).run(req.user.id, message);

  res.json({ success: true });
});

// ANNOUNCEMENT LIST
app.get("/api/announcements", auth, (req, res) => {
  res.json(
    db.prepare(`
      SELECT id, message, created_at
      FROM announcements
      ORDER BY id DESC
      LIMIT 50
    `).all()
  );
});

// API HEALTH
app.get("/api/health", (req, res) => {
  res.json({
    status: "online",
    name: "HUKUM DASHBOARD"
  });
});

// SERVER HEALTH
app.get("/healthz", (req, res) => {
  res.status(200).send("OK");
});

// ERROR HANDLER
app.use((err, req, res, next) => {
  console.error("Request failed:", err.message);

  res.status(500).json({
    error: "Internal server error"
  });
});

// START SERVER
app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `HUKUM DASHBOARD running on port ${PORT}`
  );
});
