const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ggDesktop', {
  close: () => ipcRenderer.invoke('win:close'),
  minimize: () => ipcRenderer.invoke('win:minimize'),
  maximize: () => ipcRenderer.invoke('win:maximize'),
  isMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  // 'tile' or 'cascade' every open table window; resolves to how many were arranged.
  arrange: (mode) => ipcRenderer.invoke('win:arrange', mode),
  // A table window says whether the player must act on it now, so it can be brought to the front.
  tableTurn: (acting) => ipcRenderer.invoke('table:turn', acting === true),
  // The retry page asks for the page that could not be shown.
  retry: () => ipcRenderer.invoke('win:retry'),
  updateStatus: () => ipcRenderer.invoke('update:status'),
  applyUpdate: () => ipcRenderer.invoke('update:apply'),
  openGame: (url, title) => ipcRenderer.invoke('game:open', url, title),
  closeGame: () => ipcRenderer.invoke('game:close'),
  platform: (typeof process !== 'undefined' && process.platform) || 'darwin',
});
