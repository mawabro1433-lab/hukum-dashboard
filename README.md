
# 👑 HUKUM DASHBOARD

### BIG DADDY SYSTEM

A Discord account-based dashboard built with Node.js, Express, Discord OAuth2 and SQLite sessions.

---

## ✨ Features

- Discord OAuth2 authentication
- Secure session cookies
- Login and logout
- Dashboard overview
- Discord server listing
- Responsive sidebar
- Mobile-friendly interface
- Black and purple glass UI
- Activity and management module placeholders

## 📁 Project Structure

```text
hukum-dashboard/
│
├── public/
│   ├── index.html
│   ├── style.css
│   └── script.js
│
├── data/
│
├── package.json
├── server.js
├── render.yaml
├── .env
├── .gitignore
└── README.md
```

## 💻 Requirements

- Node.js 20 or newer
- npm
- Discord Developer Application
- Render account (for hosting)

## 📦 Installation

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

Start the dashboard:

```bash
npm start
```

Open:

```text
http://localhost:3000
```

## 🔐 Discord OAuth2 Setup

1. Open https://discord.com/developers/applications
2. Create or select your Discord application.
3. Open OAuth2 settings.
4. Add your redirect URL:

```text
https://YOUR-DOMAIN/auth/discord/callback
```

5. Save the changes.
6. Copy your Client ID and Client Secret.

## ⚙️ Environment Variables

Configure these variables in your hosting provider:

```env
NODE_ENV=production
SESSION_SECRET=YOUR_LONG_RANDOM_SECRET
DISCORD_CLIENT_ID=YOUR_DISCORD_CLIENT_ID
DISCORD_CLIENT_SECRET=YOUR_DISCORD_CLIENT_SECRET
DISCORD_REDIRECT_URI=https://YOUR-DOMAIN/auth/discord/callback
```

Never publish your Client Secret or SESSION_SECRET.

## 🚀 Render Deployment

1. Push your project to GitHub.
2. Open https://render.com
3. Create a new Web Service.
4. Connect your GitHub repository.
5. Select Node as the runtime.
6. Build command:

```bash
npm install
```

7. Start command:

```bash
npm start
```

8. Add the environment variables.
9. Deploy the service.

## 🔗 API Routes

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/api/csrf-token` | CSRF token |
| GET | `/auth/discord` | Start Discord login |
| GET | `/auth/discord/callback` | OAuth callback |
| GET | `/api/me` | Current user |
| GET | `/api/dashboard` | Dashboard data |
| GET | `/api/servers/:id` | Server details |
| POST | `/api/logout` | Logout |

## 🛡️ Security

- HTTP-only session cookies
- SameSite cookie protection
- OAuth state validation
- CSRF protection
- Rate limiting
- Helmet security headers
- No passwords or Discord tokens in frontend responses

## ⚠️ Development Status

The current source provides the authentication foundation and dashboard interface.

Bot management, token management, reseller management, voice control, music playback, permissions and activity logs still require their own backend implementations.

## 👑 Credits

**HUKUM DASHBOARD**

**BIG DADDY SYSTEM**

Built for Discord community management.
