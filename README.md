
# 👑 HUKUM DASHBOARD
### BIG DADDY SYSTEM

A dark-themed Discord bot management dashboard built with Node.js, Express, SQLite and Discord.js.

---

## ✨ Features

- Secure administrator login
- Incorrect password error animation
- Successful login green tick animation
- Session-based authentication
- CSRF protection
- Password hashing with bcrypt
- Encrypted bot token storage
- Admin, Reseller and User account roles
- Account creation and management
- Feature permissions
- Bot registration and management
- Bot start and stop requests
- Activity logs
- Dashboard settings
- Responsive dark dashboard interface
- SQLite database storage

## 📁 Project Structure

```text
hukum-dashboard/
│
├── package.json
├── server.js
├── render.yaml
│
├── public/
│   ├── index.html
│   ├── style.css
│   └── script.js
│
└── README.md
```

## 💻 Requirements

- Node.js 20 or newer
- npm
- GitHub account
- Render account (for deployment)

## 🚀 Run Locally

### 1. Download the repository

```bash
git clone https://github.com/mawabro1433-lab/hukum-dashboard.git
```

### 2. Open the project

```bash
cd hukum-dashboard
```

### 3. Install dependencies

```bash
npm install
```

### 4. Configure environment variables

Create a `.env` file in the project root:

```env
NODE_ENV=development
PORT=3000
APP_SECRET=replace_with_a_random_secret_at_least_32_characters
ADMIN_USER=admin
ADMIN_PASSWORD=replace_with_a_strong_password
DATABASE_URL=./data/hukum.db
```

Use a unique, strong password. Do not publish `.env` or share your credentials.

### 5. Start the dashboard

```bash
npm start
```

Open:

```text
http://localhost:3000
```

## 🌐 Deploy on Render

1. Push the project to GitHub.
2. Open Render.
3. Choose **New → Blueprint**.
4. Connect your GitHub repository.
5. Select `hukum-dashboard`.
6. Review the deployment settings.
7. Add the required environment variables.
8. Deploy the service.

### Required environment variables

| Variable | Purpose |
|---|---|
| `NODE_ENV` | Production mode |
| `PORT` | Web server port |
| `APP_SECRET` | Session and encryption secret |
| `ADMIN_USER` | Initial administrator username |
| `ADMIN_PASSWORD` | Initial administrator password |
| `DATABASE_URL` | SQLite database file path |

For production, use a persistent disk for the SQLite database.

The included Render configuration uses:

```text
/var/data/hukum.db
```

Keep the persistent disk mounted at:

```text
/var/data
```

Never change `APP_SECRET` after storing encrypted bot tokens unless you have a proper token migration plan.

## ❤️ First Administrator

The initial administrator account is created using:

```env
ADMIN_USER=admin
ADMIN_PASSWORD=your_strong_password
```

Set these values in Render's environment settings before the first deployment.

Do not use the example password in a public deployment.

## 🔐 Security

- Passwords are hashed using bcrypt.
- Bot tokens are encrypted before database storage.
- API mutations use CSRF protection.
- Login sessions use server-side session storage.
- Helmet adds HTTP security headers.
- Never expose bot tokens in frontend code.
- Never commit `.env` files or secrets to GitHub.

If a Discord bot token is accidentally exposed, regenerate it through the Discord Developer Portal.

## ⚙️ Current Integration Status

| Feature | Status |
|---|---|
| Login and authentication | Implemented |
| Dashboard navigation | Implemented |
| Account management | Implemented |
| Feature permissions | Implemented |
| Bot registration | Implemented |
| Bot start/stop requests | Implemented in backend |
| Activity logs | Implemented |
| Settings | Implemented |
| Voice Control | Not yet integrated |
| Voice Filters | Not yet integrated |
| Music Player | Not yet integrated |
| Announcement playback | Not yet integrated |
| Live Discord server data | Not yet integrated |

The dashboard interface does not automatically make every displayed feature functional. Voice, music and announcement features require additional Discord bot and voice-service implementation.

## 🩺 Health Check

Render is configured to check:

```text
/api/health
```

Make sure this route exists in `server.js` before the static-file middleware:

```javascript
app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        service: "HUKUM DASHBOARD",
        status: "online"
    });
});
```

## 🛠️ Troubleshooting

### Dashboard does not start

Run:

```bash
npm install
npm start
```

Check the Render logs for missing environment variables or dependency errors.

### Login does not work

Check:

- `ADMIN_USER`
- `ADMIN_PASSWORD`
- `APP_SECRET`
- Render deployment logs

### Database errors

Check that the database directory exists and the persistent disk is mounted.

### Render health check fails

Confirm that `/api/health` is registered in `server.js` and returns HTTP 200.

### Bot does not connect

Check the bot token and Discord Developer Portal configuration. A saved token does not guarantee that a bot is online.

---

## 👑 BIG DADDY SYSTEM

**Project:** HUKUM DASHBOARD  
**Repository:** https://github.com/mawabro1433-lab/hukum-dashboard

Built for BIG DADDY SYSTEM.
