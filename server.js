
require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const {
  Client,
  GatewayIntentBits,
  ChannelType
} = require("discord.js");

const {
  joinVoiceChannel,
  getVoiceConnection
} = require("@discordjs/voice");

const app = express();
const PORT = process.env.PORT || 3000;

const SECRET = process.env.SESSION_SECRET;
const ENC_KEY = process.env.TOKEN_ENCRYPTION_KEY;

if (!SECRET || SECRET.length < 32) {
  throw new Error("SESSION_SECRET must be at least 32 characters");
}

if (!ENC_KEY || !/^[a-f0-9]{64}$/i.test(ENC_KEY)) {
  throw new Error("TOKEN_ENCRYPTION_KEY must be 64 hexadecimal characters");
}

const encryptionKey = Buffer.from(ENC_KEY, "hex");

// DATABASE
const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, "hukum.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  active INTEGER DEFAULT 1,
  reseller_id INTEGER,
  customer_limit INTEGER DEFAULT 0,
  session_id TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  token_data TEXT NOT NULL,
  status TEXT DEFAULT 'offline',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(owner_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS voice_sessions (
  bot_id INTEGER NOT NULL,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  PRIMARY KEY(bot_id, guild_id)
);
`);

const findUser = db.prepare(
  "SELECT * FROM users WHERE username = ?"
);

const findUserById = db.prepare(
  "SELECT * FROM users WHERE id = ?"
);

// ENCRYPTION
function encryptToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(
    "aes-256-gcm",
    encryptionKey,
    iv
  );

  const encrypted = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final()
  ]);

  const tag = cipher.getAuthTag();

  return [
    iv.toString("hex"),
    tag.toString("hex"),
    encrypted.toString("hex")
  ].join(":");
}

function decryptToken(value) {
  const [iv, tag, encrypted] = value.split(":");

  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    encryptionKey,
    Buffer.from(iv, "hex")
  );

  decipher.setAuthTag(Buffer.from(tag, "hex"));

  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "hex")),
    decipher.final()
  ]).toString("utf8");
}

// SECURITY
app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: false
}));

app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());

app.use("/api", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: "draft-7",
  legacyHeaders: false
}));

app.use("/api/login", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false
}));

// COOKIE SETTINGS
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/"
};

// ADMIN INITIALIZATION
async function initializeAdmin() {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;

  if (!username || !password) {
    console.log("Admin environment variables not configured.");
    return;
  }

  if (password.length < 12) {
    throw new Error("ADMIN_PASSWORD must be at least 12 characters");
  }

  const existing = findUser.get(username);

  if (!existing) {
    const hash = await bcrypt.hash(password, 12);

    db.prepare(`
      INSERT INTO users (username, password, role)
      VALUES (?, ?, 'admin')
    `).run(username, hash);

    console.log("Admin account initialized.");
  }
}

// AUTHENTICATION
function authenticate(req, res, next) {
  try {
    const token = req.cookies.hukum_session;

    if (!token) {
      return res.status(401).json({
        error: "Please login"
      });
    }

    const payload = jwt.verify(token, SECRET);

    const user = findUserById.get(payload.id);

    if (
      !user ||
      !user.active ||
      !user.session_id ||
      user.session_id !== payload.sid
    ) {
      return res.status(401).json({
        error: "Session expired. Login again."
      });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({
      error: "Invalid or expired session"
    });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== "admin") {
    return res.status(403).json({
      error: "Admin access required"
    });
  }
  next();
}

function canManageBot(bot) {
  return (
    bot.owner_id === 0 ||
    bot.owner_id === Number(
      reqUserIdPlaceholder
    )
  );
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
        error: "Enter username and password"
      });
    }

    const user = findUser.get(username.trim());

    if (!user || !user.active) {
      return res.status(401).json({
        error: "Invalid username or password"
      });
    }

    const valid = await bcrypt.compare(
      password,
      user.password
    );

    if (!valid) {
      return res.status(401).json({
        error: "Invalid username or password"
      });
    }

    const sessionId = crypto.randomUUID();

    db.prepare(`
      UPDATE users SET session_id = ? WHERE id = ?
    `).run(sessionId, user.id);

    const token = jwt.sign(
      {
        id: user.id,
        sid: sessionId
      },
      SECRET,
      { expiresIn: "7d" }
    );

    res.cookie(
      "hukum_session",
      token,
      {
        ...cookieOptions,
        maxAge: 7 * 24 * 60 * 60 * 1000
      }
    );

    res.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        role: user.role
      }
    });

  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: "Login failed" });
  }
});

// CURRENT USER
app.get("/api/me", authenticate, (req, res) => {
  res.json({
    user: {
      id: req.user.id,
      username: req.user.username,
      role: req.user.role
    }
  });
});

// LOGOUT
app.post("/api/logout", authenticate, (req, res) => {
  db.prepare(`
    UPDATE users SET session_id = NULL WHERE id = ?
  `).run(req.user.id);

  res.clearCookie("hukum_session", cookieOptions);

  res.json({ success: true });
});

// DASHBOARD
app.get("/api/dashboard", authenticate, (req, res) => {
  const ownerId = req.user.id;

  const totalBots = db.prepare(`
    SELECT COUNT(*) AS count FROM bots
    WHERE owner_id = ?
  `).get(ownerId).count;

  let totalUsers = 0;
  let totalResellers = 0;

  if (req.user.role === "admin") {
    totalUsers = db.prepare(`
      SELECT COUNT(*) AS count FROM users
      WHERE role = 'user'
    `).get().count;

    totalResellers = db.prepare(`
      SELECT COUNT(*) AS count FROM users
      WHERE role = 'reseller'
    `).get().count;
  }

  res.json({
    totalBots,
    totalServers: 0,
    totalUsers,
    totalResellers
  });
});

// BOT CLIENTS
const clients = new Map();

async function getBotClient(bot) {
  if (clients.has(bot.id)) {
    return clients.get(bot.id);
  }

  const token = decryptToken(bot.token_data);

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages
    ]
  });

  await client.login(token);

  clients.set(bot.id, client);

  db.prepare(`
    UPDATE bots SET status = 'online' WHERE id = ?
  `).run(bot.id);

  client.once("ready", () => {
    console.log("Bot online:", bot.name);
  });

  return client;
}

function getAccessibleBot(id, user) {
  const bot = db.prepare(
    "SELECT * FROM bots WHERE id = ?"
  ).get(id);

  if (!bot) return null;

  if (
    user.role !== "admin" &&
    bot.owner_id !== user.id
  ) {
    return null;
  }

  return bot;
}

// BOT LIST
app.get("/api/bots", authenticate, (req, res) => {
  const bots = db.prepare(`
    SELECT id, name, status, created_at
    FROM bots WHERE owner_id = ?
  `).all(req.user.id);

  res.json({ bots });
});

// ADD BOT TOKEN
app.post("/api/tokens", authenticate, async (req, res) => {
  try {
    const { name, token } = req.body;

    if (
      typeof name !== "string" ||
      typeof token !== "string" ||
      name.length < 2 ||
      name.length > 60 ||
      token.length < 20 ||
      token.length > 500
    ) {
      return res.status(400).json({
        error: "Invalid bot name or token"
      });
    }

    const count = db.prepare(`
      SELECT COUNT(*) AS count FROM bots
      WHERE owner_id = ?
    `).get(req.user.id).count;

    if (count >= 100) {
      return res.status(403).json({
        error: "Bot limit reached"
      });
    }

    const encrypted = encryptToken(token);

    const result = db.prepare(`
      INSERT INTO bots (owner_id, name, token_data)
      VALUES (?, ?, ?)
    `).run(
      req.user.id,
      name.trim(),
      encrypted
    );

    res.json({
      success: true,
      botId: result.lastInsertRowid
    });

  } catch (error) {
    console.error("Token save error:", error);
    res.status(500).json({
      error: "Could not save token"
    });
  }
});

// TOKEN LIST - NEVER RETURN ACTUAL TOKENS
app.get("/api/tokens", authenticate, (req, res) => {
  const bots = db.prepare(`
    SELECT id, name, status, created_at
    FROM bots WHERE owner_id = ?
  `).all(req.user.id);

  res.json({
    tokens: bots.map(bot => ({
      id: bot.id,
      name: bot.name,
      status: bot.status
    }))
  });
});

// CONNECT BOT
app.post("/api/bots/:id/connect", authenticate, async (req, res) => {
  try {
    const bot = getAccessibleBot(
      Number(req.params.id),
      req.user
    );

    if (!bot) {
      return res.status(404).json({ error: "Bot not found" });
    }

    await getBotClient(bot);

    res.json({ success: true });

  } catch (error) {
    console.error("Bot connection:", error);
    res.status(400).json({
      error: "Bot connection failed. Check its token and permissions."
    });
  }
});

// DISCORD SERVERS
app.get("/api/servers", authenticate, async (req, res) => {
  try {
    const bots = db.prepare(`
      SELECT * FROM bots WHERE owner_id = ?
    `).all(req.user.id);

    const servers = [];

    for (const bot of bots) {
      try {
        const client = await getBotClient(bot);

        for (const guild of client.guilds.cache.values()) {
          servers.push({
            id: guild.id,
            name: guild.name,
            botId: bot.id,
            botName: bot.name
          });
        }
      } catch (error) {
        console.error("Server fetch:", error.message);
      }
    }

    res.json({ servers });

  } catch (error) {
    res.status(500).json({
      error: "Could not load servers"
    });
  }
});

// DISCORD CHANNELS
app.get(
  "/api/servers/:guildId/channels",
  authenticate,
  async (req, res) => {
    try {
      const bots = db.prepare(`
        SELECT * FROM bots WHERE owner_id = ?
      `).all(req.user.id);

      for (const bot of bots) {
        const client = await getBotClient(bot);
        const guild = client.guilds.cache.get(
          req.params.guildId
        );

        if (!guild) continue;

        const channels = guild.channels.cache
          .filter(channel =>
            channel.type === ChannelType.GuildVoice ||
            channel.type === ChannelType.GuildText
          )
          .map(channel => ({
            id: channel.id,
            name: channel.name,
            type: channel.type
          }));

        return res.json({ channels });
      }

      res.status(404).json({
        error: "Server not found"
      });

    } catch (error) {
      res.status(500).json({
        error: "Could not load channels"
      });
    }
  }
);

// VOICE JOIN / LEAVE
app.post("/api/voice/:action", authenticate, async (req, res) => {
  try {
    const { botId, serverId, channelId } = req.body;

    const bot = getAccessibleBot(
      Number(botId),
      req.user
    );

    if (!bot) {
      return res.status(404).json({
        error: "Bot not found"
      });
    }

    const client = await getBotClient(bot);
    const guild = client.guilds.cache.get(serverId);

    if (!guild) {
      return res.status(404).json({
        error: "Server not found"
      });
    }

    if (req.params.action === "join") {
      const channel = guild.channels.cache.get(channelId);

      if (!channel || channel.type !== ChannelType.GuildVoice) {
        return res.status(400).json({
          error: "Invalid voice channel"
        });
      }

      const connection = joinVoiceChannel({
        channelId: channel.id,
        guildId: guild.id,
        adapterCreator: guild.voiceAdapterCreator,
        selfDeaf: true
      });

      db.prepare(`
        INSERT OR REPLACE INTO voice_sessions
        (bot_id, guild_id, channel_id)
        VALUES (?, ?, ?)
      `).run(bot.id, guild.id, channel.id);

      return res.json({ success: true });
    }

    if (req.params.action === "leave") {
      const connection = getVoiceConnection(serverId);

      if (connection) connection.destroy();

      db.prepare(`
        DELETE FROM voice_sessions
        WHERE bot_id = ? AND guild_id = ?
      `).run(bot.id, serverId);

      return res.json({ success: true });
    }

    res.status(400).json({
      error: "Unknown voice action"
    });

  } catch (error) {
    console.error("Voice error:", error);
    res.status(500).json({
      error: "Voice operation failed"
    });
  }
});

// ANNOUNCEMENT
app.post("/api/announcement", authenticate, async (req, res) => {
  try {
    const { serverId, channelId, message, botId } = req.body;

    if (
      typeof message !== "string" ||
      !message.trim() ||
      message.length > 2000
    ) {
      return res.status(400).json({
        error: "Invalid announcement"
      });
    }

    const bot = getAccessibleBot(
      Number(botId),
      req.user
    );

    if (!bot) {
      return res.status(404).json({
        error: "Bot not found"
      });
    }

    const client = await getBotClient(bot);
    const guild = client.guilds.cache.get(serverId);

    if (!guild) {
      return res.status(404).json({
        error: "Server not found"
      });
    }

    const channel = guild.channels.cache.get(channelId);

    if (
      !channel ||
      channel.type !== ChannelType.GuildText
    ) {
      return res.status(400).json({
        error: "Invalid text channel"
      });
    }

    await channel.send({
      content: message.trim(),
      allowedMentions: { parse: [] }
    });

    res.json({ success: true });

  } catch (error) {
    console.error("Announcement error:", error);
    res.status(500).json({
      error: "Announcement failed"
    });
  }
});

// ADMIN USER LIST
app.get(
  "/api/admin/users",
  authenticate,
  adminOnly,
  (req, res) => {
    const users = db.prepare(`
      SELECT id, username, role, active, created_at
      FROM users WHERE role = 'user'
    `).all();

    res.json({ users });
  }
);

// ADMIN RESELLER LIST
app.get(
  "/api/admin/resellers",
  authenticate,
  adminOnly,
  (req, res) => {
    const resellers = db.prepare(`
      SELECT id, username, role, active, customer_limit
      AS limit FROM users WHERE role = 'reseller'
    `).all();

    res.json({ resellers });
  }
);

// ADMIN CREATE USER / RESELLER
app.post(
  "/api/admin/accounts",
  authenticate,
  adminOnly,
  async (req, res) => {
    try {
      const { username, password, role, limit = 0 } = req.body;

      if (
        typeof username !== "string" ||
        typeof password !== "string" ||
        username.length < 3 ||
        username.length > 32 ||
        password.length < 12 ||
        !["user", "reseller"].includes(role)
      ) {
        return res.status(400).json({
          error: "Invalid account details"
        });
      }

      const count = db.prepare(
        "SELECT COUNT(*) AS count FROM users WHERE role IN ('user','reseller')"
      ).get().count;

      if (count >= 100) {
        return res.status(403).json({
          error: "Account limit reached"
        });
      }

      const hash = await bcrypt.hash(password, 12);

      const result = db.prepare(`
        INSERT INTO users
        (username, password, role, customer_limit)
        VALUES (?, ?, ?, ?)
      `).run(
        username.trim(),
        hash,
        role,
        role === "reseller" ? Math.max(0, Number(limit)) : 0
      );

      res.json({
        success: true,
        userId: result.lastInsertRowid
      });

    } catch (error) {
      res.status(400).json({
        error: "Account creation failed. Username may already exist."
      });
    }
  }
);

// ADMIN ENABLE / DISABLE ACCOUNT
app.post(
  "/api/admin/accounts/:id/status",
  authenticate,
  adminOnly,
  (req, res) => {
    const active = req.body.active ? 1 : 0;

    const result = db.prepare(`
      UPDATE users SET active = ?,
      session_id = NULL
      WHERE id = ? AND role != 'admin'
    `).run(active, Number(req.params.id));

    res.json({ success: result.changes > 0 });
  }
);

// ADMIN DELETE ACCOUNT
app.delete(
  "/api/admin/accounts/:id",
  authenticate,
  adminOnly,
  (req, res) => {
    const id = Number(req.params.id);

    const remove = db.transaction(() => {
      db.prepare("DELETE FROM bots WHERE owner_id = ?").run(id);

      return db.prepare(`
        DELETE FROM users
        WHERE id = ? AND role != 'admin'
      `).run(id);
    });

    const result = remove();

    res.json({ success: result.changes > 0 });
  }
);

// MUSIC - REQUIRES SEPARATE PLAYER IMPLEMENTATION
app.post("/api/music/:action", authenticate, (req, res) => {
  res.status(501).json({
    error: "Music player is not configured yet."
  });
});

// STATIC WEBSITE
app.use(express.static(
  path.join(__dirname, "public")
));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ERROR HANDLER
app.use((err, req, res, next) => {
  console.error("Server error:", err.message);

  res.status(500).json({
    error: "Internal server error"
  });
});

// START SERVER
initializeAdmin().then(() => {
  app.listen(PORT, "0.0.0.0", () => {
    console.log("HUKUM DASHBOARD running on port " + PORT);
  });
}).catch(error => {
  console.error("Startup failed:", error);
  process.exit(1);
});
