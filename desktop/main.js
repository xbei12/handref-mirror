'use strict';

const { app, BrowserWindow, Menu, protocol, net, session, shell } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// The site is built to live under /handref-mirror/. Serving it from an
// intercepted https origin (rather than file:// or a custom scheme) keeps ES
// modules, workers, WebGPU, the camera and the Cache API working, and gives
// saved settings a stable origin. Nothing on this origin touches the network.
const ORIGIN = 'https://handref.localhost';
const BASE = '/handref-mirror/';
const PUBLIC_SITE = 'https://handref.top';
const SITE_DIR = app.isPackaged
  ? path.join(process.resourcesPath, 'site')
  : path.join(__dirname, '..');

let mainWindow = null;

function serve(request) {
  const url = new URL(request.url);
  // Everything else (such as MediaPipe usage metrics) is refused: fully offline.
  if (url.origin !== ORIGIN) return Response.error();
  // The logo and some module preloads are requested from the domain root.
  const pathname = url.pathname.startsWith(BASE)
    ? url.pathname.slice(BASE.length)
    : url.pathname.slice(1);

  let relative;
  try {
    relative = decodeURIComponent(pathname) || 'index.html';
  } catch {
    return new Response('Bad request', { status: 400 });
  }
  const file = path.resolve(SITE_DIR, relative);
  if (!file.startsWith(SITE_DIR + path.sep)) return new Response('Forbidden', { status: 403 });
  return net.fetch(pathToFileURL(file).toString()).catch(
    () => new Response('Not found', { status: 404 }),
  );
}

function openExternally(target) {
  const url = new URL(target);
  // Pages the mirror does not contain (About) live on the public site.
  if (url.origin === ORIGIN) shell.openExternal(PUBLIC_SITE + url.pathname);
  else if (url.protocol === 'https:') shell.openExternal(url.href);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 480,
    minHeight: 480,
    backgroundColor: '#ffffff',
    title: 'HandRef',
    icon: path.join(SITE_DIR, 'apple-touch-icon.png'),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  const { webContents } = mainWindow;
  webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: 'deny' };
  });
  webContents.on('will-navigate', (event) => {
    const url = new URL(event.url);
    if (url.origin === ORIGIN && url.pathname === BASE) return;
    event.preventDefault();
    openExternally(event.url);
  });
  webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') mainWindow.setFullScreen(!mainWindow.isFullScreen());
    else if (input.key === 'F12') webContents.toggleDevTools();
    else return;
    event.preventDefault();
  });

  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadURL(ORIGIN + BASE);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    protocol.handle('https', serve);
    // Otherwise Chromium downloads dictionaries outside the handler above.
    session.defaultSession.setSpellCheckerLanguages([]);
    session.defaultSession.setSpellCheckerEnabled(false);

    // Only this app's own page may use the camera or the clipboard.
    const allowed = new Set(['media', 'clipboard-sanitized-write', 'fullscreen']);
    const permitted = (permission, origin) =>
      allowed.has(permission) && URL.canParse(origin) && new URL(origin).origin === ORIGIN;
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) =>
      callback(permitted(permission, details.requestingUrl)));
    session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) =>
      permitted(permission, origin));

    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
