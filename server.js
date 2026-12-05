
'use strict';

require('dotenv').config();

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');

const {
    Client,
    GatewayIntentBits,
    ActivityType,
    ChannelType
} = require('discord.js');

const {
    joinVoiceChannel,
    getVoiceConnection
} = require('@discordjs/voice');

const app = express();
const server = http.createServer(app);
const { Server } = require('socket.io');
const io = new Server(server);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = process.env.SQLITE_PATH || path.join(DATA_DIR, 'hukum.sqlite');

const APP_SECRET = process.env.APP_SECRET;
const ADMIN_USER = process.env.ADMIN_USER;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

if (!APP_SECRET || APP_SECRET.length < 32) {
    throw new Error('APP_SECRET must be at least 32 characters.');
}

if (!ADMIN_USER || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
    throw new Error('ADMIN_USER and ADMIN_PASSWORD are required. Password must be at least 12 characters.');
}

fs.mkdirSync(DATA_DIR, { recursive: true });

const encryptionKey = crypto.scryptSync(
    APP_SECRET,
    'BIG-DADDY-HUKUM-CREDENTIALS',
    32
);

const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

// =====================================================
// DATABASE
// =====================================================

db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (
        role IN ('superadmin','admin','reseller','user')
    ),
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active','held')),
    token_limit INTEGER NOT NULL DEFAULT 0
        CHECK (token_limit BETWEEN 0 AND 100),
    expiry_date TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(created_by) REFERENCES accounts(id)
        ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS bots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    encrypted_token TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'offline'
        CHECK (status IN ('online','offline','held')),
    activity TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(owner_id) REFERENCES accounts(id)
        ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS permissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    feature TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0,
    UNIQUE(account_id, feature),
    FOREIGN KEY(account_id) REFERENCES accounts(id)
        ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS voice_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    bot_id INTEGER NOT NULL,
    volume INTEGER NOT NULL DEFAULT 50
        CHECK(volume BETWEEN 0 AND 100),
    settings TEXT NOT NULL DEFAULT '{}',
    UNIQUE(account_id, bot_id),
    FOREIGN KEY(account_id) REFERENCES accounts(id)
        ON DELETE CASCADE,
    FOREIGN KEY(bot_id) REFERENCES bots(id)
        ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    bot_id INTEGER NOT NULL,
    message TEXT NOT NULL,
    repeat_count INTEGER NOT NULL DEFAULT 1,
    delay_seconds INTEGER NOT NULL DEFAULT 30,
    status TEXT NOT NULL DEFAULT 'created',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(account_id) REFERENCES accounts(id)
        ON DELETE CASCADE,
    FOREIGN KEY(bot_id) REFERENCES bots(id)
        ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER,
    action TEXT NOT NULL,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(account_id) REFERENCES accounts(id)
        ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_bots_owner ON bots(owner_id);
CREATE INDEX IF NOT EXISTS idx_accounts_creator ON accounts(created_by);
CREATE INDEX IF NOT EXISTS idx_logs_created ON activity_logs(created_at);
`);

// =====================================================
// ENCRYPTION
// =====================================================

function encrypt(value) {
    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv(
        'aes-256-gcm',
        encryptionKey,
        iv
    );

    const encrypted = Buffer.concat([
        cipher.update(value, 'utf8'),
        cipher.final()
    ]);

    return [
        iv.toString('hex'),
        cipher.getAuthTag().toString('hex'),
        encrypted.toString('hex')
    ].join(':');
}

function decrypt(value) {
    const parts = value.split(':');

    if (parts.length !== 3) {
        throw new Error('Invalid encrypted credential.');
    }

    const [iv, tag, encrypted] = parts;

    const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        encryptionKey,
        Buffer.from(iv, 'hex')
    );

    decipher.setAuthTag(Buffer.from(tag, 'hex'));

    return Buffer.concat([
        decipher.update(Buffer.from(encrypted, 'hex')),
        decipher.final()
    ]).toString('utf8');
}

// =====================================================
// SUPER ADMIN INITIALIZATION
// =====================================================

const adminExists = db.prepare(`
    SELECT id FROM accounts
    WHERE role = 'superadmin'
    LIMIT 1
`).get();

if (!adminExists) {
    db.prepare(`
        INSERT INTO accounts
        (username, password_hash, role, token_limit)
        VALUES (?, ?, 'superadmin', 100)
    `).run(
        ADMIN_USER,
        bcrypt.hashSync(ADMIN_PASSWORD, 12)
    );

    console.log('Super Admin created.');
} else {
    console.log('Existing Super Admin preserved.');
}

// =====================================================
// EXPRESS SECURITY
// =====================================================

app.disable('x-powered-by');

app.use(helmet({
    contentSecurityPolicy: false
}));

app.use(express.json({
    limit: '100kb'
}));

app.use(express.urlencoded({
    extended: false,
    limit: '100kb'
}));

// =====================================================
// SHARED SESSION MIDDLEWARE
// =====================================================

const sessionMiddleware = session({
    name: 'hukum.sid',

    store: new SQLiteStore({
        db: 'sessions.sqlite',
        dir: DATA_DIR,
        concurrentDB: true
    }),

    secret: APP_SECRET,
    resave: false,
    saveUninitialized: false,

    cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 8 * 60 * 60 * 1000
    }
});

app.use(sessionMiddleware);

// Share the same Express session with Socket.IO.
io.engine.use(sessionMiddleware);

// =====================================================
// RATE LIMITING
// =====================================================

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false
});

app.use('/api/login', loginLimiter);

// =====================================================
// CSRF
// =====================================================

app.get('/api/csrf', (req, res) => {
    if (!req.session.csrfToken) {
        req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    }

    res.json({
        csrfToken: req.session.csrfToken
    });
});

app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        return next();
    }

    if (req.path === '/login') {
        return next();
    }

    const supplied = req.headers['x-csrf-token'];
    const expected = req.session.csrfToken;

    if (
        typeof supplied !== 'string' ||
        typeof expected !== 'string' ||
        supplied.length !== expected.length ||
        !crypto.timingSafeEqual(
            Buffer.from(supplied),
            Buffer.from(expected)
        )
    ) {
        return res.status(403).json({
            error: 'Invalid CSRF token.'
        });
    }

    next();
});

// =====================================================
// FEATURE LIST
// =====================================================

const FEATURES = [
    'botManager',
    'tokenManager',
    'serverManagement',
    'voiceControl',
    'voiceFilters',
    'musicPlayer',
    'audioUpload',
    'announcements',
    'repeatCount',
    'delaySettings'
];

// =====================================================
// HELPER FUNCTIONS
// =====================================================

function getAccount(id) {
    return db.prepare(`
        SELECT * FROM accounts WHERE id = ?
    `).get(id);
}

function getBot(id) {
    return db.prepare(`
        SELECT * FROM bots WHERE id = ?
    `).get(id);
}

function getUsedTokens(accountId) {
    return db.prepare(`
        SELECT COUNT(*) AS total
        FROM bots
        WHERE owner_id = ?
    `).get(accountId).total;
}

function publicAccount(account) {
    return {
        id: account.id,
        username: account.username,
        role: account.role,
        status: account.status,
        tokenLimit: account.token_limit,
        usedTokens: getUsedTokens(account.id),
        expiryDate: account.expiry_date,
        createdBy: account.created_by,
        createdAt: account.created_at
    };
}

function logActivity(accountId, action, details = '') {
    db.prepare(`
        INSERT INTO activity_logs
        (account_id, action, details)
        VALUES (?, ?, ?)
    `).run(
        accountId || null,
        action,
        String(details).slice(0, 500)
    );

    io.emit('activity', {
        action,
        details,
        timestamp: new Date().toISOString()
    });
}

function requireAuth(req, res, next) {
    if (!req.session.accountId) {
        return res.status(401).json({
            error: 'Login required.'
        });
    }

    const account = getAccount(req.session.accountId);

    if (!account || account.status !== 'active') {
        return req.session.destroy(() => {
            res.status(403).json({
                error: 'Account unavailable or on HOLD.'
            });
        });
    }

    if (
        account.expiry_date &&
        Date.parse(account.expiry_date) < Date.now()
    ) {
        return res.status(403).json({
            error: 'Account expired.'
        });
    }

    req.account = account;
    next();
}

function requireRoles(...roles) {
    return (req, res, next) => {
        if (!req.account || !roles.includes(req.account.role)) {
            return res.status(403).json({
                error: 'Permission denied.'
            });
        }

        next();
    };
}

function requireFeature(feature) {
    return (req, res, next) => {
        if (
            req.account.role === 'superadmin' ||
            req.account.role === 'admin'
        ) {
            return next();
        }

        const permission = db.prepare(`
            SELECT enabled
            FROM permissions
            WHERE account_id = ? AND feature = ?
        `).get(req.account.id, feature);

        if (!permission || permission.enabled !== 1) {
            return res.status(403).json({
                error: 'Feature disabled by Admin.'
            });
        }

        next();
    };
}

function canManageAccount(actor, target) {
    if (!target) return false;

    if (actor.role === 'superadmin') return true;

    if (actor.role === 'admin') {
        return target.role !== 'superadmin';
    }

    if (actor.role === 'reseller') {
        return target.role === 'user' &&
            target.created_by === actor.id;
    }

    return target.id === actor.id;
}

function canManageBot(actor, bot) {
    if (!bot) return false;

    if (
        actor.role === 'superadmin' ||
        actor.role === 'admin'
    ) {
        return true;
    }

    if (actor.id === bot.owner_id) return true;

    if (actor.role === 'reseller') {
        const owner = getAccount(bot.owner_id);

        return owner &&
            owner.role === 'user' &&
            owner.created_by === actor.id;
    }

    return false;
}

// =====================================================
// DISCORD CLIENTS
// =====================================================

const botClients = new Map();
const voiceConnections = new Map();

function stopRuntime(botId) {
    const client = botClients.get(Number(botId));

    if (client) {
        client.destroy();
        botClients.delete(Number(botId));
    }

    const voice = voiceConnections.get(Number(botId));

    if (voice) {
        voice.connection.destroy();
        voiceConnections.delete(Number(botId));
    }
}

async function startBot(bot) {
    if (bot.status === 'held') {
        throw new Error('Bot is on HOLD.');
    }

    const owner = getAccount(bot.owner_id);

    if (!owner || owner.status !== 'active') {
        throw new Error('Bot owner is unavailable.');
    }

    if (botClients.has(bot.id)) {
        return botClients.get(bot.id);
    }

    const client = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildVoiceStates
        ]
    });

    botClients.set(bot.id, client);

    client.once('ready', () => {
        db.prepare(`
            UPDATE bots
            SET status = 'online'
            WHERE id = ?
        `).run(bot.id);

        io.emit('bot-status', {
            id: bot.id,
            status: 'online',
            username: client.user.tag
        });

        logActivity(
            owner.id,
            'BOT_STARTED',
            bot.name
        );

        if (bot.activity) {
            client.user.setActivity(bot.activity, {
                type: ActivityType.Playing
            });
        }
    });

    client.on('error', error => {
        console.error(
            `Discord bot ${bot.id}:`,
            error.message
        );
    });

    client.on('shardDisconnect', () => {
        db.prepare(`
            UPDATE bots SET status = 'offline'
            WHERE id = ?
        `).run(bot.id);

        io.emit('bot-status', {
            id: bot.id,
            status: 'offline'
        });
    });

    try {
        await client.login(decrypt(bot.encrypted_token));
    } catch (error) {
        botClients.delete(bot.id);
        client.destroy();

        db.prepare(`
            UPDATE bots SET status = 'offline'
            WHERE id = ?
        `).run(bot.id);

        throw new Error(
            'Discord login failed. Check bot token and Discord availability.'
        );
    }

    return client;
}

// =====================================================
// LOGIN
// =====================================================

app.post('/api/login', (req, res) => {
    const schema = z.object({
        username: z.string().min(1).max(64),
        password: z.string().min(1).max(200)
    });

    const parsed = schema.safeParse(req.body);

    if (!parsed.success) {
        return res.status(400).json({
            error: 'Invalid login details.'
        });
    }

    const account = db.prepare(`
        SELECT * FROM accounts
        WHERE username = ?
    `).get(parsed.data.username);

    if (
        !account ||
        !bcrypt.compareSync(
            parsed.data.password,
            account.password_hash
        )
    ) {
        return res.status(401).json({
            error: 'Incorrect username or password.'
        });
    }

    if (account.status !== 'active') {
        return res.status(403).json({
            error: 'Account is on HOLD.'
        });
    }

    if (
        account.expiry_date &&
        Date.parse(account.expiry_date) < Date.now()
    ) {
        return res.status(403).json({
            error: 'Account expired.'
        });
    }

    req.session.regenerate(error => {
        if (error) {
            return res.status(500).json({
                error: 'Session creation failed.'
            });
        }

        req.session.accountId = account.id;
        req.session.csrfToken = crypto.randomBytes(32).toString('hex');

        req.session.save(saveError => {
            if (saveError) {
                return res.status(500).json({
                    error: 'Could not save session.'
                });
            }

            logActivity(account.id, 'LOGIN');

            res.json({
                success: true,
                account: publicAccount(account),
                csrfToken: req.session.csrfToken
            });
        });
    });
});

// =====================================================
// LOGOUT
// =====================================================

app.post('/api/logout', requireAuth, (req, res) => {
    const id = req.account.id;

    logActivity(id, 'LOGOUT');

    req.session.destroy(() => {
        res.clearCookie('hukum.sid');

        res.json({
            success: true
        });
    });
});

// =====================================================
// CURRENT ACCOUNT
// =====================================================

app.get('/api/me', requireAuth, (req, res) => {
    res.json({
        account: publicAccount(req.account)
    });
});

// =====================================================
// OVERVIEW
// =====================================================

app.get('/api/stats', requireAuth, (req, res) => {
    const account = req.account;

    let accounts;

    if (
        account.role === 'superadmin' ||
        account.role === 'admin'
    ) {
        accounts = db.prepare(`
            SELECT role, status, COUNT(*) AS total
            FROM accounts
            GROUP BY role, status
        `).all();
    } else if (account.role === 'reseller') {
        accounts = db.prepare(`
            SELECT role, status, COUNT(*) AS total
            FROM accounts
            WHERE id = ? OR created_by = ?
            GROUP BY role, status
        `).all(account.id, account.id);
    } else {
        accounts = db.prepare(`
            SELECT role, status, COUNT(*) AS total
            FROM accounts
            WHERE id = ?
            GROUP BY role, status
        `).all(account.id);
    }

    let bots;

    if (
        account.role === 'superadmin' ||
        account.role === 'admin'
    ) {
        bots = db.prepare(`
            SELECT status, COUNT(*) AS total
            FROM bots
            GROUP BY status
        `).all();
    } else if (account.role === 'reseller') {
        bots = db.prepare(`
            SELECT b.status, COUNT(*) AS total
            FROM bots b
            JOIN accounts a ON a.id = b.owner_id
            WHERE a.id = ? OR a.created_by = ?
            GROUP BY b.status
        `).all(account.id, account.id);
    } else {
        bots = db.prepare(`
            SELECT status, COUNT(*) AS total
            FROM bots
            WHERE owner_id = ?
            GROUP BY status
        `).all(account.id);
    }

    const result = {
        admins: 0,
        resellers: 0,
        users: 0,
        heldAccounts: 0,
        totalAccounts: 0,
        totalBots: 0,
        onlineBots: 0,
        offlineBots: 0,
        heldBots: 0,
        totalTokenCapacity: 0
    };

    for (const row of accounts) {
        result.totalAccounts += row.total;

        if (row.role === 'admin') result.admins += row.total;
        if (row.role === 'reseller') result.resellers += row.total;
        if (row.role === 'user') result.users += row.total;
        if (row.status === 'held') result.heldAccounts += row.total;
    }

    for (const row of bots) {
        result.totalBots += row.total;

        if (row.status === 'online') result.onlineBots += row.total;
        if (row.status === 'offline') result.offlineBots += row.total;
        if (row.status === 'held') result.heldBots += row.total;
    }

    if (
        account.role === 'superadmin' ||
        account.role === 'admin'
    ) {
        result.totalTokenCapacity = db.prepare(`
            SELECT COALESCE(SUM(token_limit), 0) AS total
            FROM accounts
        `).get().total;
    } else if (account.role === 'reseller') {
        result.totalTokenCapacity = db.prepare(`
            SELECT COALESCE(SUM(token_limit), 0) AS total
            FROM accounts
            WHERE id = ? OR created_by = ?
        `).get(account.id, account.id).total;
    } else {
        result.totalTokenCapacity = account.token_limit;
    }

    res.json(result);
});

// =====================================================
// ALL ACCOUNTS
// =====================================================

app.get('/api/accounts', requireAuth, (req, res) => {
    let rows;

    if (
        req.account.role === 'superadmin' ||
        req.account.role === 'admin'
    ) {
        rows = db.prepare(`
            SELECT * FROM accounts
            ORDER BY created_at DESC
        `).all();
    } else if (req.account.role === 'reseller') {
        rows = db.prepare(`
            SELECT * FROM accounts
            WHERE id = ? OR created_by = ?
            ORDER BY created_at DESC
        `).all(req.account.id, req.account.id);
    } else {
        rows = [req.account];
    }

    res.json({
        accounts: rows.map(publicAccount)
    });
});

// =====================================================
// CREATE ACCOUNT
// =====================================================

app.post(
    '/api/accounts',
    requireAuth,
    requireRoles('superadmin', 'admin', 'reseller'),
    (req, res) => {
        const schema = z.object({
            username: z.string().min(3).max(32)
                .regex(/^[a-zA-Z0-9_.-]+$/),
            password: z.string().min(12).max(100),
            role: z.enum(['admin', 'reseller', 'user']),
            tokenLimit: z.number().int().min(0).max(100).optional(),
            expiryDate: z.string().max(30).nullable().optional()
        });

        const parsed = schema.safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: 'Invalid account information.'
            });
        }

        const data = parsed.data;

        if (
            req.account.role === 'reseller' &&
            data.role !== 'user'
        ) {
            return res.status(403).json({
                error: 'Resellers can create users only.'
            });
        }

        if (
            req.account.role === 'admin' &&
            data.role !== 'user' &&
            data.role !== 'reseller'
        ) {
            return res.status(403).json({
                error: 'Admins cannot create Super Admin or Admin accounts.'
            });
        }

        if (
            data.expiryDate &&
            Number.isNaN(Date.parse(data.expiryDate))
        ) {
            return res.status(400).json({
                error: 'Invalid expiry date.'
            });
        }

        const tokenLimit =
            req.account.role === 'superadmin'
                ? (data.tokenLimit ?? 0)
                : 0;

        try {
            const result = db.prepare(`
                INSERT INTO accounts
                (
                    username,
                    password_hash,
                    role,
                    token_limit,
                    expiry_date,
                    created_by
                )
                VALUES (?, ?, ?, ?, ?, ?)
            `).run(
                data.username,
                bcrypt.hashSync(data.password, 12),
                data.role,
                tokenLimit,
                data.expiryDate || null,
                req.account.id
            );

            const created = getAccount(result.lastInsertRowid);

            logActivity(
                req.account.id,
                'ACCOUNT_CREATED',
                `${created.username} (${created.role})`
            );

            res.status(201).json({
                success: true,
                account: publicAccount(created)
            });
        } catch (error) {
            res.status(409).json({
                error: 'Username already exists.'
            });
        }
    }
);

// =====================================================
// UPDATE ACCOUNT
// =====================================================

app.patch('/api/accounts/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const target = getAccount(id);

    if (
        !Number.isInteger(id) ||
        !canManageAccount(req.account, target) ||
        target.role === 'superadmin'
    ) {
        return res.status(403).json({
            error: 'Cannot manage this account.'
        });
    }

    const schema = z.object({
        status: z.enum(['active', 'held']).optional(),
        tokenLimit: z.number().int().min(0).max(100).optional(),
        expiryDate: z.string().max(30).nullable().optional(),
        password: z.string().min(12).max(100).optional()
    }).strict();

    const parsed = schema.safeParse(req.body);

    if (!parsed.success || !Object.keys(req.body).length) {
        return res.status(400).json({
            error: 'Invalid account update.'
        });
    }

    const data = parsed.data;

    if (
        req.account.role !== 'superadmin' &&
        data.tokenLimit !== undefined
    ) {
        return res.status(403).json({
            error: 'Only Super Admin can change token limits.'
        });
    }

    if (
        data.tokenLimit !== undefined &&
        data.tokenLimit < getUsedTokens(id)
    ) {
        return res.status(400).json({
            error: 'Limit cannot be lower than current token usage.'
        });
    }

    if (
        data.expiryDate &&
        Number.isNaN(Date.parse(data.expiryDate))
    ) {
        return res.status(400).json({
            error: 'Invalid expiry date.'
        });
    }

    const update = db.transaction(() => {
        if (data.status !== undefined) {
            db.prepare(`
                UPDATE accounts SET status = ?
                WHERE id = ?
            `).run(data.status, id);

            if (data.status === 'held') {
                const ownedBots = db.prepare(`
                    SELECT id FROM bots WHERE owner_id = ?
                `).all(id);

                for (const bot of ownedBots) {
                    stopRuntime(bot.id);
                }

                db.prepare(`
                    UPDATE bots SET status = 'held'
                    WHERE owner_id = ?
                `).run(id);

                logActivity(
                    req.account.id,
                    'ACCOUNT_HELD',
                    target.username
                );
            } else {
                db.prepare(`
                    UPDATE bots SET status = 'offline'
                    WHERE owner_id = ? AND status = 'held'
                `).run(id);

                logActivity(
                    req.account.id,
                    'ACCOUNT_ACTIVATED',
                    target.username
                );
            }
        }

        if (data.tokenLimit !== undefined) {
            db.prepare(`
                UPDATE accounts SET token_limit = ?
                WHERE id = ?
            `).run(data.tokenLimit, id);

            logActivity(
                req.account.id,
                'LIMIT_CHANGED',
                `${target.username}: ${data.tokenLimit}`
            );
        }

        if (data.expiryDate !== undefined) {
            db.prepare(`
                UPDATE accounts SET expiry_date = ?
                WHERE id = ?
            `).run(data.expiryDate, id);
        }

        if (data.password !== undefined) {
            db.prepare(`
                UPDATE accounts SET password_hash = ?
                WHERE id = ?
            `).run(
                bcrypt.hashSync(data.password, 12),
                id
            );
        }
    });

    update();

    res.json({
        success: true,
        account: publicAccount(getAccount(id))
    });
});

// =====================================================
// DELETE ACCOUNT
// =====================================================

app.delete('/api/accounts/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const target = getAccount(id);

    if (
        !canManageAccount(req.account, target) ||
        target.role === 'superadmin' ||
        target.id === req.account.id
    ) {
        return res.status(403).json({
            error: 'Cannot delete this account.'
        });
    }

    const ownedBots = db.prepare(`
        SELECT id FROM bots WHERE owner_id = ?
    `).all(id);

    for (const bot of ownedBots) {
        stopRuntime(bot.id);
    }

    db.prepare(`
        DELETE FROM accounts WHERE id = ?
    `).run(id);

    logActivity(
        req.account.id,
        'ACCOUNT_DELETED',
        target.username
    );

    res.json({
        success: true
    });
});

// =====================================================
// BOT LIST
// =====================================================

app.get(
    '/api/bots',
    requireAuth,
    requireFeature('botManager'),
    (req, res) => {
        let bots;

        if (
            req.account.role === 'superadmin' ||
            req.account.role === 'admin'
        ) {
            bots = db.prepare(`
                SELECT * FROM bots
                ORDER BY created_at DESC
            `).all();
        } else if (req.account.role === 'reseller') {
            bots = db.prepare(`
                SELECT b.* FROM bots b
                JOIN accounts a ON a.id = b.owner_id
                WHERE a.id = ? OR a.created_by = ?
                ORDER BY b.created_at DESC
            `).all(req.account.id, req.account.id);
        } else {
            bots = db.prepare(`
                SELECT * FROM bots
                WHERE owner_id = ?
                ORDER BY created_at DESC
            `).all(req.account.id);
        }

        res.json({
            bots: bots.map(bot => ({
                id: bot.id,
                name: bot.name,
                ownerId: bot.owner_id,
                status: botClients.has(bot.id)
                    ? 'online'
                    : bot.status,
                activity: bot.activity,
                createdAt: bot.created_at
            })),
            tokenUsage: getUsedTokens(req.account.id),
            tokenLimit: req.account.token_limit
        });
    }
);

// =====================================================
// ADD BOT / TOKEN
// =====================================================

app.post(
    '/api/bots',
    requireAuth,
    requireFeature('tokenManager'),
    (req, res) => {
        const schema = z.object({
            name: z.string().min(2).max(50),
            token: z.string().min(30).max(200),
            ownerId: z.number().int().positive().optional()
        });

        const parsed = schema.safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: 'Invalid bot information.'
            });
        }

        const data = parsed.data;

        const ownerId = data.ownerId || req.account.id;
        const owner = getAccount(ownerId);

        if (!owner || owner.status !== 'active') {
            return res.status(400).json({
                error: 'Invalid or inactive bot owner.'
            });
        }

        if (
            ownerId !== req.account.id &&
            !canManageAccount(req.account, owner)
        ) {
            return res.status(403).json({
                error: 'Cannot assign bot to this account.'
            });
        }

        if (
            owner.role === 'superadmin' ||
            owner.role === 'admin'
        ) {
            return res.status(400).json({
                error: 'Bot assignment must target a reseller or user account.'
            });
        }

        if (getUsedTokens(ownerId) >= owner.token_limit) {
            return res.status(403).json({
                error: 'Assigned account token limit reached.'
            });
        }

        try {
            const result = db.prepare(`
                INSERT INTO bots
                (owner_id, name, encrypted_token)
                VALUES (?, ?, ?)
            `).run(
                ownerId,
                data.name,
                encrypt(data.token)
            );

            logActivity(
                req.account.id,
                'TOKEN_ADDED',
                `${data.name} assigned to ${owner.username}`
            );

            res.status(201).json({
                success: true,
                bot: {
                    id: result.lastInsertRowid,
                    name: data.name,
                    status: 'offline'
                }
            });
        } catch (error) {
            res.status(500).json({
                error: 'Could not save bot.'
            });
        }
    }
);

// =====================================================
// EDIT BOT
// =====================================================

app.patch('/api/bots/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const bot = getBot(id);

    if (!canManageBot(req.account, bot)) {
        return res.status(403).json({
            error: 'Cannot manage this bot.'
        });
    }

    const schema = z.object({
        name: z.string().min(2).max(50).optional(),
        activity: z.string().max(100).optional()
    }).strict();

    const parsed = schema.safeParse(req.body);

    if (!parsed.success || !Object.keys(req.body).length) {
        return res.status(400).json({
            error: 'Invalid bot update.'
        });
    }

    if (parsed.data.name !== undefined) {
        db.prepare(`
            UPDATE bots SET name = ?
            WHERE id = ?
        `).run(parsed.data.name, id);
    }

    if (parsed.data.activity !== undefined) {
        db.prepare(`
            UPDATE bots SET activity = ?
            WHERE id = ?
        `).run(parsed.data.activity, id);

        const client = botClients.get(id);

        if (client && client.isReady()) {
            client.user.setActivity(
                parsed.data.activity,
                { type: ActivityType.Playing }
            );
        }
    }

    logActivity(req.account.id, 'BOT_UPDATED', bot.name);

    res.json({
        success: true
    });
});

// =====================================================
// BOT ACTIONS
// =====================================================

app.post(
    '/api/bots/:id/:action',
    requireAuth,
    requireFeature('botManager'),
    async (req, res) => {
        const id = Number(req.params.id);
        const action = req.params.action;
        const bot = getBot(id);

        if (!canManageBot(req.account, bot)) {
            return res.status(403).json({
                error: 'Cannot manage this bot.'
            });
        }

        if (!['start', 'stop', 'hold', 'activate'].includes(action)) {
            return res.status(400).json({
                error: 'Invalid bot action.'
            });
        }

        try {
            if (action === 'start') {
                if (bot.status === 'held') {
                    return res.status(403).json({
                        error: 'Bot is on HOLD.'
                    });
                }

                await startBot(bot);
            }

            if (action === 'stop') {
                stopRuntime(id);

                db.prepare(`
                    UPDATE bots SET status = 'offline'
                    WHERE id = ?
                `).run(id);

                logActivity(req.account.id, 'BOT_STOPPED', bot.name);
            }

            if (action === 'hold') {
                stopRuntime(id);

                db.prepare(`
                    UPDATE bots SET status = 'held'
                    WHERE id = ?
                `).run(id);

                logActivity(req.account.id, 'BOT_HELD', bot.name);
            }

            if (action === 'activate') {
                db.prepare(`
                    UPDATE bots SET status = 'offline'
                    WHERE id = ?
                `).run(id);

                logActivity(req.account.id, 'BOT_ACTIVATED', bot.name);
            }

            res.json({
                success: true,
                action
            });
        } catch (error) {
            res.status(400).json({
                error: error.message
            });
        }
    }
);

// =====================================================
// DELETE BOT AND ENCRYPTED CREDENTIAL
// =====================================================

app.delete('/api/bots/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const bot = getBot(id);

    if (!canManageBot(req.account, bot)) {
        return res.status(403).json({
            error: 'Cannot delete this bot.'
        });
    }

    stopRuntime(id);

    db.prepare(`
        DELETE FROM bots WHERE id = ?
    `).run(id);

    logActivity(
        req.account.id,
        'TOKEN_DELETED',
        bot.name
    );

    res.json({
        success: true
    });
});

// =====================================================
// FEATURE PERMISSIONS
// =====================================================

app.get(
    '/api/accounts/:id/permissions',
    requireAuth,
    (req, res) => {
        const target = getAccount(Number(req.params.id));

        if (!canManageAccount(req.account, target)) {
            return res.status(403).json({
                error: 'Access denied.'
            });
        }

        const rows = db.prepare(`
            SELECT feature, enabled
            FROM permissions
            WHERE account_id = ?
        `).all(target.id);

        const permissions = {};

        for (const feature of FEATURES) {
            const item = rows.find(
                row => row.feature === feature
            );

            permissions[feature] = item
                ? Boolean(item.enabled)
                : false;
        }

        res.json({
            permissions
        });
    }
);

app.put(
    '/api/accounts/:id/permissions',
    requireAuth,
    requireRoles('superadmin', 'admin'),
    (req, res) => {
        const target = getAccount(Number(req.params.id));

        if (!target || target.role === 'superadmin') {
            return res.status(404).json({
                error: 'Account not found.'
            });
        }

        const schema = z.object(
            Object.fromEntries(
                FEATURES.map(feature => [
                    feature,
                    z.boolean().optional()
                ])
            )
        ).strict();

        const parsed = schema.safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: 'Invalid permissions.'
            });
        }

        const save = db.transaction(() => {
            for (const [feature, enabled] of Object.entries(parsed.data)) {
                if (enabled === undefined) continue;

                db.prepare(`
                    INSERT INTO permissions
                    (account_id, feature, enabled)
                    VALUES (?, ?, ?)
                    ON CONFLICT(account_id, feature)
                    DO UPDATE SET enabled = excluded.enabled
                `).run(
                    target.id,
                    feature,
                    enabled ? 1 : 0
                );
            }
        });

        save();

        logActivity(
            req.account.id,
            'PERMISSION_CHANGED',
            target.username
        );

        res.json({
            success: true
        });
    }
);

// =====================================================
// VOICE CHANNEL LIST
// =====================================================

app.get(
    '/api/bots/:id/servers',
    requireAuth,
    requireFeature('serverManagement'),
    async (req, res) => {
        const bot = getBot(Number(req.params.id));

        if (!canManageBot(req.account, bot)) {
            return res.status(403).json({
                error: 'Access denied.'
            });
        }

        const client = botClients.get(bot.id);

        if (!client || !client.isReady()) {
            return res.status(400).json({
                error: 'Start bot first.'
            });
        }

        const guilds = client.guilds.cache.map(guild => ({
            id: guild.id,
            name: guild.name
        }));

        res.json({ guilds });
    }
);

app.get(
    '/api/bots/:id/servers/:guildId/channels',
    requireAuth,
    requireFeature('serverManagement'),
    async (req, res) => {
        const bot = getBot(Number(req.params.id));

        if (!canManageBot(req.account, bot)) {
            return res.status(403).json({
                error: 'Access denied.'
            });
        }

        const client = botClients.get(bot.id);

        if (!client || !client.isReady()) {
            return res.status(400).json({
                error: 'Start bot first.'
            });
        }

        try {
            const guild = await client.guilds.fetch(
                req.params.guildId
            );

            const channels = await guild.channels.fetch();

            const voiceChannels = channels
                .filter(channel =>
                    channel &&
                    [
                        ChannelType.GuildVoice,
                        ChannelType.GuildStageVoice
                    ].includes(channel.type)
                )
                .map(channel => ({
                    id: channel.id,
                    name: channel.name
                }));

            res.json({
                channels: voiceChannels
            });
        } catch {
            res.status(400).json({
                error: 'Could not load channels.'
            });
        }
    }
);

// =====================================================
// VOICE JOIN
// =====================================================

app.post(
    '/api/bots/:id/voice/join',
    requireAuth,
    requireFeature('voiceControl'),
    async (req, res) => {
        const bot = getBot(Number(req.params.id));

        if (!canManageBot(req.account, bot)) {
            return res.status(403).json({
                error: 'Access denied.'
            });
        }

        const parsed = z.object({
            guildId: z.string().regex(/^\d{17,20}$/),
            channelId: z.string().regex(/^\d{17,20}$/)
        }).safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: 'Invalid server or channel ID.'
            });
        }

        const client = botClients.get(bot.id);

        if (!client || !client.isReady()) {
            return res.status(400).json({
                error: 'Start bot first.'
            });
        }

        try {
            const guild = await client.guilds.fetch(
                parsed.data.guildId
            );

            const channel = await guild.channels.fetch(
                parsed.data.channelId
            );

            if (
                !channel ||
                ![
                    ChannelType.GuildVoice,
                    ChannelType.GuildStageVoice
                ].includes(channel.type)
            ) {
                return res.status(400).json({
                    error: 'Invalid voice channel.'
                });
            }

            const member = await guild.members.fetchMe();
            const permissions = channel.permissionsFor(member);

            if (
                !permissions ||
                !permissions.has('Connect') ||
                !permissions.has('Speak')
            ) {
                return res.status(403).json({
                    error: 'Bot requires Connect and Speak permissions.'
                });
            }

            const previous = getVoiceConnection(guild.id);

            if (previous) previous.destroy();

            const connection = joinVoiceChannel({
                channelId: channel.id,
                guildId: guild.id,
                adapterCreator: guild.voiceAdapterCreator,
                selfDeaf: false
            });

            voiceConnections.set(bot.id, {
                connection,
                guildId: guild.id,
                channelId: channel.id,
                botId: bot.id
            });

            logActivity(
                req.account.id,
                'VOICE_CONNECTED',
                `${guild.name} / ${channel.name}`
            );

            res.json({
                success: true,
                guild: guild.name,
                channel: channel.name
            });
        } catch (error) {
            res.status(400).json({
                error: 'Voice connection failed.'
            });
        }
    }
);

// =====================================================
// VOICE LEAVE
// =====================================================

app.post(
    '/api/bots/:id/voice/leave',
    requireAuth,
    requireFeature('voiceControl'),
    (req, res) => {
        const bot = getBot(Number(req.params.id));

        if (!canManageBot(req.account, bot)) {
            return res.status(403).json({
                error: 'Access denied.'
            });
        }

        const voice = voiceConnections.get(bot.id);

        if (voice) {
            voice.connection.destroy();
            voiceConnections.delete(bot.id);
        }

        logActivity(
            req.account.id,
            'VOICE_DISCONNECTED',
            bot.name
        );

        res.json({
            success: true
        });
    }
);

// =====================================================
// VOICE VOLUME SETTINGS
// =====================================================

app.get(
    '/api/bots/:id/voice/settings',
    requireAuth,
    requireFeature('voiceControl'),
    (req, res) => {
        const bot = getBot(Number(req.params.id));

        if (!canManageBot(req.account, bot)) {
            return res.status(403).json({
                error: 'Access denied.'
            });
        }

        const settings = db.prepare(`
            SELECT volume, settings
            FROM voice_settings
            WHERE account_id = ? AND bot_id = ?
        `).get(req.account.id, bot.id);

        res.json({
            volume: settings ? settings.volume : 50,
            settings: settings ? JSON.parse(settings.settings) : {}
        });
    }
);

app.put(
    '/api/bots/:id/voice/settings',
    requireAuth,
    requireFeature('voiceControl'),
    (req, res) => {
        const bot = getBot(Number(req.params.id));

        if (!canManageBot(req.account, bot)) {
            return res.status(403).json({
                error: 'Access denied.'
            });
        }

        const parsed = z.object({
            volume: z.number().int().min(0).max(100)
        }).safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: 'Volume must be between 0 and 100.'
            });
        }

        db.prepare(`
            INSERT INTO voice_settings
            (account_id, bot_id, volume)
            VALUES (?, ?, ?)
            ON CONFLICT(account_id, bot_id)
            DO UPDATE SET volume = excluded.volume
        `).run(
            req.account.id,
            bot.id,
            parsed.data.volume
        );

        res.json({
            success: true,
            volume: parsed.data.volume
        });
    }
);

// =====================================================
// ANNOUNCEMENT RECORDS
// =====================================================

app.get(
    '/api/announcements',
    requireAuth,
    requireFeature('announcements'),
    (req, res) => {
        const rows = db.prepare(`
            SELECT * FROM announcements
            WHERE account_id = ?
            ORDER BY id DESC
            LIMIT 100
        `).all(req.account.id);

        res.json({
            announcements: rows
        });
    }
);

app.post(
    '/api/announcements',
    requireAuth,
    requireFeature('announcements'),
    (req, res) => {
        const parsed = z.object({
            botId: z.number().int().positive(),
            message: z.string().min(1).max(500),
            count: z.number().int().min(1).max(5),
            delay: z.number().int().min(30).max(3600)
        }).safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: 'Invalid announcement settings.'
            });
        }

        const bot = getBot(parsed.data.botId);

        if (!canManageBot(req.account, bot)) {
            return res.status(403).json({
                error: 'Cannot use this bot.'
            });
        }

        const result = db.prepare(`
            INSERT INTO announcements
            (
                account_id,
                bot_id,
                message,
                repeat_count,
                delay_seconds
            )
            VALUES (?, ?, ?, ?, ?)
        `).run(
            req.account.id,
            bot.id,
            parsed.data.message,
            parsed.data.count,
            parsed.data.delay
        );

        logActivity(
            req.account.id,
            'ANNOUNCEMENT_CREATED',
            `Announcement ${result.lastInsertRowid}`
        );

        res.status(201).json({
            success: true,
            id: result.lastInsertRowid,
            note: 'Announcement saved. Voice TTS playback requires an audio provider integration.'
        });
    }
);

// =====================================================
// ACTIVITY LOGS
// =====================================================

app.get('/api/logs', requireAuth, (req, res) => {
    let logs;

    if (
        req.account.role === 'superadmin' ||
        req.account.role === 'admin'
    ) {
        logs = db.prepare(`
            SELECT l.*, a.username
            FROM activity_logs l
            LEFT JOIN accounts a ON a.id = l.account_id
            ORDER BY l.id DESC
            LIMIT 200
        `).all();
    } else {
        logs = db.prepare(`
            SELECT l.*, a.username
            FROM activity_logs l
            LEFT JOIN accounts a ON a.id = l.account_id
            WHERE l.account_id = ?
            ORDER BY l.id DESC
            LIMIT 200
        `).all(req.account.id);
    }

    res.json({
        logs
    });
});

// =====================================================
// SOCKET.IO AUTHENTICATION
// =====================================================

io.use((socket, next) => {
    const accountId = socket.request.session?.accountId;

    if (!accountId) {
        return next(new Error('Authentication required.'));
    }

    const account = getAccount(accountId);

    if (!account || account.status !== 'active') {
        return next(new Error('Account unavailable.'));
    }

    if (
        account.expiry_date &&
        Date.parse(account.expiry_date) < Date.now()
    ) {
        return next(new Error('Account expired.'));
    }

    socket.accountId = account.id;
    next();
});

io.on('connection', socket => {
    socket.emit('connected', {
        success: true
    });

    socket.on('disconnect', () => {
        console.log(`Dashboard client disconnected: ${socket.id}`);
    });
});

// =====================================================
// FRONTEND
// =====================================================

app.use(express.static(
    path.join(__dirname, 'public')
));

app.get('/', (req, res) => {
    res.sendFile(
        path.join(__dirname, 'public', 'index.html')
    );
});

// =====================================================
// API 404
// =====================================================

app.use('/api', (req, res) => {
    res.status(404).json({
        error: 'API endpoint not found.'
    });
});

// =====================================================
// ERROR HANDLING
// =====================================================

app.use((error, req, res, next) => {
    console.error('Server error:', error.message);

    if (res.headersSent) {
        return next(error);
    }

    res.status(500).json({
        error: 'Internal server error.'
    });
});

// =====================================================
// START SERVER
// =====================================================

server.listen(PORT, '0.0.0.0', () => {
    console.log('====================================');
    console.log('       HUKUM DASHBOARD');
    console.log('       BIG DADDY SYSTEM');
    console.log('====================================');
    console.log(`Server running on port ${PORT}`);
});

// =====================================================
// GRACEFUL SHUTDOWN
// =====================================================

function shutdown() {
    console.log('Shutting down HUKUM DASHBOARD...');

    for (const botId of botClients.keys()) {
        stopRuntime(botId);
    }

    io.close();

    server.close(() => {
        db.close();
        process.exit(0);
    });

    setTimeout(() => {
        process.exit(1);
    }, 10000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
