
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const { Client, GatewayIntentBits, ActivityType } = require("discord.js");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const fs = require("fs");
require("dotenv").config();

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 9000;
const APP_SECRET = process.env.APP_SECRET;
const ADMIN_USER = process.env.ADMIN_USER;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const DATABASE_URL = process.env.DATABASE_URL || "./data/hukum.db";

if (!APP_SECRET || APP_SECRET.length < 32) {
  throw new Error("APP_SECRET must contain at least 32 characters");
}

if (!ADMIN_USER || !ADMIN_PASSWORD) {
  throw new Error("ADMIN_USER and ADMIN_PASSWORD are required");
}

// Render reverse proxy support
app.set("trust proxy", 1);

const dbPath = DATABASE_URL.startsWith("postgres")
  ? null
  : path.resolve(DATABASE_URL);

if (!dbPath) {
  throw new Error("This build uses SQLite. Set DATABASE_URL to a SQLite file path.");
}

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','reseller','user')),
  created_by INTEGER,
  token_limit INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  expiry TEXT,
  features TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  owner_id INTEGER NOT NULL,
  encrypted_token TEXT NOT NULL,
  iv TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'offline',
  held INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(owner_id) REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  action TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

const defaults = {
  max_tokens: "100",
  announcement_max_count: "5",
  announcement_min_delay: "30"
};

for (const [key, value] of Object.entries(defaults)) {
  db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)")
    .run(key, value);
}

const encryptionKey = crypto
  .createHash("sha256")
  .update(APP_SECRET)
  .digest();

function encryptToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);

  const encrypted = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final()
  ]);

  return {
    encrypted: encrypted.toString("hex"),
    iv: iv.toString("hex"),
    authTag: cipher.getAuthTag().toString("hex")
  };
}

function decryptToken(record) {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    encryptionKey,
    Buffer.from(record.iv, "hex")
  );

  decipher.setAuthTag(Buffer.from(record.auth_tag, "hex"));

  return Buffer.concat([
    decipher.update(Buffer.from(record.encrypted_token, "hex")),
    decipher.final()
  ]).toString("utf8");
}

const featureNames = [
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

function logAction(actorId, action, details = "") {
  db.prepare(`
    INSERT INTO activity_logs(actor_id,action,details)
    VALUES(?,?,?)
  `).run(actorId || null, action, String(details).slice(0, 500));

  io.emit("activity", {
    action,
    createdAt: new Date().toISOString()
  });
}

const adminPasswordHash = bcrypt.hashSync(ADMIN_PASSWORD, 12);

let adminAccount = db.prepare(
  "SELECT * FROM accounts WHERE username=?"
).get(ADMIN_USER);

if (!adminAccount) {
  db.prepare(`
    INSERT INTO accounts(username,password,role,token_limit,features)
    VALUES(?,?,?,?,?)
  `).run(
    ADMIN_USER,
    adminPasswordHash,
    "admin",
    100,
    JSON.stringify(
      Object.fromEntries(featureNames.map(f => [f, true]))
    )
  );
}

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      connectSrc: ["'self'", "ws:", "wss:"],
      imgSrc: ["'self'", "data:"]
    }
  }
}));

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));

app.use(session({
  name: "hukum.sid",
  store: new SQLiteStore({
    db: "sessions.sqlite",
    dir: path.dirname(dbPath)
  }),
  secret: APP_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: 8 * 60 * 60 * 1000
  }
}));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many login attempts."
  }
});

function getAccount(req) {
  if (!req.session.accountId) return null;

  return db.prepare(
    "SELECT * FROM accounts WHERE id=?"
  ).get(req.session.accountId);
}

function requireAuth(req, res, next) {
  const account = getAccount(req);

  if (!account) {
    return res.status(401).json({
      success: false,
      message: "Please login."
    });
  }

  if (account.status !== "active") {
    req.session.destroy(() => {});

    return res.status(403).json({
      success: false,
      message: "Account is on hold or inactive."
    });
  }

  if (account.expiry && new Date(account.expiry) < new Date()) {
    return res.status(403).json({
      success: false,
      message: "Account expired."
    });
  }

  req.account = account;
  next();
}

function requireAdmin(req, res, next) {
  if (req.account.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Super Admin access required."
    });
  }

  next();
}

function hasFeature(req, feature) {
  if (req.account.role === "admin") return true;

  let features = {};

  try {
    features = JSON.parse(req.account.features || "{}");
  } catch {}

  return features[feature] === true;
}

function requireFeature(feature) {
  return (req, res, next) => {
    if (!hasFeature(req, feature)) {
      return res.status(403).json({
        success: false,
        message: "This feature is disabled for your account."
      });
    }

    next();
  };
}

function csrf(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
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
      message: "Invalid security token. Refresh the page."
    });
  }

  next();
}

// Health check
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    service: "HUKUM DASHBOARD",
    status: "online"
  });
});

app.get("/api/csrf", (req, res) => {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  }

  res.json({ csrfToken: req.session.csrfToken });
});

// Login
app.post("/api/login", loginLimiter, (req, res, next) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");

  if (!username || !password) {
    return res.status(400).json({
      success: false,
      status: "incorrect",
      message: "Username and password are required."
    });
  }

  const account = db.prepare(
    "SELECT * FROM accounts WHERE username=?"
  ).get(username);

  const valid = account
    ? bcrypt.compareSync(password, account.password)
    : bcrypt.compareSync(
        password,
        bcrypt.hashSync(crypto.randomBytes(32).toString("hex"), 12)
      );

  if (!account || !valid || account.status !== "active") {
    return res.status(401).json({
      success: false,
      status: "incorrect",
      message: "Incorrect username or password."
    });
  }

  if (account.expiry && new Date(account.expiry) < new Date()) {
    return res.status(403).json({
      success: false,
      status: "incorrect",
      message: "Your account has expired."
    });
  }

  req.session.regenerate(err => {
    if (err) return next(err);

    req.session.accountId = account.id;
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");

    logAction(account.id, "LOGIN");

    res.json({
      success: true,
      status: "correct",
      message: "Login successful!",
      csrfToken: req.session.csrfToken,
      account: {
        id: account.id,
        username: account.username,
        role: account.role
      }
    });
  });
});

// API CSRF protection
app.use("/api", (req, res, next) => {
  if (req.path === "/login" || req.path === "/csrf") {
    return next();
  }

  csrf(req, res, next);
});

app.post("/api/logout", requireAuth, (req, res) => {
  logAction(req.account.id, "LOGOUT");

  req.session.destroy(() => {
    res.clearCookie("hukum.sid");

    res.json({
      success: true,
      message: "Logged out."
    });
  });
});

app.get("/api/me", requireAuth, (req, res) => {
  const a = req.account;

  res.json({
    success: true,
    account: {
      id: a.id,
      username: a.username,
      role: a.role,
      status: a.status,
      tokenLimit: a.token_limit,
      expiry: a.expiry,
      features: JSON.parse(a.features || "{}")
    }
  });
});

app.get("/api/overview", requireAuth, (req, res) => {
  const isAdmin = req.account.role === "admin";

  const accounts = isAdmin
    ? db.prepare("SELECT * FROM accounts").all()
    : req.account.role === "reseller"
      ? db.prepare(
          "SELECT * FROM accounts WHERE created_by=?"
        ).all(req.account.id)
      : [req.account];

  const ids = accounts.map(a => a.id);

  const bots = ids.length
    ? db.prepare(
        `SELECT * FROM bots WHERE owner_id IN (${ids.map(() => "?").join(",")})`
      ).all(...ids)
    : [];

  res.json({
    success: true,
    stats: {
      totalAccounts: accounts.length,
      admins: accounts.filter(a => a.role === "admin").length,
      resellers: accounts.filter(a => a.role === "reseller").length,
      users: accounts.filter(a => a.role === "user").length,
      totalBots: bots.length,
      onlineBots: bots.filter(b => b.status === "online").length,
      offlineBots: bots.filter(b => b.status !== "online").length,
      heldAccounts: accounts.filter(a => a.status !== "active").length,
      heldBots: bots.filter(b => b.held).length,
      tokenCapacity: accounts.reduce((n, a) => n + a.token_limit, 0),
      usedTokens: bots.length
    }
  });
});

// Accounts
app.get("/api/accounts", requireAuth, (req, res) => {
  let rows;

  if (req.account.role === "admin") {
    rows = db.prepare(
      "SELECT * FROM accounts ORDER BY id DESC"
    ).all();
  } else if (req.account.role === "reseller") {
    rows = db.prepare(
      "SELECT * FROM accounts WHERE created_by=? ORDER BY id DESC"
    ).all(req.account.id);
  } else {
    rows = [req.account];
  }

  res.json({
    success: true,
    accounts: rows.map(a => ({
      id: a.id,
      username: a.username,
      role: a.role,
      createdBy: a.created_by,
      createdAt: a.created_at,
      tokenLimit: a.token_limit,
      usedTokens: db.prepare(
        "SELECT COUNT(*) AS count FROM bots WHERE owner_id=?"
      ).get(a.id).count,
      status: a.status,
      expiry: a.expiry,
      features: JSON.parse(a.features || "{}")
    }))
  });
});

app.post("/api/accounts", requireAuth, (req, res) => {
  const { username, password, role, tokenLimit, expiry } = req.body;

  if (!["admin", "reseller", "user"].includes(role)) {
    return res.status(400).json({
      success: false,
      message: "Invalid role."
    });
  }

  if (
    req.account.role !== "admin" &&
    !(req.account.role === "reseller" && role === "user")
  ) {
    return res.status(403).json({
      success: false,
      message: "Not authorized."
    });
  }

  if (
    typeof username !== "string" ||
    !/^[a-zA-Z0-9_-]{3,32}$/.test(username) ||
    typeof password !== "string" ||
    password.length < 10 ||
    password.length > 128
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid username or password. Password needs at least 10 characters."
    });
  }

  const limit = Number(tokenLimit ?? 0);

  if (!Number.isInteger(limit) || limit < 0 || limit > 100) {
    return res.status(400).json({
      success: false,
      message: "Token limit must be between 0 and 100."
    });
  }

  if (req.account.role === "reseller" && limit > req.account.token_limit) {
    return res.status(403).json({
      success: false,
      message: "Assigned token limit exceeded."
    });
  }

  try {
    const result = db.prepare(`
      INSERT INTO accounts(username,password,role,created_by,token_limit,expiry,features)
      VALUES(?,?,?,?,?,?,?)
    `).run(
      username,
      bcrypt.hashSync(password, 12),
      role,
      req.account.id,
      req.account.role === "admin" ? limit : 0,
      expiry || null,
      "{}"
    );

    logAction(req.account.id, "ACCOUNT_CREATED", username);

    res.json({
      success: true,
      id: result.lastInsertRowid
    });
  } catch {
    res.status(409).json({
      success: false,
      message: "Username already exists."
    });
  }
});

app.patch("/api/accounts/:id", requireAuth, (req, res) => {
  const id = Number(req.params.id);

  const target = db.prepare(
    "SELECT * FROM accounts WHERE id=?"
  ).get(id);

  if (!target) {
    return res.status(404).json({ success: false });
  }

  if (
    req.account.role !== "admin" &&
    !(req.account.role === "reseller" &&
      target.created_by === req.account.id &&
      target.role === "user")
  ) {
    return res.status(403).json({ success: false });
  }

  const updates = [];
  const values = [];

  if (req.account.role === "admin" && req.body.status !== undefined) {
    if (!["active", "hold"].includes(req.body.status)) {
      return res.status(400).json({ success: false });
    }

    updates.push("status=?");
    values.push(req.body.status);
  }

  if (req.account.role === "admin" && req.body.tokenLimit !== undefined) {
    const limit = Number(req.body.tokenLimit);

    const used = db.prepare(
      "SELECT COUNT(*) AS count FROM bots WHERE owner_id=?"
    ).get(id).count;

    if (!Number.isInteger(limit) || limit < used || limit > 100) {
      return res.status(400).json({
        success: false,
        message: "Limit must be between used tokens and 100."
      });
    }

    updates.push("token_limit=?");
    values.push(limit);
  }

  if (req.body.expiry !== undefined && req.account.role === "admin") {
    updates.push("expiry=?");
    values.push(req.body.expiry || null);
  }

  if (req.body.password !== undefined && req.account.role === "admin") {
    if (
      typeof req.body.password !== "string" ||
      req.body.password.length < 10 ||
      req.body.password.length > 128
    ) {
      return res.status(400).json({ success: false });
    }

    updates.push("password=?");
    values.push(bcrypt.hashSync(req.body.password, 12));
  }

  if (!updates.length) {
    return res.status(400).json({
      success: false,
      message: "No valid changes."
    });
  }

  values.push(id);

  db.prepare(
    `UPDATE accounts SET ${updates.join(",")} WHERE id=?`
  ).run(...values);

  logAction(req.account.id, "ACCOUNT_UPDATED", target.username);

  res.json({ success: true });
});

app.delete("/api/accounts/:id", requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);

  if (id === req.account.id) {
    return res.status(400).json({
      success: false,
      message: "You cannot delete your own admin account."
    });
  }

  const target = db.prepare(
    "SELECT username FROM accounts WHERE id=?"
  ).get(id);

  if (!target) {
    return res.status(404).json({ success: false });
  }

  const remove = db.transaction(() => {
    const bots = db.prepare(
      "SELECT id FROM bots WHERE owner_id=?"
    ).all(id);

    for (const bot of bots) stopBot(bot.id);

    db.prepare("DELETE FROM bots WHERE owner_id=?").run(id);
    db.prepare("DELETE FROM accounts WHERE id=?").run(id);
  });

  remove();

  logAction(req.account.id, "ACCOUNT_DELETED", target.username);

  res.json({ success: true });
});

app.put("/api/accounts/:id/features", requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);

  const target = db.prepare(
    "SELECT * FROM accounts WHERE id=?"
  ).get(id);

  if (!target) {
    return res.status(404).json({ success: false });
  }

  const supplied = req.body.features;

  if (!supplied || typeof supplied !== "object" || Array.isArray(supplied)) {
    return res.status(400).json({ success: false });
  }

  const features = {};

  for (const feature of featureNames) {
    features[feature] = supplied[feature] === true;
  }

  db.prepare("UPDATE accounts SET features=? WHERE id=?")
    .run(JSON.stringify(features), id);

  logAction(req.account.id, "PERMISSIONS_CHANGED", target.username);

  res.json({ success: true, features });
});

// Discord bot manager
const botClients = new Map();

function getBotAccess(req, id) {
  const bot = db.prepare(
    "SELECT * FROM bots WHERE id=?"
  ).get(id);

  if (!bot) return null;

  if (
    req.account.role !== "admin" &&
    bot.owner_id !== req.account.id &&
    !(
      req.account.role === "reseller" &&
      db.prepare("SELECT created_by FROM accounts WHERE id=?")
        .get(bot.owner_id)?.created_by === req.account.id
    )
  ) {
    return null;
  }

  return bot;
}

function botResponse(bot) {
  return {
    id: bot.id,
    name: bot.name,
    ownerId: bot.owner_id,
    status: botClients.has(bot.id) ? "online" : bot.status,
    held: Boolean(bot.held),
    createdAt: bot.created_at
  };
}

app.get("/api/bots", requireAuth, requireFeature("botManager"), (req, res) => {
  let bots;

  if (req.account.role === "admin") {
    bots = db.prepare(
      "SELECT * FROM bots ORDER BY id DESC"
    ).all();
  } else if (req.account.role === "reseller") {
    bots = db.prepare(`
      SELECT b.* FROM bots b
      JOIN accounts a ON a.id=b.owner_id
      WHERE b.owner_id=? OR a.created_by=?
      ORDER BY b.id DESC
    `).all(req.account.id, req.account.id);
  } else {
    bots = db.prepare(
      "SELECT * FROM bots WHERE owner_id=? ORDER BY id DESC"
    ).all(req.account.id);
  }

  res.json({
    success: true,
    bots: bots.map(botResponse)
  });
});

app.post("/api/bots", requireAuth, requireFeature("tokenManager"), async (req, res) => {
  const name = String(req.body.name || "").trim();
  const token = String(req.body.token || "").trim();

  if (!name || name.length > 50 || !token || token.length > 500) {
    return res.status(400).json({
      success: false,
      message: "Invalid bot details."
    });
  }

  const ownerId = req.account.id;

  const usage = db.prepare(
    "SELECT COUNT(*) AS count FROM bots WHERE owner_id=?"
  ).get(ownerId).count;

  if (usage >= req.account.token_limit || usage >= 100) {
    return res.status(403).json({
      success: false,
      message: "Your token limit has been reached."
    });
  }

  const encrypted = encryptToken(token);

  try {
    const result = db.prepare(`
      INSERT INTO bots(name,owner_id,encrypted_token,iv,auth_tag)
      VALUES(?,?,?,?,?)
    `).run(
      name,
      ownerId,
      encrypted.encrypted,
      encrypted.iv,
      encrypted.authTag
    );

    logAction(ownerId, "TOKEN_ADDED", name);

    res.json({
      success: true,
      id: result.lastInsertRowid,
      message: "Bot saved securely."
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Could not save bot."
    });
  }
});

app.patch("/api/bots/:id", requireAuth, requireFeature("botManager"), (req, res) => {
  const id = Number(req.params.id);
  const bot = getBotAccess(req, id);

  if (!bot) {
    return res.status(404).json({ success: false });
  }

  if (req.body.name !== undefined) {
    const name = String(req.body.name).trim();

    if (!name || name.length > 50) {
      return res.status(400).json({ success: false });
    }

    db.prepare("UPDATE bots SET name=? WHERE id=?").run(name, id);
  }

  if (req.account.role === "admin" && req.body.held !== undefined) {
    db.prepare("UPDATE bots SET held=? WHERE id=?")
      .run(req.body.held ? 1 : 0, id);

    if (req.body.held) stopBot(id);

    logAction(
      req.account.id,
      req.body.held ? "BOT_HELD" : "BOT_ACTIVATED",
      bot.name
    );
  }

  res.json({ success: true });
});

async function startBot(id) {
  if (botClients.has(id)) return;

  const bot = db.prepare(
    "SELECT * FROM bots WHERE id=?"
  ).get(id);

  if (!bot || bot.held) {
    throw new Error("Bot is held or missing.");
  }

  const token = decryptToken(bot);

  const client = new Client({
    intents: [GatewayIntentBits.Guilds]
  });

  botClients.set(id, client);

  client.once("ready", () => {
    db.prepare(
      "UPDATE bots SET status='online' WHERE id=?"
    ).run(id);

    io.emit("bot-status", { id, status: "online" });
  });

  client.on("error", error => {
    console.error("Discord bot error:", error.message);
  });

  try {
    await client.login(token);
  } catch (error) {
    botClients.delete(id);
    client.destroy();

    db.prepare(
      "UPDATE bots SET status='offline' WHERE id=?"
    ).run(id);

    throw new Error("Discord bot authentication failed.");
  }
}

function stopBot(id) {
  const client = botClients.get(id);

  if (client) {
    client.destroy();
    botClients.delete(id);
  }

  db.prepare(
    "UPDATE bots SET status='offline' WHERE id=?"
  ).run(id);

  io.emit("bot-status", { id, status: "offline" });
}

app.post("/api/bots/:id/start", requireAuth, requireFeature("botManager"), async (req, res) => {
  const id = Number(req.params.id);
  const bot = getBotAccess(req, id);

  if (!bot) {
    return res.status(404).json({ success: false });
  }

  if (bot.held) {
    return res.status(403).json({
      success: false,
      message: "Bot is held."
    });
  }

  try {
    await startBot(id);

    logAction(req.account.id, "BOT_STARTED", bot.name);

    res.json({ success: true });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
});

app.post("/api/bots/:id/stop", requireAuth, requireFeature("botManager"), (req, res) => {
  const id = Number(req.params.id);
  const bot = getBotAccess(req, id);

  if (!bot) {
    return res.status(404).json({ success: false });
  }

  stopBot(id);

  logAction(req.account.id, "BOT_STOPPED", bot.name);

  res.json({ success: true });
});

app.delete("/api/bots/:id", requireAuth, requireFeature("botManager"), (req, res) => {
  const id = Number(req.params.id);
  const bot = getBotAccess(req, id);

  if (!bot) {
    return res.status(404).json({ success: false });
  }

  stopBot(id);

  db.prepare("DELETE FROM bots WHERE id=?").run(id);

  logAction(req.account.id, "BOT_DELETED", bot.name);

  res.json({ success: true });
});

app.post("/api/bots/:id/activity", requireAuth, requireFeature("botManager"), (req, res) => {
  const id = Number(req.params.id);
  const bot = getBotAccess(req, id);

  if (!bot) {
    return res.status(404).json({ success: false });
  }

  const client = botClients.get(id);

  if (!client || !client.user) {
    return res.status(400).json({
      success: false,
      message: "Bot is offline."
    });
  }

  const text = String(req.body.text || "").trim();

  if (!text || text.length > 128) {
    return res.status(400).json({ success: false });
  }

  client.user.setActivity(text, {
    type: ActivityType.Playing
  });

  res.json({ success: true });
});

// Activity logs
app.get("/api/logs", requireAuth, requireAdmin, (req, res) => {
  const logs = db.prepare(`
    SELECT l.*, a.username
    FROM activity_logs l
    LEFT JOIN accounts a ON a.id=l.actor_id
    ORDER BY l.id DESC LIMIT 300
  `).all();

  res.json({ success: true, logs });
});

// Settings
app.get("/api/settings", requireAuth, requireAdmin, (req, res) => {
  const rows = db.prepare("SELECT * FROM settings").all();

  res.json({
    success: true,
    settings: Object.fromEntries(
      rows.map(r => [r.key, r.value])
    )
  });
});

app.put("/api/settings", requireAuth, requireAdmin, (req, res) => {
  const allowed = [
    "announcement_max_count",
    "announcement_min_delay"
  ];

  for (const key of allowed) {
    if (req.body[key] !== undefined) {
      const value = Number(req.body[key]);

      if (!Number.isInteger(value) || value < 1 || value > 1000) {
        return res.status(400).json({ success: false });
      }

      db.prepare(
        "UPDATE settings SET value=? WHERE key=?"
      ).run(String(value), key);
    }
  }

  logAction(req.account.id, "SETTINGS_UPDATED");

  res.json({ success: true });
});

// Audio upload
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024
  },
  fileFilter: (req, file, cb) => {
    const allowed = [
      "audio/mpeg",
      "audio/wav",
      "audio/ogg"
    ];

    cb(null, allowed.includes(file.mimetype));
  }
});

app.post(
  "/api/audio/upload",
  requireAuth,
  requireFeature("audioUpload"),
  upload.single("audio"),
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Valid audio file required."
      });
    }

    res.json({
      success: true,
      message: "Audio received. Playback integration is not enabled in this build."
    });
  }
);

// Unknown API routes return JSON, not the frontend
app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found."
  });
});

// Static frontend
app.use(express.static(path.join(__dirname, "public")));

// Express 5 compatible SPA fallback
app.get("/{*splat}", (req, res) => {
  res.sendFile(
    path.join(__dirname, "public", "index.html"),
    error => {
      if (error && !res.headersSent) {
        res.status(404).send("Frontend index.html not found.");
      }
    }
  );
});

// Error handler
app.use((error, req, res, next) => {
  console.error("Server error:", error.message);

  if (res.headersSent) {
    return next(error);
  }

  res.status(error.status || 500).json({
    success: false,
    message: error.status === 413
      ? "Uploaded file is too large."
      : "Internal server error."
  });
});

// Socket.IO
io.on("connection", socket => {
  socket.emit("connected", {
    status: "connected"
  });
});

// Start server
server.listen(PORT, "0.0.0.0", () => {
  console.log("----------------------------------");
  console.log(" BIG DADDY SYSTEM");
  console.log(" HUKUM DASHBOARD");
  console.log("----------------------------------");
  console.log(`Server running on port ${PORT}`);
  console.log("Express 5 routing enabled");
  console.log("API health: /api/health");
});
