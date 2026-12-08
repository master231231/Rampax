// Electron main process: window, security policy, the app:// protocol, IPC, and the task runner.
import { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage, session, shell } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';
import { join, normalize, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createContext, type AppContext } from './context';
import { SafeStorageCipher } from './security/cipher';
import { buildHandlers, dispatch } from './ipc/handlers';

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const RENDERER_DIR = join(__dirname, '..', 'dist');
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.fbcdn.net https://*.facebook.com https://*.cdninstagram.com",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();

let ctx: AppContext | null = null;
let win: BrowserWindow | null = null;

function migrationsDir() {
  const packaged = join(process.resourcesPath ?? '', 'drizzle');
  return app.isPackaged && existsSync(packaged) ? packaged : join(__dirname, '..', 'drizzle');
}

function registerAppProtocol() {
  protocol.handle('app', async (req) => {
    const url = new URL(req.url);
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = normalize(join(RENDERER_DIR, rel));
    if (!file.startsWith(resolve(RENDERER_DIR) + sep)) return new Response('Forbidden', { status: 403 });
    const res = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    headers.set('Content-Security-Policy', CSP);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(res.body, { status: res.status, headers });
  });
}

function isTrustedSender(url: string | undefined) {
  if (!url) return false;
  return url.startsWith('app://renderer/') || (!!DEV_URL && url.startsWith(DEV_URL));
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0b1020',
    title: 'META AI COMMAND CENTER',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  // No navigation away from the app and no new windows; links open in the system browser.
  win.webContents.on('will-navigate', (e, url) => { if (!isTrustedSender(url)) e.preventDefault(); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  await win.loadURL(DEV_URL ?? 'app://renderer/index.html');
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  if (DEV_URL) {
    // Dev server: Vite's HMR needs inline scripts and websockets.
    session.defaultSession.webRequest.onHeadersReceived((d, cb) => cb({
      responseHeaders: { ...d.responseHeaders, 'Content-Security-Policy': [CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace("connect-src 'self'", "connect-src 'self' ws: http://localhost:*")] },
    }));
  }
  registerAppProtocol();

  const dataDir = app.getPath('userData');
  mkdirSync(dataDir, { recursive: true });
  const cipher = new SafeStorageCipher(safeStorage);
  ctx = await createContext({
    dbFile: join(dataDir, 'meta-command-center.db'),
    migrationsDir: migrationsDir(),
    backupDir: join(dataDir, 'backups'),
    cipher,
    openExternal: (url) => shell.openExternal(url),
  });

  const handlers = buildHandlers(ctx, {
    version: app.getVersion(),
    dataDir,
    openExternal: (url) => shell.openExternal(url),
    relaunch: () => { app.relaunch(); app.exit(0); },
    pickImage: async () => {
      const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'תמונות', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
      return r.canceled ? null : r.filePaths[0];
    },
  });

  ipcMain.handle('api', async (event, channel: unknown, args: unknown) => {
    if (!isTrustedSender(event.senderFrame?.url)) return { ok: false, error: 'Untrusted sender' };
    try {
      const data = await dispatch(handlers, String(channel), Array.isArray(args) ? args : []);
      return { ok: true, data };
    } catch (err) {
      const e = err as Error & { hebrew?: string };
      return { ok: false, error: e.hebrew ?? e.message ?? String(err) };
    }
  });

  ctx.tasks.onChange((t) => win?.webContents.send('event', 'task:update', t));
  ctx.notifications.onNew((n) => win?.webContents.send('event', 'notification:new', n));
  ctx.tasks.start(5000);

  await createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow(); });
}).catch((err) => {
  dialog.showErrorBox('META AI COMMAND CENTER', `הפעלת התוכנה נכשלה:\n${(err as Error).message}`);
  app.exit(1);
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', async (e) => {
  if (!ctx) return;
  e.preventDefault();
  const c = ctx;
  ctx = null;
  await c.tasks.stop();
  c.database.close();
  app.exit(0);
});
