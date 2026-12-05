
# HUKUM DASHBOARD

### BIG DADDY SYSTEM

A premium Discord Bot Management Dashboard built with Node.js, Express, SQLite, Discord.js and a responsive web interface.

---

## Project Information

| Property | Value |
|---|---|
| Project | HUKUM DASHBOARD |
| Brand | BIG DADDY SYSTEM |
| Runtime | Node.js |
| Backend | Express.js |
| Database | SQLite |
| Discord Library | discord.js |
| Frontend | HTML, CSS, JavaScript |
| Hosting | Render |

## Features

### Authentication
- Admin login
- Secure password verification
- HTTP-only session cookies
- CSRF protection
- Login and logout
- Animated login success and error feedback

### Dashboard
- Overview statistics
- Bot status
- Online and offline information
- Activity logs
- Settings interface

### Bot Management
- Add official Discord bots
- Secure token storage
- Start bots
- Stop bots
- Delete bots
- Refresh bot status

### Security
- Password hashing
- Encrypted bot credentials
- Server-side authentication
- Session protection
- CSRF validation
- Rate limiting
- Never return bot tokens to frontend
- Never store passwords or bot tokens in browser storage

### Interface
- Premium black and purple design
- Neon pink highlights
- Cyan accents
- Responsive sidebar
- Desktop and mobile support
- Animated login screen
- Dashboard navigation

---

## Repository Structure

```text
hukum-dashboard/
│
├── public/
│   ├── index.html
│   ├── script.js
│   └── style.css
│
├── README.md
├── package.json
├── render.yaml
└── server.js
```

---

## Requirements

- Node.js 20 or newer
- npm
- GitHub account
- Render account
- Official Discord Developer Application

## Local Installation

Clone the repository:

```bash
git clone https://github.com/mawabro1433-lab/hukum-dashboard.git
```

Open the project:

```bash
cd hukum-dashboard
```

Install dependencies:

```bash
npm install
```

Create a `.env` file in the project root.

Configure:

```env
APP_SECRET=your-long-random-secret
ADMIN_USER=admin
ADMIN_PASSWORD=your-strong-password
PORT=3000
DATABASE_URL=
```

Use a unique, randomly generated APP_SECRET and a strong administrator password.

Never upload `.env` to GitHub.

Start the dashboard:

```bash
npm start
```

Open:

```text
http://localhost:3000
```

---

## Discord Bot Setup

1. Open the Discord Developer Portal.
2. Create a Discord application.
3. Open the Bot section.
4. Create an official bot.
5. Copy its bot token.
6. Open HUKUM Dashboard.
7. Sign in.
8. Open Bot Manager.
9. Enter the bot name and official bot token.
10. Save the bot.

Never use personal Discord account tokens or self-bots.

The bot requires the appropriate Discord permissions and intents for its configured functionality.

---

## Environment Variables

| Variable | Purpose |
|---|---|
| APP_SECRET | Session and application security |
| ADMIN_USER | Initial administrator username |
| ADMIN_PASSWORD | Initial administrator password |
| PORT | Web server port |
| DATABASE_URL | Database connection configuration |

Keep all credentials private.

---

## Render Deployment

1. Push the project to GitHub.
2. Open Render.
3. Select New Web Service.
4. Connect the existing GitHub repository.
5. Select the Node.js runtime.
6. Set the build command:

```bash
npm install
```

7. Set the start command:

```bash
npm start
```

8. Configure environment variables.
9. Configure persistent database storage.
10. Deploy the service.

### Persistent Storage

SQLite database files must be stored on a persistent Render disk.

If using a Render persistent disk, configure the database location to use the mounted disk path.

Do not store production database files in temporary deployment storage.

For PostgreSQL deployments, the backend must use a PostgreSQL-compatible database adapter.

---

## Security Rules

- Do not publish Discord bot tokens.
- Do not commit `.env` files.
- Use HTTPS in production.
- Use strong passwords.
- Keep APP_SECRET private.
- Use official Discord bot applications.
- Do not use personal user-account tokens.
- Keep database backups secure.
- Never expose secret values through API responses.

---

## API Overview

The frontend communicates with the backend using these API routes:

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/health` | GET | Health check |
| `/api/csrf` | GET | CSRF token |
| `/api/login` | POST | Login |
| `/api/me` | GET | Current session |
| `/api/logout` | POST | Logout |
| `/api/overview` | GET | Dashboard statistics |
| `/api/bots` | GET | List bots |
| `/api/bots` | POST | Add bot |
| `/api/bots/:id/start` | POST | Start bot |
| `/api/bots/:id/stop` | POST | Stop bot |
| `/api/bots/:id` | DELETE | Delete bot |
| `/api/logs` | GET | Activity logs |
| `/api/settings` | GET | Read settings |
| `/api/settings` | PUT | Update settings |

All protected requests require an authenticated session and CSRF protection where applicable.

---

## Current Implementation Scope

The current backend/frontend integration covers:

- Authentication
- Session management
- Overview statistics
- Encrypted bot-token storage
- Basic bot lifecycle management
- Activity logs
- Settings

The following require additional backend routes, database models and service integrations before they can be considered operational:

- Full Admin, Reseller and User account management
- Individual token limits and assignments
- Feature permission enforcement
- Account expiry and hold management
- Discord server and voice-channel management
- Voice filters and audio processing
- Music queue and playback
- Text-to-speech announcements
- Audio uploads and processing

A frontend control alone does not implement these services.

---

## Development Check

Run:

```bash
npm run check
```

Start:

```bash
npm start
```

Check:

```text
/api/health
```

---

## Branding

**HUKUM DASHBOARD**

**BIG DADDY SYSTEM**

Built for official Discord bot management.
