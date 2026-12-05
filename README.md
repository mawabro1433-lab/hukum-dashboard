
# HUKUM DASHBOARD
## BIG DADDY SYSTEM

A web-based dashboard for managing authorized Discord bots, accounts, permissions, voice features, music controls, and activity logs.

---

## Features

### Dashboard
- Account statistics
- Bot statistics
- Online and offline status
- Token usage overview
- Activity monitoring

### Bot Management
- Register official Discord bot accounts
- Start and stop managed bots
- Hold and activate bots
- Delete bot records
- Update bot activity

### Account Management
- Super Admin
- Admin
- Reseller
- User
- Account activation and suspension
- Token allocation
- Account expiry
- Role-based permissions

### Token Management
- Maximum 100 tokens per account
- Server-side token limit enforcement
- Admin-controlled allocation
- Reseller ownership restrictions
- Secure credential storage

### Voice Management
- Join and leave authorized voice channels
- Volume controls
- Voice status
- Supported audio processing filters

### Music Management
- Play supported audio sources
- Pause and resume
- Skip and stop
- Queue management
- Audio upload

### Announcements
- Authorized server announcements
- Preview announcements
- Controlled repeat count
- Delay settings
- Announcement history

### Security
- Login authentication
- Role-based access control
- Server-side permission checks
- Secure session handling
- Rate limiting
- Audit logs
- Encrypted credential storage

---

## Requirements

- Node.js 20 or newer
- PostgreSQL database
- Discord application and bot
- Render account or another Node.js hosting provider

---

## Project Structure

```text
hukum-dashboard/
│
├── package.json
├── server.js
├── render.yaml
├── README.md
│
└── public/
    ├── index.html
    ├── style.css
    └── script.js
```

---

## Environment Variables

Configure these variables in your hosting provider:

| Variable | Description |
|---|---|
| APP_SECRET | Strong secret used by the application |
| ADMIN_USER | Initial Super Admin username |
| ADMIN_PASSWORD | Initial Super Admin password |
| DATABASE_URL | PostgreSQL connection URL |
| NODE_ENV | Set to production |
| PORT | Hosting provider's assigned port |

Never publish environment variables, passwords, database credentials, or Discord bot tokens in GitHub.

---

## Local Installation

Install dependencies:

```bash
npm install
```

Configure the environment variables.

Start the application:

```bash
npm start
```

Open:

```text
http://localhost:3000
```

The actual port depends on the server configuration.

---

## Render Deployment

1. Push the project to GitHub.
2. Open Render.
3. Create a new Web Service.
4. Connect the GitHub repository.
5. Select the Node.js runtime.
6. Set the build command:

```bash
npm install
```

7. Set the start command:

```bash
npm start
```

8. Create a PostgreSQL database.
9. Add its connection URL as `DATABASE_URL`.
10. Add `APP_SECRET`, `ADMIN_USER`, and `ADMIN_PASSWORD`.
11. Deploy the service.

Use persistent PostgreSQL storage for application data. Do not rely on temporary local files for permanent account or credential storage.

---

## Discord Setup

1. Create an application in the Discord Developer Portal.
2. Create an official Discord bot.
3. Configure the required bot permissions.
4. Invite the bot to servers where you have permission to manage it.
5. Add the bot through the authenticated dashboard.
6. Keep the bot token private.

Only official Discord bot accounts are supported. User-account automation and self-bots are not supported.

---

## Important Security Rules

- Never share your Discord bot tokens.
- Never commit `.env` files.
- Never store passwords or bot tokens in browser local storage.
- Enforce permissions on the backend, not only in the frontend.
- Enforce the 100-token account limit on the server.
- Restrict resellers to their assigned accounts.
- Record administrative actions in audit logs.
- Use HTTPS in production.
- Rotate compromised credentials immediately.

---

## Important Implementation Note

The frontend communicates with backend API routes under `/api`.

Every route used by `public/script.js` must exist in `server.js` and enforce authentication, authorization, validation, and rate limits.

Voice filters, audio processing, and music playback also require compatible backend audio-processing and Discord voice dependencies. A frontend control alone does not implement those services.

---

## Project Branding

**Project:** HUKUM DASHBOARD  
**Brand:** BIG DADDY SYSTEM  
**Platform:** Discord Bot Management  
**Interface:** Web Dashboard  
**Deployment:** Render

---

© BIG DADDY SYSTEM
