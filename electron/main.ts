// Electron shell: one window around the Vite build (or the dev server in desktop:dev).
import { app, BrowserWindow, shell } from 'electron'
import { join } from 'node:path'

function createWindow() {
  const win = new BrowserWindow({
    width: 1920, height: 1080, minWidth: 1280, minHeight: 760,
    backgroundColor: '#1a1a1a', title: 'COOP', show: false,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  })
  win.once('ready-to-show', () => { win.maximize(); win.show() })
  // external links open in the system browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => { void shell.openExternal(url); return { action: 'deny' } })
  const dev = process.env.VITE_DEV_SERVER_URL
  if (dev) void win.loadURL(dev)
  else void win.loadFile(join(__dirname, '../dist/index.html'))
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
