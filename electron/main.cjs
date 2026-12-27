const { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog, Notification, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

// Single instance lock so launching TShocker again restores the tray window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let tray = null;
let embeddedServer = null;
let serverUrl = '';
let isQuitting = false;
let trayNotifiedOnce = false;
let trayStatusText = 'No servers running';

const userDataRoot = path.join(app.getPath('appData'), 'TShocker');
const desktopSettingsPath = path.join(userDataRoot, 'desktop-settings.json');

function readDesktopSettings() {
  try {
    if (fs.existsSync(desktopSettingsPath)) {
      const parsed = JSON.parse(fs.readFileSync(desktopSettingsPath, 'utf8'));
      return {
        minimizeToTray: parsed.minimizeToTray !== false,
        startWithWindows: Boolean(parsed.startWithWindows),
        autoCheckUpdates: parsed.autoCheckUpdates !== false,
        browserAccessEnabled: Boolean(parsed.browserAccessEnabled),
        browserAccessPort: Number(parsed.browserAccessPort) || 47821,
        browserAccessPasscode: String(parsed.browserAccessPasscode || ''),
      };
    }
  } catch {}
  return {
    minimizeToTray: true,
    startWithWindows: false,
    autoCheckUpdates: true,
    browserAccessEnabled: false,
    browserAccessPort: 47821,
    browserAccessPasscode: '',
  };
}

function writeDesktopSettings(next) {
  const merged = { ...readDesktopSettings(), ...next };
  fs.mkdirSync(userDataRoot, { recursive: true });
  fs.writeFileSync(desktopSettingsPath, JSON.stringify(merged, null, 2), 'utf8');
  try {
    app.setLoginItemSettings({ openAtLogin: Boolean(merged.startWithWindows) });
  } catch {}
  updateTrayMenu();
  return merged;
}

function getIconPath() {
  const prodIcon = path.join(process.resourcesPath, 'icon.ico');
  if (app.isPackaged && fs.existsSync(prodIcon)) return prodIcon;
  const devIcon = path.join(__dirname, '..', 'build', 'icon.ico');
  if (fs.existsSync(devIcon)) return devIcon;
  const pngIcon = path.join(__dirname, '..', 'build', 'icon.png');
  return fs.existsSync(pngIcon) ? pngIcon : undefined;
}

function showMainWindow() {
  if (!mainWindow) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function updateTrayMenu() {
  if (!tray) return;
  const settings = readDesktopSettings();
  const menu = Menu.buildFromTemplate([
    { label: `TShocker v${app.getVersion()}`, enabled: false },
    { label: trayStatusText, enabled: false },
    { type: 'separator' },
    { label: 'Open TShocker', click: () => showMainWindow() },
    {
      label: 'Open Console in Browser',
      click: () => {
        if (serverUrl) shell.openExternal(serverUrl);
      },
    },
    {
      label: 'Check for Updates',
      click: () => {
        showMainWindow();
        mainWindow?.webContents.send('tshocker:open-updates');
      },
    },
    {
      label: 'Open Server Data Folder',
      click: () => shell.openPath(userDataRoot),
    },
    { type: 'separator' },
    {
      label: 'Minimize to Tray on Close',
      type: 'checkbox',
      checked: settings.minimizeToTray,
      click: (item) => writeDesktopSettings({ minimizeToTray: item.checked }),
    },
    {
      label: 'Start with Windows',
      type: 'checkbox',
      checked: settings.startWithWindows,
      click: (item) => writeDesktopSettings({ startWithWindows: item.checked }),
    },
    { type: 'separator' },
    {
      label: 'Quit TShocker (Stop Servers)',
      click: async () => {
        isQuitting = true;
        await shutdownCleanly();
        app.quit();
      },
    },
  ]);
  tray.setToolTip(`TShocker v${app.getVersion()} — ${trayStatusText}`);
  tray.setContextMenu(menu);
}

function createTray() {
  const iconPath = getIconPath();
  let img = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  if (!img.isEmpty() && process.platform === 'win32') {
    img = img.resize({ width: 16, height: 16 });
  }
  tray = new Tray(img);
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  updateTrayMenu();
}

function createMainWindow() {
  const iconPath = getIconPath();
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1020,
    minHeight: 680,
    title: `TShocker v${app.getVersion()}`,
    backgroundColor: '#0d1117',
    show: false,
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.removeMenu();
  mainWindow.loadURL(serverUrl);

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('close', (event) => {
    const settings = readDesktopSettings();
    if (!isQuitting && settings.minimizeToTray) {
      event.preventDefault();
      mainWindow?.hide();
      if (!trayNotifiedOnce && Notification.isSupported()) {
        trayNotifiedOnce = true;
        try {
          new Notification({
            title: 'TShocker is still running',
            body: 'Minimized to the system tray. Your Terraria servers stay online in the background.',
            icon: getIconPath(),
          }).show();
        } catch {}
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // External links open in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(serverUrl)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });
}

async function startBackend() {
  fs.mkdirSync(userDataRoot, { recursive: true });
  const settings = readDesktopSettings();
  const bindHost = settings.browserAccessEnabled ? '0.0.0.0' : '127.0.0.1';
  const bindPort = settings.browserAccessPort || 47821;

  process.env.TSHOCKER_DATA_DIR = userDataRoot;
  process.env.TSHOCKER_DESKTOP = '1';
  process.env.NODE_ENV = 'production';
  process.env.TSHOCKER_ACTIVE_HOST = bindHost;
  if (settings.browserAccessPasscode) {
    process.env.TSHOCK_STUDIO_PASSCODE = settings.browserAccessPasscode;
  }

  const bundlePath = path.join(__dirname, '..', 'dist-server', 'server.cjs');
  const distDir = path.join(__dirname, '..', 'dist');
  const backend = require(bundlePath);
  embeddedServer = await backend.startEmbeddedServer({
    host: bindHost,
    port: bindPort,
    distDir,
    isDesktop: true,
  });
  process.env.TSHOCKER_ACTIVE_PORT = String(embeddedServer.port);
  serverUrl = `http://127.0.0.1:${embeddedServer.port}`;
}

async function shutdownCleanly() {
  if (embeddedServer) {
    try {
      await embeddedServer.shutdown();
    } catch {}
    embeddedServer = null;
  }
}

// IPC Handlers
ipcMain.handle('tshocker:get-info', () => ({
  isDesktop: true,
  version: app.getVersion(),
  dataRoot: userDataRoot,
  platform: process.platform,
  settings: readDesktopSettings(),
}));

ipcMain.handle('tshocker:update-settings', (_evt, patch) => writeDesktopSettings(patch || {}));

ipcMain.handle('tshocker:open-external', (_evt, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) return shell.openExternal(url);
  return false;
});

ipcMain.handle('tshocker:open-folder', (_evt, targetPath) => {
  const safe = typeof targetPath === 'string' && targetPath.trim() ? targetPath : userDataRoot;
  return shell.openPath(safe);
});

ipcMain.handle('tshocker:pick-files', async (_evt, opts) => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: opts?.title || 'Select files',
    properties: ['openFile', 'multiSelections'],
    filters: opts?.filters || [{ name: 'tModLoader Mods', extensions: ['tmod'] }],
  });
  return res.canceled ? [] : res.filePaths;
});

ipcMain.handle('tshocker:open-browser', () => {
  if (serverUrl) return shell.openExternal(serverUrl);
  return false;
});

ipcMain.handle('tshocker:relaunch-app', () => {
  isQuitting = true;
  shutdownCleanly().finally(() => {
    app.relaunch();
    app.quit();
  });
  return true;
});

ipcMain.handle('tshocker:set-tray-status', (_evt, text) => {
  if (typeof text === 'string' && text.trim()) {
    trayStatusText = text.trim().slice(0, 80);
    updateTrayMenu();
  }
  return true;
});

ipcMain.handle('tshocker:minimize-to-tray', () => {
  mainWindow?.hide();
  return true;
});

ipcMain.handle('tshocker:install-app-update', async (_evt, installerPath) => {
  if (typeof installerPath !== 'string' || !fs.existsSync(installerPath)) {
    throw new Error('Installer file not found.');
  }
  // Stop servers cleanly, release single-instance lock, launch NSIS silent installer + force-run
  isQuitting = true;
  await shutdownCleanly();
  try { app.releaseSingleInstanceLock(); } catch {}
  const child = spawn(installerPath, ['/S', '--force-run'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  setTimeout(() => app.quit(), 150);
  return true;
});

ipcMain.handle('tshocker:quit-app', async () => {
  isQuitting = true;
  await shutdownCleanly();
  app.quit();
  return true;
});

app.on('second-instance', () => {
  showMainWindow();
});

app.whenReady().then(async () => {
  try {
    await startBackend();
    createTray();
    createMainWindow();
  } catch (err) {
    dialog.showErrorBox('TShocker Startup Failed', String(err?.stack || err));
    app.quit();
  }
});

app.on('window-all-closed', () => {
  const settings = readDesktopSettings();
  if (isQuitting || !settings.minimizeToTray) {
    shutdownCleanly().finally(() => app.quit());
  }
});

app.on('before-quit', () => {
  isQuitting = true;
});
