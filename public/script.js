
'use strict';

const $ = (id) => document.getElementById(id);

let currentUser = null;
let servers = [];
let selectedGuild = null;

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || data.message || 'Request failed');
  }

  return data;
}

function showMessage(id, message, success = false) {
  const element = $(id);
  if (!element) return;

  element.textContent = message;
  element.style.color = success ? '#4ade80' : '#ff668a';
}

function showDashboard(user) {
  currentUser = user;

  $('loginPage').hidden = true;
  $('dashboardPage').hidden = false;

  const username = user.username || user.name || 'User';
  const role = String(user.role || 'user').toUpperCase();

  $('displayUsername').textContent = username;
  $('displayRole').textContent = role;
  $('accountName').textContent = username;
  $('accountRole').textContent = role;
  $('roleCard').textContent = role;

  document.querySelectorAll('.admin-only').forEach(element => {
    element.hidden = !['ADMIN', 'OWNER'].includes(role);
  });

  loadServers();
}

function showLogin() {
  currentUser = null;
  $('dashboardPage').hidden = true;
  $('loginPage').hidden = false;
}

async function checkSession() {
  try {
    const data = await api('/api/auth/me');
    showDashboard(data.user || data);
  } catch {
    showLogin();
  }
}

/* LOGIN */

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();

  const button = $('loginBtn');
  button.disabled = true;
  button.textContent = 'LOGGING IN...';

  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        username: $('username').value.trim(),
        password: $('password').value
      })
    });

    showDashboard(data.user || data);
  } catch (error) {
    showMessage('loginError', error.message);
  } finally {
    button.disabled = false;
    button.textContent = 'LOGIN TO DASHBOARD';
  }
});

/* LOGOUT */

$('logoutBtn').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({})
    });
  } catch (error) {
    console.error(error);
  }

  showLogin();
});

/* NAVIGATION */

document.querySelectorAll('.nav-btn').forEach(button => {
  button.addEventListener('click', () => {
    const section = button.dataset.section;

    document.querySelectorAll('.nav-btn').forEach(item => {
      item.classList.remove('active');
    });

    button.classList.add('active');

    document.querySelectorAll('.page-section').forEach(page => {
      page.hidden = page.id !== section;
    });

    const title = button.textContent.trim();
    $('pageTitle').textContent = title;
  });
});

/* SERVER LOADING */

async function loadServers() {
  try {
    const data = await api('/api/discord/guilds');
    servers = data.guilds || data.servers || [];

    $('serverCount').textContent = servers.length;
    $('botCount').textContent = data.botCount ?? 1;

    const list = $('serverList');
    list.replaceChildren();

    if (!servers.length) {
      list.textContent = 'No Discord servers available.';
    }

    const selects = [
      'voiceGuild',
      'musicGuild',
      'announceGuild'
    ];

    selects.forEach(id => {
      const select = $(id);
      select.replaceChildren();

      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Select Server';
      select.appendChild(placeholder);

      servers.forEach(server => {
        const option = document.createElement('option');
        option.value = server.id;
        option.textContent = server.name;
        select.appendChild(option);
      });
    });

    servers.forEach(server => {
      const item = document.createElement('div');
      item.className = 'panel';
      item.textContent = server.name;
      list.appendChild(item);
    });

  } catch (error) {
    $('serverList').textContent = error.message;
  }
}

$('refreshServers').addEventListener('click', loadServers);

/* CHANNEL LOADING */

async function loadChannels(guildId, targetId, type) {
  const select = $(targetId);

  select.replaceChildren();

  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Select Channel';
  select.appendChild(placeholder);

  if (!guildId) return;

  try {
    const data = await api(
      `/api/discord/guilds/${encodeURIComponent(guildId)}/channels`
    );

    const channels = data.channels || [];

    channels
      .filter(channel => !type || channel.type === type)
      .forEach(channel => {
        const option = document.createElement('option');
        option.value = channel.id;
        option.textContent = channel.name;
        select.appendChild(option);
      });

  } catch (error) {
    console.error(error);
  }
}

$('voiceGuild').addEventListener('change', event => {
  loadChannels(event.target.value, 'voiceChannel', 'voice');
});

$('musicGuild').addEventListener('change', event => {
  loadChannels(event.target.value, 'musicChannel', 'voice');
});

$('announceGuild').addEventListener('change', event => {
  loadChannels(event.target.value, 'announceChannel', 'text');
});

/* VOICE CONTROL */

$('joinVoice').addEventListener('click', async () => {
  try {
    await api('/api/voice/join', {
      method: 'POST',
      body: JSON.stringify({
        guildId: $('voiceGuild').value,
        channelId: $('voiceChannel').value
      })
    });

    $('voiceStatus').textContent = 'Connection request sent';
  } catch (error) {
    $('voiceStatus').textContent = error.message;
  }
});

$('leaveVoice').addEventListener('click', async () => {
  try {
    await api('/api/voice/leave', {
      method: 'POST',
      body: JSON.stringify({
        guildId: $('voiceGuild').value
      })
    });

    $('voiceStatus').textContent = 'Disconnected';
  } catch (error) {
    $('voiceStatus').textContent = error.message;
  }
});

/* MUSIC */

$('musicVolume').addEventListener('input', event => {
  $('volumeValue').textContent = `${event.target.value}%`;
});

async function musicAction(action) {
  try {
    const guildId = $('musicGuild').value;
    const channelId = $('musicChannel').value;

    await api(`/api/music/${action}`, {
      method: 'POST',
      body: JSON.stringify({
        guildId,
        channelId,
        url: $('musicUrl').value.trim(),
        volume: Number($('musicVolume').value)
      })
    });

    $('musicStatus').textContent = `${action.toUpperCase()} request successful`;
  } catch (error) {
    $('musicStatus').textContent = error.message;
  }
}

$('playMusic').addEventListener('click', () => musicAction('play'));
$('pauseMusic').addEventListener('click', () => musicAction('pause'));
$('resumeMusic').addEventListener('click', () => musicAction('resume'));
$('stopMusic').addEventListener('click', () => musicAction('stop'));

/* ANNOUNCEMENTS */

$('sendAnnouncement').addEventListener('click', async () => {
  const message = $('announceMessage').value.trim();

  if (!message) {
    showMessage('announceStatus', 'Enter announcement message');
    return;
  }

  try {
    await api('/api/announcements/send', {
      method: 'POST',
      body: JSON.stringify({
        guildId: $('announceGuild').value,
        channelId: $('announceChannel').value,
        message,
        mention: $('announceRole').value
      })
    });

    showMessage('announceStatus', 'Announcement sent successfully', true);
    $('announceMessage').value = '';

  } catch (error) {
    showMessage('announceStatus', error.message);
  }
});

/* USER MANAGEMENT */

$('createUser').addEventListener('click', async () => {
  try {
    const username = $('newUsername').value.trim();
    const password = $('newPassword').value;
    const role = $('newRole').value;

    if (!username || !password) {
      throw new Error('Enter username and password');
    }

    await api('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({ username, password, role })
    });

    showMessage('createUserStatus', 'Account created successfully', true);

    $('newUsername').value = '';
    $('newPassword').value = '';

    loadUsers();

  } catch (error) {
    showMessage('createUserStatus', error.message);
  }
});

async function loadUsers() {
  try {
    const data = await api('/api/admin/users');
    const list = $('userList');

    list.replaceChildren();

    (data.users || []).forEach(user => {
      const item = document.createElement('div');
      item.className = 'panel';

      const name = document.createElement('strong');
      name.textContent = user.username;

      const role = document.createElement('p');
      role.textContent = `Role: ${user.role}`;

      item.append(name, role);
      list.appendChild(item);
    });

  } catch (error) {
    $('userList').textContent = error.message;
  }
}

/* START */

checkSession();
