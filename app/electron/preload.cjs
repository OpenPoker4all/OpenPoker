const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ggDesktop', {
  close: () => ipcRenderer.invoke('win:close'),
  minimize: () => ipcRenderer.invoke('win:minimize'),
  maximize: () => ipcRenderer.invoke('win:maximize'),
  isMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  updateStatus: () => ipcRenderer.invoke('update:status'),
  applyUpdate: () => ipcRenderer.invoke('update:apply'),
  openGame: (url, title) => ipcRenderer.invoke('game:open', url, title),
  closeGame: () => ipcRenderer.invoke('game:close'),
  platform: (typeof process !== 'undefined' && process.platform) || 'darwin',
});
