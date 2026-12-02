const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rudra', {
  isDesktop: true,
  openPdf: () => ipcRenderer.invoke('open-pdf'),
  openPdfPath: (filePath) => ipcRenderer.invoke('open-pdf-path', filePath),
  savePdf: (bytes, name) => ipcRenderer.invoke('save-pdf', { bytes, name }),
  onMenu: (callback) => {
    const handler = (_event, action) => callback(action);
    ipcRenderer.on('menu-action', handler);
    return () => ipcRenderer.removeListener('menu-action', handler);
  },
  onFileOpen: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('file-open', handler);
    return () => ipcRenderer.removeListener('file-open', handler);
  },
});
