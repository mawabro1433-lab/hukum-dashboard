
require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { Client, GatewayIntentBits } = require('discord.js');

const E = process.env;
const PORT = Number(E.PORT) || 3000;
const SECRET = E.SESSION_SECRET;
const PROD = E.NODE_ENV === 'production';

if (!SECRET || SECRET.length < 32) {
  throw new Error('SESSION_SECRET must be at least 32 characters');
}

if (!E.ADMIN_PASSWORD || E.ADMIN_PASSWORD.length < 8) {
  throw new Error('Set ADMIN_PASSWORD in Render Environment');
}

if (!/^[a-fA-F0-9]{64}$/.test(E.ENCRYPTION_KEY || '')) {
  throw new Error('ENCRYPTION_KEY must be 64 hexadecimal characters');
}

const KEY = Buffer.from(E.ENCRYPTION_KEY, 'hex');
const DB_PATH = E.DB_PATH || './data/hukum.db';

fs.mkdirSync(path.dirname(path.resolve(DB_PATH)), {
  recursive: true
});

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT UNIQUE NOT NULL COLLATE NOCASE,
 hash TEXT NOT NULL,
 role TEXT NOT NULL,
 active INTEGER DEFAULT 1,
 bot_limit INTEGER DEFAULT 0,
 reseller_limit INTEGER DEFAULT 0,
 created_by INTEGER,
 session_id TEXT,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bots (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 owner_id INTEGER NOT NULL,
 bot_name TEXT NOT NULL,
 bot_id TEXT NOT NULL,
 token_enc TEXT NOT NULL,
 iv TEXT NOT NULL,
 tag TEXT,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sessions (
 user_id INTEGER PRIMARY KEY,
 session_id TEXT NOT NULL,
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
`);

const columns = db.prepare('PRAGMA table_info(users)').all()
  .map(x => x.name);

if (!columns.includes('bot_limit')) {
  db.exec('ALTER TABLE users ADD COLUMN bot_limit INTEGER DEFAULT 0');
}

if (!columns.includes('reseller_limit')) {
  db.exec('ALTER TABLE users ADD COLUMN reseller_limit INTEGER DEFAULT 0');
}

if (!columns.includes('session_id')) {
  db.exec('ALTER TABLE users ADD COLUMN session_id TEXT');
}

const adminName = E.ADMIN_USERNAME || 'HUKUM';

const oldAdmin = db.prepare(
  "SELECT id FROM users WHERE role='admin' LIMIT 1"
).get();

if (!oldAdmin) {
  db.prepare(`
    INSERT INTO users(username,hash,role,bot_limit)
    VALUES(?,?,?,?)
  `).run(
    adminName,
    bcrypt.hashSync(E.ADMIN_PASSWORD, 12),
    'admin',
    100
  );
}

const app = express();

app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      connectSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https://cdn.discordapp.com']
    }
  }
}));

app.use(express.json({ limit: '20kb' }));
app.use(cookieParser());

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final()
  ]);

  return {
    data: Buffer.concat([
      encrypted,
      cipher.getAuthTag()
    ]).toString('hex'),
    iv: iv.toString('hex')
  };
}

function decrypt(data, iv) {
  const raw = Buffer.from(data, 'hex');
  const encrypted = raw.subarray(0, -16);
  const tag = raw.subarray(-16);

  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    KEY,
    Buffer.from(iv, 'hex')
  );

  decipher.setAuthTag(tag);

  return Buffer.concat([
    decipher.update(encrypted),
    decipher.final()
  ]).toString('utf8');
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    active: !!user.active,
    bot_limit: user.bot_limit,
    reseller_limit: user.reseller_limit,
    created_by: user.created_by,
    created_at: user.created_at
  };
}

function setCookie(res, user, sid) {
  res.cookie('hk', jwt.sign({
    id: user.id,
    sid
  }, SECRET, {
    expiresIn: '12h'
  }), {
    httpOnly: true,
    secure: PROD,
    sameSite: 'lax',
    maxAge: 12 * 60 * 60 * 1000
  });
}

function auth(req, res, next) {
  try {
    const token = req.cookies.hk;
    if (!token) throw new Error();

    const decoded = jwt.verify(token, SECRET);

    const user = db.prepare(
      'SELECT * FROM users WHERE id=?'
    ).get(decoded.id);

    const session = db.prepare(
      'SELECT session_id FROM sessions WHERE user_id=?'
    ).get(decoded.id);

    if (
      !user ||
      !user.active ||
      !session ||
      session.session_id !== decoded.sid
    ) throw new Error();

    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Login required' });
  }
}

const adminOnly = (req, res, next) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin only' });
  }
  next();
};

const clients = new Map();

async function connectBot(id, token) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds]
  });

  try {
    await client.login(token);

    clients.set(id, client);

    client.on('error', err => {
      console.error('Bot client error:', err.message);
    });

    return client;
  } catch (err) {
    client.destroy();
    throw new Error('Discord token is invalid or login failed');
  }
}

async function loadBots() {
  const rows = db.prepare('SELECT * FROM bots').all();

  for (const bot of rows) {
    try {
      const token = decrypt(bot.token_enc, bot.iv);
      await connectBot(bot.id, token);
    } catch (err) {
      console.error(`Bot ${bot.id} could not connect:`, err.message);
    }
  }
}

function ownedBot(req, id) {
  if (req.user.role === 'admin') {
    return db.prepare('SELECT * FROM bots WHERE id=?').get(id);
  }

  return db.prepare(
    'SELECT * FROM bots WHERE id=? AND owner_id=?'
  ).get(id, req.user.id);
}

// LOGIN

app.post('/api/login', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10
}), (req, res) => {
  const { username, password } = req.body || {};

  const user = db.prepare(
    'SELECT * FROM users WHERE username=?'
  ).get(username || '');

  if (
    !user ||
    typeof password !== 'string' ||
    !bcrypt.compareSync(password, user.hash)
  ) {
    return res.status(401).json({
      error: 'Invalid username or password'
    });
  }

  if (!user.active) {
    return res.status(403).json({ error: 'Account disabled' });
  }

  const sid = crypto.randomUUID();

  db.prepare(`
    INSERT INTO sessions(user_id,session_id)
    VALUES(?,?)
    ON CONFLICT(user_id)
    DO UPDATE SET session_id=excluded.session_id
  `).run(user.id, sid);

  setCookie(res, user, sid);
  res.json(publicUser(user));
});

app.post('/api/logout', auth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE user_id=?')
    .run(req.user.id);

  res.clearCookie('hk', {
    httpOnly: true,
    secure: PROD,
    sameSite: 'lax'
  });

  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => {
  res.json(publicUser(req.user));
});

// ACCOUNT MANAGEMENT

app.get('/api/users', auth, (req, res) => {
  if (req.user.role === 'user') {
    return res.status(403).json({ error: 'Not allowed' });
  }

  let rows;

  if (req.user.role === 'admin') {
    rows = db.prepare(
      "SELECT * FROM users WHERE role!='admin' ORDER BY id DESC"
    ).all();
  } else {
    rows = db.prepare(
      'SELECT * FROM users WHERE created_by=? ORDER BY id DESC'
    ).all(req.user.id);
  }

  res.json(rows.map(publicUser));
});

app.post('/api/users', auth, (req, res) => {
  const { username, password } = req.body || {};

  if (!['admin', 'reseller'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Not allowed' });
  }

  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username || '')) {
    return res.status(400).json({ error: 'Invalid username' });
  }

  if (
    typeof password !== 'string' ||
    password.length < 8 ||
    password.length > 100
  ) {
    return res.status(400).json({ error: 'Password must be 8-100 characters' });
  }

  const role = req.user.role === 'admin' &&
    req.body.role === 'reseller' ? 'reseller' : 'user';

  const botLimit = Math.max(
    0,
    Math.min(100, Number(req.body.bot_limit) || 0)
  );

  const resellerLimit = role === 'reseller'
    ? Math.max(0, Math.min(100, Number(req.body.reseller_limit) || 0))
    : 0;

  if (req.user.role === 'reseller') {
    const used = db.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE created_by=? AND role='user'"
    ).get(req.user.id).n;

    if (used >= req.user.reseller_limit) {
      return res.status(403).json({ error: 'Customer limit reached' });
    }

    const allocated = db.prepare(
      'SELECT COALESCE(SUM(bot_limit),0) AS n FROM users WHERE created_by=?'
    ).get(req.user.id).n;

    if (allocated + botLimit > req.user.bot_limit) {
      return res.status(403).json({ error: 'Bot allocation limit exceeded' });
    }
  }

  if (req.user.role === 'admin') {
    const count = db.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE role IN ('user','reseller')"
    ).get().n;

    if (count >= 100) {
      return res.status(403).json({ error: '100 account limit reached' });
    }
  }

  try {
    const result = db.prepare(`
      INSERT INTO users(
        username,hash,role,bot_limit,reseller_limit,created_by
      ) VALUES(?,?,?,?,?,?)
    `).run(
      username,
      bcrypt.hashSync(password, 12),
      role,
      botLimit,
      resellerLimit,
      req.user.role === 'admin' ? null : req.user.id
    );

    res.json({ ok: true, id: result.lastInsertRowid });
  } catch {
    res.status(409).json({ error: 'Username already exists' });
  }
});

app.patch('/api/users/:id', auth, (req, res) => {
  const id = Number(req.params.id);

  const target = db.prepare(
    'SELECT * FROM users WHERE id=?'
  ).get(id);

  if (!target || target.role === 'admin') {
    return res.status(404).json({ error: 'User not found' });
  }

  if (
    req.user.role !== 'admin' &&
    target.created_by !== req.user.id
  ) {
    return res.status(403).json({ error: 'Not your customer' });
  }

  if (!['admin', 'reseller'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Not allowed' });
  }

  const { active, password } = req.body || {};

  if (typeof active === 'boolean') {
    db.prepare('UPDATE users SET active=? WHERE id=?')
      .run(Number(active), id);
  }

  if (password !== undefined) {
    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Password too short' });
    }

    db.prepare('UPDATE users SET hash=? WHERE id=?')
      .run(bcrypt.hashSync(password, 12), id);
  }

  if (req.user.role === 'admin') {
    if (req.body.bot_limit !== undefined) {
      const limit = Math.max(0, Math.min(100, Number(req.body.bot_limit) || 0));

      const current = db.prepare(
        'SELECT COUNT(*) AS n FROM bots WHERE owner_id=?'
      ).get(id).n;

      if (limit < current) {
        return res.status(400).json({ error: 'Limit is below current bot count' });
      }

      db.prepare('UPDATE users SET bot_limit=? WHERE id=?').run(limit, id);
    }

    if (target.role === 'reseller' && req.body.reseller_limit !== undefined) {
      db.prepare('UPDATE users SET reseller_limit=? WHERE id=?')
        .run(Math.max(0, Math.min(100, Number(req.body.reseller_limit) || 0)), id);
    }
  }

  db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);

  res.json({ ok: true });
});

app.delete('/api/users/:id', auth, (req, res) => {
  const id = Number(req.params.id);

  const target = db.prepare(
    'SELECT * FROM users WHERE id=?'
  ).get(id);

  if (!target || target.role === 'admin') {
    return res.status(404).json({ error: 'User not found' });
  }

  if (
    req.user.role !== 'admin' &&
    target.created_by !== req.user.id
  ) {
    return res.status(403).json({ error: 'Not your customer' });
  }

  if (!['admin', 'reseller'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Not allowed' });
  }

  const owned = db.prepare('SELECT id FROM bots WHERE owner_id=?').all(id);

  for (const bot of owned) {
    clients.get(bot.id)?.destroy();
    clients.delete(bot.id);
  }

  db.prepare('DELETE FROM users WHERE id=?').run(id);

  res.json({ ok: true });
});

// BOT TOKEN MANAGEMENT

app.get('/api/bots', auth, (req, res) => {
  const rows = req.user.role === 'admin'
    ? db.prepare('SELECT * FROM bots ORDER BY id DESC').all()
    : db.prepare('SELECT * FROM bots WHERE owner_id=? ORDER BY id DESC')
        .all(req.user.id);

  res.json(rows.map(bot => ({
    id: bot.id,
    owner_id: bot.owner_id,
    name: bot.bot_name,
    bot_id: bot.bot_id,
    tag: bot.tag,
    connected: clients.get(bot.id)?.isReady() || false,
    created_at: bot.created_at
  })));
});

app.post('/api/bots', auth, rateLimit({
  windowMs: 60 * 1000,
  limit: 5
}), async (req, res) => {
  const { token } = req.body || {};

  if (typeof token !== 'string' || token.length < 30 || token.length > 200) {
    return res.status(400).json({ error: 'Invalid bot token format' });
  }

  const count = db.prepare(
    'SELECT COUNT(*) AS n FROM bots WHERE owner_id=?'
  ).get(req.user.id).n;

  if (count >= req.user.bot_limit) {
    return res.status(403).json({ error: 'Your bot token limit is reached' });
  }

  let client;

  try {
    client = new Client({
      intents: [GatewayIntentBits.Guilds]
    });

    await client.login(token);

    const user = client.user;

    if (!user) throw new Error('Bot login failed');

    const encrypted = encrypt(token);

    const result = db.prepare(`
      INSERT INTO bots(owner_id,bot_name,bot_id,token_enc,iv,tag)
      VALUES(?,?,?,?,?,?)
    `).run(
      req.user.id,
      user.username,
      user.id,
      encrypted.data,
      encrypted.iv,
      user.tag
    );

    clients.set(Number(result.lastInsertRowid), client);

    client.on('error', err => {
      console.error('Bot error:', err.message);
    });

    res.json({
      ok: true,
      id: result.lastInsertRowid,
      name: user.username,
      tag: user.tag
    });

  } catch (err) {
    if (client) client.destroy();

    res.status(400).json({
      error: 'Could not add bot. Check token and try again.'
    });
  }
});

app.delete('/api/bots/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  const bot = ownedBot(req, id);

  if (!bot) {
    return res.status(404).json({ error: 'Bot not found' });
  }

  clients.get(id)?.destroy();
  clients.delete(id);

  db.prepare('DELETE FROM bots WHERE id=?').run(id);

  res.json({ ok: true });
});

app.get('/api/bots/:id/guilds', auth, (req, res) => {
  const bot = ownedBot(req, Number(req.params.id));

  if (!bot) {
    return res.status(404).json({ error: 'Bot not found' });
  }

  const client = clients.get(bot.id);

  if (!client?.isReady()) {
    return res.status(503).json({ error: 'Bot is offline' });
  }

  res.json(client.guilds.cache.map(g => ({
    id: g.id,
    name: g.name,
    icon: g.iconURL({ size: 64 })
  })));
});

// DASHBOARD STATS

app.get('/api/stats', auth, (req, res) => {
  const bots = req.user.role === 'admin'
    ? db.prepare('SELECT COUNT(*) AS n FROM bots').get().n
    : db.prepare('SELECT COUNT(*) AS n FROM bots WHERE owner_id=?')
        .get(req.user.id).n;

  res.json({
    bots,
    botLimit: req.user.bot_limit,
    role: req.user.role,
    botOnline: [...clients.values()].filter(c => c.isReady()).length,
    uptime: Math.floor(process.uptime())
  });
});

// FRONTEND

app.get('/', (req, res) => {
  res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>HUKUM Dashboard</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#090811;color:#f6f3ff;font-family:Arial,sans-serif}
header{padding:22px 6%;border-bottom:1px solid #292039;display:flex;justify-content:space-between;align-items:center}
.logo{font-size:25px;font-weight:900;color:#b88aff;letter-spacing:2px}
main{max-width:1050px;margin:35px auto;padding:20px}
.card{background:#151020;border:1px solid #382653;border-radius:17px;padding:23px;margin-bottom:20px;box-shadow:0 10px 35px #0005}
h2{color:#c49aff}
input,select{width:100%;padding:14px;margin:8px 0;background:#0c0913;color:white;border:1px solid #493366;border-radius:9px}
button{padding:13px 18px;background:#873bda;color:white;border:0;border-radius:9px;font-weight:bold;cursor:pointer;margin:5px}
button:hover{background:#a65cf2}
.small{color:#aaa;font-size:13px}
.item{padding:14px;margin:10px 0;background:#211831;border-radius:10px;display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap}
.hidden{display:none}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:15px}
#message{color:#d6aaff;white-space:pre-wrap}
</style>
</head>
<body>
<header><div class="logo">HUKUM</div><div>BOT MANAGEMENT</div></header>
<main>
<div id="login" class="card">
<h2>Welcome Back</h2>
<p class="small">Sign in to your HUKUM account</p>
<input id="username" placeholder="Username">
<input id="password" type="password" placeholder="Password">
<button onclick="login()">LOGIN</button>
</div>

<div id="dashboard" class="hidden">
<div class="card">
<h2 id="welcome">Dashboard</h2>
<div class="grid">
<div class="card"><div class="small">YOUR BOTS</div><h2 id="botCount">0</h2></div>
<div class="card"><div class="small">BOT LIMIT</div><h2 id="botLimit">0</h2></div>
<div class="card"><div class="small">ACCOUNT ROLE</div><h2 id="role">User</h2></div>
</div>
<button onclick="logout()">LOGOUT</button>
</div>

<div class="card">
<h2>Add Your Discord Bot</h2>
<p class="small">Paste your own Discord application bot token. It will be encrypted before storage.</p>
<input id="botToken" type="password" placeholder="Discord Bot Token">
<button onclick="addBot()">ADD BOT</button>
</div>

<div class="card">
<h2>Your Bots</h2>
<div id="bots"></div>
</div>

<div id="management" class="card hidden">
<h2>Create Account</h2>
<input id="newUsername" placeholder="New username">
<input id="newPassword" type="password" placeholder="New password">
<select id="newRole">
<option value="user">User</option>
<option value="reseller">Reseller</option>
</select>
<input id="newBotLimit" type="number" min="0" max="100" placeholder="Bot token limit">
<input id="newResellerLimit" type="number" min="0" max="100" placeholder="Customer limit (Admin only)">
<button onclick="createUser()">CREATE ACCOUNT</button>
<h2>Accounts</h2>
<div id="users"></div>
</div>
<p id="message"></p>
</div>
</main>
<script>
let me=null;
async function api(url,method='GET',body){
 const r=await fetch(url,{
  method,
  credentials:'same-origin',
  headers:{'Content-Type':'application/json'},
  body:body?JSON.stringify(body):undefined
 });
 const d=await r.json().catch(()=>({error:'Server error'}));
 if(!r.ok)throw Error(d.error||'Request failed');
 return d;
}
function msg(t){document.getElementById('message').textContent=t}
async function login(){
 try{
  me=await api('/api/login','POST',{
   username:document.getElementById('username').value,
   password:document.getElementById('password').value
  });
  show();
 }catch(e){msg(e.message)}
}
async function show(){
 document.getElementById('login').classList.add('hidden');
 document.getElementById('dashboard').classList.remove('hidden');
 document.getElementById('welcome').textContent='Welcome, '+me.username;
 document.getElementById('role').textContent=me.role.toUpperCase();
 document.getElementById('management').classList.toggle('hidden',me.role==='user');
 await refresh();
}
async function refresh(){
 try{
  const s=await api('/api/stats');
  document.getElementById('botCount').textContent=s.bots;
  document.getElementById('botLimit').textContent=s.botLimit;
  const bots=await api('/api/bots');
  document.getElementById('bots').innerHTML=bots.map(b=>
   '<div class="item"><div><b>'+escapeHtml(b.name)+'</b><br><span class="small">'+escapeHtml(b.tag||'')+' · '+(b.connected?'Online':'Offline')+'</span></div><button onclick="guilds('+b.id+')">SERVERS</button><button onclick="removeBot('+b.id+')">DELETE</button></div>'
  ).join('')||'No bots added yet';
  if(me.role!=='user'){
   const users=await api('/api/users');
   document.getElementById('users').innerHTML=users.map(u=>
    '<div class="item"><div><b>'+escapeHtml(u.username)+'</b><br><span class="small">'+u.role+' · Bot limit: '+u.bot_limit+' · Customers: '+u.reseller_limit+'</span></div><button onclick="toggleUser('+u.id+','+(!u.active)+')">'+(u.active?'DISABLE':'ENABLE')+'</button><button onclick="deleteUser('+u.id+')">DELETE</button></div>'
   ).join('')||'No accounts';
  }
 }catch(e){msg(e.message)}
}
function escapeHtml(s){
 return String(s).replace(/[&<>"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
 }[c]));
}
async function addBot(){
 try{
  const token=document.getElementById('botToken').value.trim();
  await api('/api/bots','POST',{token});
  document.getElementById('botToken').value='';
  msg('Bot added successfully');
  refresh();
 }catch(e){msg(e.message)}
}
async function removeBot(id){
 if(!confirm('Delete this bot?'))return;
 try{await api('/api/bots/'+id,'DELETE');refresh()}
 catch(e){msg(e.message)}
}
async function guilds(id){
 try{
  const g=await api('/api/bots/'+id+'/guilds');
  alert(g.map(x=>x.name).join('\\n')||'No servers found');
 }catch(e){msg(e.message)}
}
async function createUser(){
 try{
  await api('/api/users','POST',{
   username:document.getElementById('newUsername').value,
   password:document.getElementById('newPassword').value,
   role:document.getElementById('newRole').value,
   bot_limit:Number(document.getElementById('newBotLimit').value||0),
   reseller_limit:Number(document.getElementById('newResellerLimit').value||0)
  });
  msg('Account created');
  refresh();
 }catch(e){msg(e.message)}
}
async function toggleUser(id,active){
 try{await api('/api/users/'+id,'PATCH',{active});refresh()}
 catch(e){msg(e.message)}
}
async function deleteUser(id){
 if(!confirm('Delete this account and its bots?'))return;
 try{await api('/api/users/'+id,'DELETE');refresh()}
 catch(e){msg(e.message)}
}
async function logout(){
 try{await api('/api/logout','POST',{});}catch(e){}
 location.reload();
}
(async()=>{
 try{me=await api('/api/me');show()}catch(e){}
})();
</script>
</body>
</html>`);
});

app.get('/healthz', (req, res) => res.send('ok'));

const server = app.listen(PORT, () => {
  console.log('HUKUM Dashboard running on port ' + PORT);
  loadBots();
});

async function shutdown() {
  server.close();

  for (const client of clients.values()) {
    try { client.destroy(); } catch {}
  }

  clients.clear();

  try { db.close(); } catch {}

  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
