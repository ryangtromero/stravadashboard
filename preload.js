import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('desktopStorage', {
  available: true,
  getInfo: () => ipcRenderer.invoke('storage:get-info'),
  chooseCustomDir: () => ipcRenderer.invoke('storage:choose-custom-dir'),
  completeFirstRun: (payload) => ipcRenderer.invoke('storage:complete-first-run', payload),
  setMode: (payload) => ipcRenderer.invoke('storage:set-mode', payload),
  openCurrentDir: () => ipcRenderer.invoke('storage:open-current-dir'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  onOauthStatus: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('oauth-status', listener);
    return () => ipcRenderer.removeListener('oauth-status', listener);
  },
  onOauthBrowserReturn: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('oauth-browser-return', listener);
    return () => ipcRenderer.removeListener('oauth-browser-return', listener);
  }
});
