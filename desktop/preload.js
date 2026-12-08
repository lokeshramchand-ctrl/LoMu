'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lomuDesktop', {
  platform: process.platform,
  updateStatus: () => ipcRenderer.invoke('update:status'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  setChromeDark: (dark) => ipcRenderer.send('chrome:dark', !!dark),
  installUpdate: () => ipcRenderer.invoke('update:install'),
});
