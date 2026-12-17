'use strict';
const { app, BrowserWindow, Menu, Tray, nativeImage, session, shell, dialog, net, powerMonitor, ipcMain } = require('electron');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const nodeNet = require('node:net');
const path = require('node:path');
const { autoUpdater } = require('electron-updater');
const { ReleaseProvider } = require('./release-provider');

app.setName('LoMu');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const TOKEN = crypto.randomBytes(24).toString('hex');
let port = 0;
let server = null;
let win = null;
let tray = null;
let quitting = false;
const showWin = () => {
  if (!win) return;
  win.show();
  win.focus();
};

const serverDir = app.isPackaged ? path.join(process.resourcesPath, 'server') : path.join(__dirname, 'build', 'server');
const iconPath = path.join(__dirname, 'build', 'icon.png');
const mac = process.platform === 'darwin';
const RELEASES = 'https://github.com/lokeshramchand-ctrl/LoMu/releases/latest';
const userData = () => app.getPath('userData');
const base = () => `http://127.0.0.1:${port}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = nodeNet.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

function call(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(base() + urlPath, { method, headers: { 'x-lomu-local': TOKEN, 'content-type': 'application/json' }, timeout: 3000 }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

async function startServer() {
  const entry = JSON.parse(fs.readFileSync(path.join(serverDir, 'entry.json'), 'utf8')).entry;
  const serverJs = path.join(serverDir, entry);
  port = await freePort();
  fs.mkdirSync(path.join(userData(), 'logs'), { recursive: true });
  const log = fs.createWriteStream(path.join(userData(), 'logs', 'server.log'), { flags: 'a' });
  server = spawn(process.execPath, ['--max-http-header-size=131072', serverJs], {
    cwd: path.dirname(serverJs),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      ...(process.env.LOMU_SERVER_NODE_OPTIONS ? { NODE_OPTIONS: process.env.LOMU_SERVER_NODE_OPTIONS } : {}),
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      LOMU_LOCAL_TOKEN: TOKEN,
      LOMU_DATA_DIR: path.join(userData(), 'data'),
      LOMU_CACHE_DIR: path.join(userData(), 'yt-cache'),
      LOMU_AUDIO_CACHE_DIR: path.join(userData(), 'audio'),
      LOMU_REGION: process.env.LOMU_REGION || 'IN',
    },
  });
  server.stdout.pipe(log);
  server.stderr.pipe(log);
  server.on('exit', (code) => {
    server = null;
    if (!quitting) {
      dialog.showErrorBox('LoMu', `LoMu's built-in server stopped, so the app has to close. Open LoMu again to restart it. If this keeps happening, the details are in ${path.join(userData(), 'logs', 'server.log')} (LoMu menu, Open server log).`);
      quitting = true;
      app.quit();
    }
  });
  const deadline = Date.now() + 60_000;
  for (;;) {
    if (!server) throw new Error('server exited during start-up');
    try {
      if ((await call('GET', '/api/auth/status')) === 200) return;
    } catch {
    }
    if (Date.now() > deadline) throw new Error('server did not start in time');
    await new Promise((r) => setTimeout(r, 250));
  }
}

const statePath = () => path.join(userData(), 'window.json');
function loadState() {
  try {
    return JSON.parse(fs.readFileSync(statePath(), 'utf8'));
  } catch {
    return {};
  }
}
function saveState() {
  if (!win || win.isDestroyed()) return;
  try {
    fs.writeFileSync(statePath(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {
  }
}

const SPLASH =
  'data:text/html;charset=utf-8,' +
  encodeURIComponent(
    '<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0b0b0c;color:#a0a0a6;font:14px system-ui;-webkit-app-region:drag"><style>@keyframes s{to{transform:rotate(360deg)}}</style><div style="text-align:center"><div style="font-size:26px;color:#f5f5f6;margin-bottom:16px;font-weight:700;font-family:system-ui">LoMu</div><div style="width:22px;height:22px;margin:0 auto 14px;border:2px solid #333;border-top-color:#f5f5f6;border-radius:50%;animation:s .8s linear infinite"></div>Getting your music ready…</div></body>',
  );

function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    width: st.width || 1280,
    height: st.height || 820,
    x: st.x,
    y: st.y,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0b0b0c',
    titleBarStyle: 'hidden',
    ...(mac ? { trafficLightPosition: { x: 18, y: 14 } } : { titleBarOverlay: { color: '#00000000', symbolColor: '#e6e6e8', height: 32 } }),
    autoHideMenuBar: true,
    icon: iconPath,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, preload: path.join(__dirname, 'preload.js') },
  });
  if (st.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', (e) => {
    saveState();
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  const local = (u) => u.startsWith(base());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && !local(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!local(url) && !url.startsWith('data:')) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  win.loadURL(SPLASH);
}

function createTray() {
  const img = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('LoMu');
  const show = showWin;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open LoMu', click: show },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
  tray.on('click', show);
}

function createMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }],
      },
      {
        label: 'LoMu',
        submenu: [
          { label: `Check for updates (version ${app.getVersion()})`, click: checkForUpdatesNow },
          { label: 'Open data folder', click: () => shell.openPath(userData()) },
          { label: 'Open server log', click: () => shell.openPath(path.join(userData(), 'logs', 'server.log')) },
          { type: 'separator' },
          { label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() },
        ],
      },
    ]),
  );
}

let updateReady = null;
let manualCheck = false;
let upd = { state: 'idle', version: null, percent: 0, error: null };
const updLog = (m) => {
  try {
    fs.appendFileSync(path.join(userData(), 'logs', 'updater.log'), `${new Date().toISOString()} ${m}
`);
  } catch {
  }
};

function offerRestart(version) {
  dialog
    .showMessageBox(win && !win.isDestroyed() ? win : undefined, {
      type: 'info',
      buttons: [mac ? 'Download' : 'Restart now', 'Later'],
      defaultId: 0,
      title: 'LoMu update',
      message: `LoMu ${version} is ${mac ? 'available' : 'ready'}`,
      detail: mac
        ? 'Download the new version and drag LoMu into Applications. Your library and settings are kept.'
        : 'Restart to update. If you choose Later, it installs when you next quit LoMu.',
    })
    .then(({ response }) => {
      if (response !== 0) return;
      if (mac) return shell.openExternal(RELEASES);
      quitting = true;
      autoUpdater.quitAndInstall(true, true);
    });
}

function setupUpdates() {
  if (!app.isPackaged) return;
  autoUpdater.setFeedURL({ provider: 'custom', updateProvider: ReleaseProvider });
  autoUpdater.disableDifferentialDownload = true;
  autoUpdater.autoDownload = !mac;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = { info: updLog, warn: updLog, error: updLog, debug: () => {} };
  autoUpdater.on('checking-for-update', () => { if (!updateReady) upd = { ...upd, state: 'checking', error: null }; });
  autoUpdater.on('download-progress', (p) => { upd = { ...upd, state: 'downloading', percent: Math.round(p.percent || 0) }; });
  autoUpdater.on('update-available', (i) => {
    upd = { ...upd, state: 'downloading', version: i.version, percent: 0 };
    updLog(`update ${i.version} found`);
    if (mac) {
      updateReady = i.version;
      upd = { ...upd, state: 'ready', percent: 100 };
      if (manualCheck) offerRestart(i.version);
      manualCheck = false;
    }
  });
  autoUpdater.on('update-not-available', () => {
    upd = { ...upd, state: 'latest' };
    if (manualCheck) dialog.showMessageBox({ type: 'info', message: `LoMu ${app.getVersion()} is the latest version.` });
    manualCheck = false;
  });
  autoUpdater.on('update-downloaded', (i) => {
    updateReady = i.version;
    upd = { ...upd, state: 'ready', version: i.version, percent: 100 };
    if (manualCheck) offerRestart(i.version);
    manualCheck = false;
  });
  autoUpdater.on('error', (e) => {
    updLog(`error: ${e && e.message ? e.message : e}`);
    upd = { ...upd, state: 'error', error: 'Could not check for updates. Check your internet connection and try again.' };
    if (manualCheck) dialog.showMessageBox({ type: 'warning', message: 'Could not check for updates', detail: 'Check your internet connection and try again in a moment.' });
    manualCheck = false;
  });
  const check = () => autoUpdater.checkForUpdates().catch((e) => updLog(`check failed: ${e && e.message}`));
  setTimeout(check, 15_000);
  setInterval(check, 30 * 60_000);
}

function checkForUpdatesNow() {
  if (!app.isPackaged) {
    dialog.showMessageBox({ type: 'info', message: 'Updates are only available in the installed version of LoMu.' });
    return;
  }
  if (updateReady) return offerRestart(updateReady);
  manualCheck = true;
  autoUpdater.checkForUpdates().catch(() => {
    manualCheck = false;
    dialog.showMessageBox({ type: 'warning', message: 'Could not check for updates', detail: 'Check your internet connection and try again in a moment.' });
  });
}

const fromApp = (e) => !!port && (e.senderFrame?.url ?? '').startsWith(base() + '/');
const updateStatus = () => ({ current: app.getVersion(), packaged: app.isPackaged, ...upd });
ipcMain.on('chrome:dark', (e, dark) => {
  if (fromApp(e) && win && process.platform !== 'darwin') win.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#e6e6e8' : '#26262a', height: 32 });
});
ipcMain.handle('update:status', (e) => (fromApp(e) ? updateStatus() : null));
ipcMain.handle('update:check', async (e) => {
  if (!fromApp(e) || !app.isPackaged || updateReady || upd.state === 'downloading') return fromApp(e) ? updateStatus() : null;
  await autoUpdater.checkForUpdates().catch(() => {});
  return updateStatus();
});
ipcMain.handle('update:install', (e) => {
  if (!fromApp(e) || !updateReady) return false;
  if (mac) {
    shell.openExternal(RELEASES);
    return true;
  }
  quitting = true;
  autoUpdater.quitAndInstall(true, true);
  return true;
});

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    showWin();
  }
});
app.on('activate', showWin);

app.on('before-quit', () => {
  quitting = true;
  saveState();
});
app.on('will-quit', () => {
  if (server) server.kill();
});
app.on('window-all-closed', () => {
});

app.whenReady().then(async () => {
  createMenu();
  createWindow();
  createTray();
  setupUpdates();
  try {
    await startServer();
  } catch (e) {
    quitting = true;
    dialog.showErrorBox('LoMu could not start', `Something went wrong while starting LoMu. Close any other copy of LoMu and try again. If it keeps happening, open the server log from the LoMu menu next time.

${String(e && e.message ? e.message : e)}`);
    app.quit();
    return;
  }

  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${base()}/*`] }, (details, cb) => {
    details.requestHeaders['x-lomu-local'] = TOKEN;
    cb({ requestHeaders: details.requestHeaders });
  });
  win.loadURL(base() + '/');

  let online = net.isOnline();
  setInterval(() => {
    const now = net.isOnline();
    if (now && !online) call('POST', '/api/hub', { action: 'sync' }).catch(() => {});
    online = now;
  }, 10_000);
  powerMonitor.on('resume', () => setTimeout(() => call('POST', '/api/hub', { action: 'sync' }).catch(() => {}), 3000));
});
