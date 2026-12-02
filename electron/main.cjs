const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

let mainWindow = null;
let pendingFile = null;

function send(action, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (payload !== undefined) {
      mainWindow.webContents.send(action, payload);
    } else {
      mainWindow.webContents.send('menu-action', action);
    }
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 1000,
    minHeight: 660,
    backgroundColor: '#070a0f',
    title: 'RudraPDF',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingFile) {
      const file = pendingFile;
      pendingFile = null;
      openFileInWindow(file);
    }
  });
}

async function openFileInWindow(filePath) {
  try {
    const buffer = await fs.readFile(filePath);
    const bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('file-open', { name: path.basename(filePath), bytes });
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else {
      pendingFile = filePath;
    }
  } catch (error) {
    dialog.showErrorBox('Could not open PDF', String(error?.message ?? error));
  }
}

function pdfFromArgv(argv) {
  return (argv || []).find((arg) => typeof arg === 'string' && /\.pdf$/i.test(arg));
}

// Single instance: forward file opens to the running window instead of a second process.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const file = pdfFromArgv(argv);
    if (file) openFileInWindow(file);
    else if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open PDF…', accelerator: 'CmdOrCtrl+O', click: () => send('open') },
        { label: 'Save a copy…', accelerator: 'CmdOrCtrl+S', click: () => send('save') },
        { label: 'Export with options…', accelerator: 'CmdOrCtrl+Shift+S', click: () => send('export') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'RudraPDF is free forever', click: () => send('help') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  ipcMain.handle('open-pdf', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Open a PDF',
      properties: ['openFile'],
      filters: [{ name: 'PDF documents', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePaths.length) return null;
    const filePath = result.filePaths[0];
    const buffer = await fs.readFile(filePath);
    const bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    return { name: path.basename(filePath), bytes };
  });

  ipcMain.handle('save-pdf', async (_event, payload) => {
    const suggested = typeof payload?.name === 'string' ? payload.name : 'document.pdf';
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save PDF',
      defaultPath: suggested,
      filters: [{ name: 'PDF documents', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return false;
    const bytes = payload?.bytes;
    if (!bytes) throw new Error('No PDF data was provided.');
    await fs.writeFile(result.filePath, Buffer.from(new Uint8Array(bytes)));
    return true;
  });

  ipcMain.handle('open-pdf-path', async (_event, filePath) => {
    if (typeof filePath !== 'string') return null;
    const buffer = await fs.readFile(filePath);
    const bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    return { name: path.basename(filePath), bytes };
  });

  createWindow();
  buildMenu();

  const initialFile = pdfFromArgv(process.argv);
  if (initialFile) pendingFile = initialFile;

  app.on('activate', () => {
    if (!mainWindow) createWindow();
  });
});

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  openFileInWindow(filePath);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
