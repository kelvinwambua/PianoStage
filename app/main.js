const { app, BrowserWindow, Menu, powerSaveBlocker, session } = require('electron')
const path = require('node:path')

let win
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
  app.whenReady().then(() => {
    // The page only needs MIDI. Everything else is refused.
    const ok = p => p === 'midi' || p === 'midiSysex'
    session.defaultSession.setPermissionRequestHandler((_wc, p, cb) => cb(ok(p)))
    session.defaultSession.setPermissionCheckHandler((_wc, p) => ok(p))
    Menu.setApplicationMenu(null)
    // Playing the piano doesn't count as activity, so Windows would dim the screen mid-song.
    powerSaveBlocker.start('prevent-display-sleep')
    win = new BrowserWindow({
      width: 1366, height: 820, minWidth: 900, minHeight: 560, show: false,
      backgroundColor: '#14110f', title: 'Piano Stage', icon: path.join(__dirname, 'icon.ico'),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
    })
    win.once('ready-to-show', () => { win.maximize(); win.show() })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', e => e.preventDefault())
    win.webContents.on('before-input-event', (e, k) => {
      if (k.type === 'keyDown' && k.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault() }
    })
    win.loadFile(path.join(__dirname, 'index.html'))
  })
  app.on('window-all-closed', () => app.quit())
}
