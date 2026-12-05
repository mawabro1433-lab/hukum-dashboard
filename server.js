
require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const {
  Client,
  GatewayIntentBits,
  ChannelType,
  PermissionFlagsBits
} = require('discord.js');

const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  VoiceConnectionStatus,
  entersState,
  NoSubscriberBehavior,
  StreamType
} = require('@discordjs/voice');

const play = require('play-dl');

const E = process.env;
const PROD = E.NODE_ENV === 'production';
const PORT = Number(E.PORT) || 3000;
const SECRET = E.SESSION_SECRET;

if (!SECRET || SECRET.length < 24) {
  console.error('Set SESSION_SECRET to at least 24 characters.');
  process.exit(1);
}

const dbPath = E.DB_PATH || './data/hukum.db';

fs.mkdirSync(path.dirname(path.resolve(dbPath)), {
  recursive: true
});

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  active INTEGER NOT NULL DEFAULT 1,
  reseller_limit INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_login TEXT
);
`);

const cols = db.prepare('PRAGMA table_info(users)')
  .all().map(x => x.name);

if (!cols.includes('reseller_limit')) {
  db.exec('ALTER TABLE users ADD COLUMN reseller_limit INTEGER NOT NULL DEFAULT 0');
}

if (!cols.includes('created_by')) {
  db.exec('ALTER TABLE users ADD COLUMN created_by INTEGER');
}

const adminName = E.ADMIN_USERNAME || 'HUKUM';
const adminPass = E.ADMIN_PASSWORD;

if (!adminPass || adminPass.length < 8) {
  console.error('Set ADMIN_PASSWORD (8+ characters) in Render Environment.');
  process.exit(1);
}

const oldAdmin = db.prepare(
  "SELECT * FROM users WHERE role = 'admin' LIMIT 1"
).get();

if (!oldAdmin) {
  db.prepare(
    'INSERT INTO users(username, hash, role) VALUES(?, ?, ?)'
  ).run(adminName, bcrypt.hashSync(adminPass, 12), 'admin');
} else if (oldAdmin.username !== adminName) {
  db.prepare(
    'UPDATE users SET username = ?, hash = ? WHERE id = ?'
  ).run(adminName, bcrypt.hashSync(adminPass, 12), oldAdmin.id);
}

const app = express();

app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https://cdn.discordapp.com'],
      mediaSrc: ["'self'", 'blob:'],
      styleSrc: ["'self'", 'https://fonts.googleapis.com', "'unsafe-inline'"],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      connectSrc: ["'self'"]
    }
  }
}));

app.use(express.json({ limit: '30kb' }));
app.use(cookieParser());

const publicDir = path.join(__dirname, 'public');

app.use(express.static(publicDir));

const setSession = (res, user) => {
  res.cookie('hk', jwt.sign(
    { id: user.id },
    SECRET,
    { expiresIn: '12h' }
  ), {
    httpOnly: true,
    secure: PROD,
    sameSite: 'lax',
    maxAge: 12 * 60 * 60 * 1000
  });
};

const auth = (req, res, next) => {
  try {
    const token = req.cookies.hk;

    if (!token) throw new Error('Missing session');

    const { id } = jwt.verify(token, SECRET);

    const user = db.prepare(
      'SELECT * FROM users WHERE id = ?'
    ).get(id);

    if (!user || !user.active) {
      throw new Error('Inactive session');
    }

    req.user = user;
    next();

  } catch {
    res.status(401).json({
      error: 'Please sign in again'
    });
  }
};

const pub = user => ({
  id: user.id,
  username: user.username,
  role: user.role,
  active: !!user.active,
  reseller_limit: user.reseller_limit || 0,
  created_by: user.created_by,
  created_at: user.created_at,
  last_login: user.last_login
});

app.get('/', (req, res) => {
  const indexPath = path.join(publicDir, 'index.html');

  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath);
  }

  res.status(503).type('text').send(
    'HUKUM Dashboard backend is running, but public/index.html is missing. Add your dashboard frontend inside the public folder.'
  );
});

app.get('/healthz', (req, res) => {
  res.send('ok');
});

// LOGIN

app.post('/api/login', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false
}), (req, res) => {

  const { username, password } = req.body || {};

  const user = typeof username === 'string'
    ? db.prepare(
        'SELECT * FROM users WHERE username = ?'
      ).get(username)
    : null;

  if (
    !user ||
    typeof password !== 'string' ||
    !bcrypt.compareSync(password, user.hash)
  ) {
    return res.status(401).json({
      error: 'Incorrect username or password'
    });
  }

  if (!user.active) {
    return res.status(403).json({
      error: 'Account disabled'
    });
  }

  db.prepare(
    'UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?'
  ).run(user.id);

  setSession(res, user);
  res.json(pub(user));
});

app.post('/api/logout', (req, res) => {
  res.clearCookie('hk', {
    httpOnly: true,
    secure: PROD,
    sameSite: 'lax'
  });

  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => {
  res.json(pub(req.user));
});

// USER MANAGEMENT

const validUser = body =>
  /^[a-zA-Z0-9_]{3,24}$/.test(body.username || '') &&
  typeof body.password === 'string' &&
  body.password.length >= 8 &&
  body.password.length <= 100;

app.get('/api/users', auth, (req, res) => {

  if (req.user.role === 'admin') {
    return res.json(
      db.prepare(
        "SELECT * FROM users WHERE role != 'admin' ORDER BY id"
      ).all().map(pub)
    );
  }

  if (req.user.role === 'reseller') {
    return res.json(
      db.prepare(
        'SELECT * FROM users WHERE created_by = ? ORDER BY id'
      ).all(req.user.id).map(pub)
    );
  }

  return res.status(403).json({
    error: 'Not allowed'
  });
});

app.post('/api/users', auth, (req, res) => {

  const body = req.body || {};

  if (!['admin', 'reseller'].includes(req.user.role)) {
    return res.status(403).json({
      error: 'Not allowed'
    });
  }

  if (!validUser(body)) {
    return res.status(400).json({
      error: 'Username must be 3-24 characters and password at least 8 characters'
    });
  }

  const totalUsed = db.prepare(
    "SELECT COUNT(*) AS c FROM users WHERE role IN ('reseller', 'user')"
  ).get().c;

  if (totalUsed >= 100) {
    return res.status(400).json({
      error: 'Admin limit of 100 total accounts reached'
    });
  }

  let role = 'user';
  let limit = 0;

  if (req.user.role === 'admin') {

    role = body.role === 'reseller' ? 'reseller' : 'user';

    if (role === 'reseller') {
      limit = Math.max(
        0,
        Math.min(100, Number(body.reseller_limit) || 0)
      );
    }

  } else {

    const used = db.prepare(
      "SELECT COUNT(*) AS c FROM users WHERE created_by = ? AND role = 'user'"
    ).get(req.user.id).c;

    if (used >= req.user.reseller_limit) {
      return res.status(400).json({
        error: 'Your assigned customer limit has been reached'
      });
    }
  }

  try {

    db.prepare(`
      INSERT INTO users(
        username, hash, role, reseller_limit, created_by
      )
      VALUES(?, ?, ?, ?, ?)
    `).run(
      body.username,
      bcrypt.hashSync(body.password, 12),
      role,
      limit,
      req.user.role === 'admin' ? null : req.user.id
    );

    res.json({ ok: true });

  } catch {
    res.status(409).json({
      error: 'Username already exists'
    });
  }
});

app.patch('/api/users/:id', auth, (req, res) => {

  const id = Number(req.params.id);

  const user = db.prepare(
    'SELECT * FROM users WHERE id = ?'
  ).get(id);

  if (!user || user.role === 'admin') {
    return res.status(404).json({
      error: 'User not found'
    });
  }

  if (!['admin', 'reseller'].includes(req.user.role)) {
    return res.status(403).json({
      error: 'Not allowed'
    });
  }

  if (
    req.user.role === 'reseller' &&
    user.created_by !== req.user.id
  ) {
    return res.status(403).json({
      error: 'Not your customer'
    });
  }

  const body = req.body || {};

  if (req.user.role === 'admin' && body.role === 'reseller') {
    db.prepare(
      "UPDATE users SET role = 'reseller', reseller_limit = ? WHERE id = ?"
    ).run(
      Math.max(0, Math.min(100, Number(body.reseller_limit) || 0)),
      id
    );
  }

  if (req.user.role === 'admin' && body.role === 'user') {
    db.prepare(
      "UPDATE users SET role = 'user', reseller_limit = 0 WHERE id = ?"
    ).run(id);
  }

  if (typeof body.active === 'boolean') {
    db.prepare(
      'UPDATE users SET active = ? WHERE id = ?'
    ).run(Number(body.active), id);
  }

  if (body.password !== undefined) {

    if (
      typeof body.password !== 'string' ||
      body.password.length < 8 ||
      body.password.length > 100
    ) {
      return res.status(400).json({
        error: 'Password must be 8-100 characters'
      });
    }

    db.prepare(
      'UPDATE users SET hash = ? WHERE id = ?'
    ).run(bcrypt.hashSync(body.password, 12), id);
  }

  res.json({ ok: true });
});

app.delete('/api/users/:id', auth, (req, res) => {

  const id = Number(req.params.id);

  const user = db.prepare(
    'SELECT * FROM users WHERE id = ?'
  ).get(id);

  if (!user || user.role === 'admin') {
    return res.status(404).json({
      error: 'User not found'
    });
  }

  if (!['admin', 'reseller'].includes(req.user.role)) {
    return res.status(403).json({
      error: 'Not allowed'
    });
  }

  if (
    req.user.role === 'reseller' &&
    user.created_by !== req.user.id
  ) {
    return res.status(403).json({
      error: 'Not your customer'
    });
  }

  db.prepare(
    'DELETE FROM users WHERE id = ?'
  ).run(id);

  res.json({ ok: true });
});

// OFFICIAL DISCORD BOT

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates
  ]
});

let botReady = false;
const voice = new Map();

client.once('ready', () => {
  botReady = true;
  console.log(`Discord bot connected as ${client.user.tag}`);
});

client.on('error', error => {
  console.error('Discord client error', error);
});

client.on('shardDisconnect', () => {
  botReady = false;
});

if (E.DISCORD_BOT_TOKEN) {
  client.login(E.DISCORD_BOT_TOKEN)
    .catch(error => {
      console.error('Discord bot login failed:', error.message);
    });
}

const requireBot = (req, res, next) => {

  if (!E.DISCORD_BOT_TOKEN) {
    return res.status(503).json({
      error: 'Set DISCORD_BOT_TOKEN in Render Environment'
    });
  }

  if (!botReady) {
    return res.status(503).json({
      error: 'Discord bot is connecting. Try again shortly.'
    });
  }

  next();
};

const getGuild = id => client.guilds.cache.get(id);
const getState = id => voice.get(id);

// DISCORD STATUS

app.get('/api/discord/status', auth, (req, res) => {
  res.json({
    configured: !!E.DISCORD_BOT_TOKEN,
    ready: botReady,
    tag: client.user?.tag || null
  });
});

// SERVER LIST

app.get('/api/discord/guilds', auth, requireBot, (req, res) => {

  res.json(
    client.guilds.cache.map(guild => ({
      id: guild.id,
      name: guild.name,
      icon: guild.iconURL({ size: 64 }),
      memberCount: guild.memberCount
    }))
  );
});

// CHANNEL LIST

app.get('/api/discord/channels', auth, requireBot, async (req, res) => {

  try {

    const guild = getGuild(
      String(req.query.guildId || '')
    );

    if (!guild) {
      return res.status(404).json({
        error: 'Server not found or bot is not a member'
      });
    }

    const channels = await guild.channels.fetch();

    const list = [...channels.values()]
      .filter(Boolean)
      .sort((a, b) => (a.rawPosition || 0) - (b.rawPosition || 0));

    res.json(
      list.filter(channel => [
        ChannelType.GuildCategory,
        ChannelType.GuildText,
        ChannelType.GuildAnnouncement,
        ChannelType.GuildVoice,
        ChannelType.GuildStageVoice
      ].includes(channel.type)).map(channel => ({
        id: channel.id,
        name: channel.name,
        type: channel.type,
        parentId: channel.parentId,
        category: channel.type === ChannelType.GuildCategory,
        voice: [
          ChannelType.GuildVoice,
          ChannelType.GuildStageVoice
        ].includes(channel.type)
      }))
    );

  } catch (error) {

    res.status(500).json({
      error: 'Could not load channels: ' + error.message
    });
  }
});

// JOIN VOICE

app.post('/api/voice/join', auth, requireBot, async (req, res) => {

  try {

    const { guildId, channelId } = req.body || {};

    const guild = getGuild(String(guildId || ''));

    if (!guild) {
      return res.status(404).json({
        error: 'Server not found'
      });
    }

    const channel = await guild.channels.fetch(
      String(channelId || '')
    );

    if (
      !channel ||
      ![
        ChannelType.GuildVoice,
        ChannelType.GuildStageVoice
      ].includes(channel.type)
    ) {
      return res.status(400).json({
        error: 'Choose a voice channel'
      });
    }

    const me = await guild.members.fetchMe();
    const permissions = channel.permissionsFor(me);

    if (!permissions?.has([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.Connect,
      PermissionFlagsBits.Speak
    ])) {
      return res.status(403).json({
        error: 'Bot needs View Channel, Connect and Speak permissions'
      });
    }

    const old = voice.get(guild.id);

    if (old?.connection) {
      old.connection.destroy();
    }

    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true
    });

    await entersState(
      connection,
      VoiceConnectionStatus.Ready,
      15000
    );

    const player = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Pause
      }
    });

    connection.subscribe(player);

    voice.set(guild.id, {
      connection,
      player,
      channelId: channel.id,
      resource: null,
      volume: 0.7
    });

    connection.on(
      VoiceConnectionStatus.Disconnected,
      () => {
        const state = voice.get(guild.id);

        if (state?.connection === connection) {
          voice.delete(guild.id);
        }
      }
    );

    res.json({
      ok: true,
      channel: channel.name
    });

  } catch (error) {

    res.status(500).json({
      error: 'Voice join failed: ' + error.message
    });
  }
});

// LEAVE VOICE

app.post('/api/voice/leave', auth, requireBot, (req, res) => {

  const guildId = String(req.body?.guildId || '');
  const state = getState(guildId);

  if (!state) {
    return res.status(400).json({
      error: 'Bot is not connected to voice'
    });
  }

  state.player.stop(true);
  state.connection.destroy();
  voice.delete(guildId);

  res.json({ ok: true });
});

// MUSIC PLAY

app.post('/api/music/play', auth, requireBot, async (req, res) => {

  try {

    const { guildId, url } = req.body || {};

    const state = getState(String(guildId || ''));

    if (!state) {
      return res.status(400).json({
        error: 'Join a voice channel first'
      });
    }

    if (
      typeof url !== 'string' ||
      url.length > 1500 ||
      !/^https:\/\//i.test(url)
    ) {
      return res.status(400).json({
        error: 'Enter a valid HTTPS audio or YouTube URL'
      });
    }

    let stream;
    let type;

    if (play.yt_validate(url) === 'video') {

      const data = await play.stream(url);
      stream = data.stream;
      type = data.type;

    } else {

      const response = await fetch(url);

      if (!response.ok || !response.body) {
        throw new Error('Could not open audio URL');
      }

      const { Readable } = require('stream');

      stream = Readable.fromWeb(response.body);
      type = StreamType.Arbitrary;
    }

    const resource = createAudioResource(stream, {
      inputType: type,
      inlineVolume: true
    });

    resource.volume.setVolume(state.volume);

    state.resource = resource;
    state.player.play(resource);

    res.json({
      ok: true,
      title: play.yt_validate(url) === 'video'
        ? 'YouTube audio'
        : 'Audio URL'
    });

  } catch (error) {

    res.status(400).json({
      error: 'Playback failed: ' + error.message
    });
  }
});

// MUSIC CONTROL

app.post('/api/music/control', auth, requireBot, (req, res) => {

  const { guildId, action, volume } = req.body || {};

  const state = getState(String(guildId || ''));

  if (!state) {
    return res.status(400).json({
      error: 'Bot is not connected to voice'
    });
  }

  if (action === 'pause') {
    state.player.pause();

  } else if (action === 'resume') {
    state.player.unpause();

  } else if (action === 'stop') {
    state.player.stop(true);

  } else if (action === 'volume') {

    state.volume = Math.max(
      0,
      Math.min(2, Number(volume) || 0)
    );

    if (state.resource?.volume) {
      state.resource.volume.setVolume(state.volume);
    }

  } else {

    return res.status(400).json({
      error: 'Unknown music action'
    });
  }

  res.json({
    ok: true,
    volume: state.volume
  });
});

// ANNOUNCEMENT

app.post('/api/announce', auth, requireBot, async (req, res) => {

  try {

    const { guildId, channelId, message } = req.body || {};

    const guild = getGuild(String(guildId || ''));

    if (!guild) {
      return res.status(404).json({
        error: 'Server not found'
      });
    }

    if (
      typeof message !== 'string' ||
      !message.trim() ||
      message.length > 1900
    ) {
      return res.status(400).json({
        error: 'Message must be 1-1900 characters'
      });
    }

    const channel = await guild.channels.fetch(
      String(channelId || '')
    );

    if (!channel?.isTextBased() || !channel.send) {
      return res.status(400).json({
        error: 'Choose a text channel'
      });
    }

    const me = await guild.members.fetchMe();

    if (!channel.permissionsFor(me)?.has(
      PermissionFlagsBits.SendMessages
    )) {
      return res.status(403).json({
        error: 'Bot needs Send Messages permission'
      });
    }

    await channel.send({
      content: message.trim(),
      allowedMentions: { parse: [] }
    });

    res.json({ ok: true });

  } catch (error) {

    res.status(500).json({
      error: 'Announcement failed: ' + error.message
    });
  }
});

// DASHBOARD STATS

app.get('/api/stats', auth, (req, res) => {

  res.json({
    users: db.prepare(
      "SELECT COUNT(*) AS c FROM users WHERE role != 'admin'"
    ).get().c,

    resellers: db.prepare(
      "SELECT COUNT(*) AS c FROM users WHERE role = 'reseller'"
    ).get().c,

    customers: db.prepare(
      "SELECT COUNT(*) AS c FROM users WHERE role = 'user'"
    ).get().c,

    botReady,
    uptime: Math.floor(process.uptime())
  });
});

// START SERVER

const server = app.listen(PORT, () => {
  console.log('HUKUM Dashboard listening on ' + PORT);
});

// SHUTDOWN

function shutdown() {

  server.close();

  for (const state of voice.values()) {
    try {
      state.player.stop(true);
      state.connection.destroy();
    } catch {}
  }

  voice.clear();

  try {
    client.destroy();
  } catch {}

  try {
    db.close();
  } catch {}

  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
