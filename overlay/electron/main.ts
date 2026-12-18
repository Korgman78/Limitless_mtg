import { app, BrowserWindow, globalShortcut, ipcMain, dialog, screen, clipboard } from 'electron'
import path from 'path'
import fs from 'fs'
import os from 'os'
import chokidar, { type FSWatcher } from 'chokidar'

const DEFAULT_MTGA_LOG = path.join(
  os.homedir(),
  'AppData',
  'LocalLow',
  'Wizards Of The Coast',
  'MTGA',
  'Player.log',
)

let mainWindow: BrowserWindow | null = null
let logWatcher: FSWatcher | null = null
let watchedLogPath = DEFAULT_MTGA_LOG
let lastFileOffset = 0
let lineBuffer = ''
let isClickThrough = false

function loadEnvFromRepo(): { url: string; anonKey: string } {
  const candidates = [
    path.resolve(__dirname, '../.env'),
    path.resolve(__dirname, '../../.env'),
  ]
  const env: Record<string, string> = {}
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue
    const text = fs.readFileSync(p, 'utf-8')
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const eq = line.indexOf('=')
      if (eq < 0) continue
      const k = line.slice(0, eq).trim()
      const v = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '')
      if (!env[k]) env[k] = v
    }
  }
  return {
    url: process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL || env.SUPABASE_URL || '',
    anonKey:
      process.env.VITE_SUPABASE_KEY ||
      env.VITE_SUPABASE_KEY ||
      env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      env.SUPABASE_KEY ||
      '',
  }
}

function getCacheDir(): string {
  const dir = path.join(app.getPath('userData'), 'set-cache')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function createOverlayWindow(): void {
  const display = screen.getPrimaryDisplay()
  const { width: screenW, height: screenH } = display.workAreaSize
  const winW = 368
  const winH = Math.min(820, screenH - 48)

  mainWindow = new BrowserWindow({
    width: winW,
    height: winH,
    minWidth: 300,
    minHeight: 160,
    x: screenW - winW - 16,
    y: 24,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: true,
    skipTaskbar: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow.setAlwaysOnTop(true, 'screen-saver')
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    mainWindow.loadURL(devUrl)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function emitLines(lines: string[]): void {
  if (!mainWindow || mainWindow.isDestroyed() || lines.length === 0) return
  mainWindow.webContents.send('mtga:log-lines', lines)
}

function readNewLogBytes(): void {
  if (!fs.existsSync(watchedLogPath)) return
  const stats = fs.statSync(watchedLogPath)
  if (stats.size < lastFileOffset) {
    // MTGA restarted and truncated Player.log
    lastFileOffset = 0
    lineBuffer = ''
    mainWindow?.webContents.send('mtga:log-reset')
  }
  if (stats.size === lastFileOffset) return

  const stream = fs.createReadStream(watchedLogPath, {
    start: lastFileOffset,
    end: stats.size - 1,
    encoding: 'utf8',
  })
  const chunkLines: string[] = []
  stream.on('data', (chunk) => {
    lineBuffer += chunk
    const parts = lineBuffer.split(/\r?\n/)
    lineBuffer = parts.pop() ?? ''
    for (const l of parts) {
      if (l.trim()) chunkLines.push(l)
    }
  })
  stream.on('end', () => {
    lastFileOffset = stats.size
    emitLines(chunkLines)
  })
}

function startWatchingLog(logPath: string, replayTailBytes = 256_000): { ok: boolean; path: string; exists: boolean } {
  if (logWatcher) {
    logWatcher.close().catch(() => {})
    logWatcher = null
  }
  watchedLogPath = logPath
  const exists = fs.existsSync(logPath)
  if (!exists) {
    lastFileOffset = 0
    return { ok: false, path: logPath, exists: false }
  }

  const stats = fs.statSync(logPath)
  // Read recent tail so joining mid-event or mid-draft recovers EventJoin/Courses immediately
  lastFileOffset = Math.max(0, stats.size - replayTailBytes)
  lineBuffer = ''
  readNewLogBytes()

  logWatcher = chokidar.watch(logPath, {
    persistent: true,
    usePolling: true,
    interval: 250,
  })
  logWatcher.on('change', () => readNewLogBytes())
  return { ok: true, path: logPath, exists: true }
}

function registerIpcHandlers(): void {
  const supabaseCfg = loadEnvFromRepo()

  ipcMain.handle('app:get-config', () => ({
    supabase: supabaseCfg,
    defaultLogPath: DEFAULT_MTGA_LOG,
    watchedLogPath,
    logExists: fs.existsSync(watchedLogPath),
  }))

  ipcMain.handle('log:start-watch', (_ev, customPath?: string) => {
    return startWatchingLog(customPath || DEFAULT_MTGA_LOG)
  })

  ipcMain.handle('log:pick-replay-file', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Sélectionner un Player.log MTG Arena à rejouer',
      filters: [
        { name: 'MTGA Logs', extensions: ['log', 'txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      properties: ['openFile'],
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const filePath = res.filePaths[0]
    const content = fs.readFileSync(filePath, 'utf-8')
    return { filePath, lines: content.split(/\r?\n/).filter((l) => l.trim().length > 0) }
  })

  ipcMain.handle('cache:read-set', (_ev, setCode: string) => {
    const p = path.join(getCacheDir(), `set_ctx_${setCode.toUpperCase()}.json`)
    if (!fs.existsSync(p)) return null
    try {
      return JSON.parse(fs.readFileSync(p, 'utf-8'))
    } catch {
      return null
    }
  })

  ipcMain.handle('cache:write-set', (_ev, setCode: string, payload: unknown) => {
    const p = path.join(getCacheDir(), `set_ctx_${setCode.toUpperCase()}.json`)
    fs.writeFileSync(p, JSON.stringify(payload), 'utf-8')
    return true
  })

  ipcMain.handle('window:set-opacity', (_ev, opacity: number) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(Math.max(0.35, Math.min(1.0, opacity)))
    }
  })

  ipcMain.handle('window:set-collapsed', (_ev, collapsed: boolean) => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const [w] = mainWindow.getSize()
    if (collapsed) {
      mainWindow.setMinimumSize(220, 46)
      mainWindow.setSize(Math.min(w, 260), 46)
    } else {
      mainWindow.setMinimumSize(300, 160)
      mainWindow.setSize(368, 760)
    }
  })

  ipcMain.handle('window:dock', (_ev, side: 'left' | 'right') => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const display = screen.getPrimaryDisplay()
    const [w] = mainWindow.getSize()
    const [, y] = mainWindow.getPosition()
    const x = side === 'left' ? 16 : display.workAreaSize.width - w - 16
    mainWindow.setPosition(x, y)
  })

  ipcMain.handle('window:close', () => {
    app.quit()
  })

  ipcMain.handle('clipboard:write', (_ev, text: string) => {
    clipboard.writeText(text)
    return true
  })
}

app.whenReady().then(() => {
  registerIpcHandlers()
  createOverlayWindow()
  startWatchingLog(DEFAULT_MTGA_LOG)

  // Global hotkeys: Alt+L toggle visibility, Alt+T toggle click-through lock
  globalShortcut.register('Alt+L', () => {
    if (!mainWindow) return
    if (mainWindow.isVisible()) mainWindow.hide()
    else mainWindow.showInactive()
  })

  globalShortcut.register('Alt+T', () => {
    if (!mainWindow) return
    isClickThrough = !isClickThrough
    mainWindow.setIgnoreMouseEvents(isClickThrough, { forward: true })
    mainWindow.webContents.send('window:clickthrough-changed', isClickThrough)
  })
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  logWatcher?.close().catch(() => {})
})
