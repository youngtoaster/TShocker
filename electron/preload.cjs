const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tshockerDesktop', {
  isDesktop: true,
  getInfo: () => ipcRenderer.invoke('tshocker:get-info'),
  updateSettings: (patch) => ipcRenderer.invoke('tshocker:update-settings', patch),
  openExternal: (url) => ipcRenderer.invoke('tshocker:open-external', url),
  openFolder: (targetPath) => ipcRenderer.invoke('tshocker:open-folder', targetPath),
  pickFiles: (opts) => ipcRenderer.invoke('tshocker:pick-files', opts),
  openBrowser: () => ipcRenderer.invoke('tshocker:open-browser'),
  relaunchApp: () => ipcRenderer.invoke('tshocker:relaunch-app'),
  setTrayStatus: (text) => ipcRenderer.invoke('tshocker:set-tray-status', text),
  minimizeToTray: () => ipcRenderer.invoke('tshocker:minimize-to-tray'),
  installAppUpdate: (installerPath) => ipcRenderer.invoke('tshocker:install-app-update', installerPath),
  quitApp: () => ipcRenderer.invoke('tshocker:quit-app'),
  onOpenUpdates: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('tshocker:open-updates', handler);
    return () => ipcRenderer.removeListener('tshocker:open-updates', handler);
  },
});
