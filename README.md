# HUKUM Dashboard

A responsive black-and-purple website for managing an **official Discord bot**. Includes server/channel discovery, voice join/leave, music playback from supported YouTube/direct HTTPS audio URLs, announcements, and Admin/Reseller/Customer accounts.

## Render deployment

1. Extract this ZIP and upload the `hukum` folder contents to a new GitHub repository.
2. In Render choose **New + → Blueprint**, then connect that repository. Render reads `render.yaml`.
3. In the Render service's **Environment** tab, set:
   - `ADMIN_PASSWORD` = `HUKUM1433` (change it to a unique password before sharing the dashboard)
   - `DISCORD_BOT_TOKEN` = your official Discord application's **Bot Token**
4. Deploy. Open the generated `https://...onrender.com` URL.
5. Login: username `HUKUM`; password is the `ADMIN_PASSWORD` value you set.

The Blueprint uses a small persistent disk for SQLite. Render persistent disks require a paid web-service plan. Do not remove the disk or the database can be lost on redeploy.

## Discord bot setup

1. Open https://discord.com/developers/applications and create an application.
2. Open **Bot** and create/reset the bot token. Keep it private; only paste it into Render Environment Variables.
3. In **OAuth2 → URL Generator**, select scopes `bot` and `applications.commands` if you later add slash commands. For this dashboard select bot permissions:
   - View Channels
   - Send Messages
   - Connect
   - Speak
4. Use the generated invite URL to add the bot to your server.
5. Enable the bot's required voice permissions in the server/channel permission settings.
6. Restart/redeploy the Render service after setting the token.

The bot must already be a member of each server it should display. The dashboard never asks for personal Discord account tokens or passwords.

## Features

- Server list from the bot's actual Discord guild membership.
- Channel categories, text channels, voice channels and stages.
- Join / Leave voice controls.
- Music controls: play supported YouTube URLs or direct HTTPS audio URLs, pause, resume, stop, volume (0–200%). YouTube extraction can fail if YouTube blocks automated playback; the dashboard reports the error.
- Announcements to a selected text channel, with permission checks and mention parsing disabled.
- One Super Admin (`HUKUM`), Resellers and Customers. Admin can create a maximum of 100 combined reseller/customer accounts. Resellers can create customers up to their assigned limit.

## Local run

```bash
npm install
cp .env.example .env
# Set SESSION_SECRET, ADMIN_PASSWORD and DISCORD_BOT_TOKEN in .env
npm start
```
Open http://localhost:3000.

## Security notes

- Use a long unique `SESSION_SECRET` and change the initial admin password before inviting other users.
- Never put the bot token in frontend code, GitHub, screenshots or chat.
- The volume slider is capped at 200% (2x gain); perceived loudness depends on the source and Discord.
