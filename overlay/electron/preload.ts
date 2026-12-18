import { contextBridge, ipcRenderer } from 'electron'

export interface ElectronOverlayApi {
  getConfig: () => Promise<{
    supabase: { url: string; anonKey: string }
    defaultLogPath: string
    watchedLogPath: string
    logExists: boolean
  }>
  startWatch: (customPath?: string) => Promise<{ ok: boolean; path: string; exists: boolean }>
  pickReplayFile: () => Promise<{ filePath: string; lines: string[] } | null>
  readSetCache: (setCode: string) => Promise<unknown | null>
  writeSetCache: (setCode: string, payload: unknown) => Promise<boolean>
  setOpacity: (opacity: number) => Promise<void>
  setCollapsed: (collapsed: boolean) => Promise<void>
  dock: (side: 'left' | 'right') => Promise<void>
  closeApp: () => Promise<void>
  copyText: (text: string) => Promise<boolean>
  onLogLines: (cb: (lines: string[]) => void) => () => void
  onLogReset: (cb: () => void) => () => void
  onClickThroughChanged: (cb: (locked: boolean) => void) => () => void
}

const api: ElectronOverlayApi = {
  getConfig: () => ipcRenderer.invoke('app:get-config'),
  startWatch: (customPath) => ipcRenderer.invoke('log:start-watch', customPath),
  pickReplayFile: () => ipcRenderer.invoke('log:pick-replay-file'),
  readSetCache: (setCode) => ipcRenderer.invoke('cache:read-set', setCode),
  writeSetCache: (setCode, payload) => ipcRenderer.invoke('cache:write-set', setCode, payload),
  setOpacity: (opacity) => ipcRenderer.invoke('window:set-opacity', opacity),
  setCollapsed: (collapsed) => ipcRenderer.invoke('window:set-collapsed', collapsed),
  dock: (side) => ipcRenderer.invoke('window:dock', side),
  closeApp: () => ipcRenderer.invoke('window:close'),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  onLogLines: (cb) => {
    const handler = (_ev: unknown, lines: string[]) => cb(lines)
    ipcRenderer.on('mtga:log-lines', handler)
    return () => ipcRenderer.removeListener('mtga:log-lines', handler)
  },
  onLogReset: (cb) => {
    const handler = () => cb()
    ipcRenderer.on('mtga:log-reset', handler)
    return () => ipcRenderer.removeListener('mtga:log-reset', handler)
  },
  onClickThroughChanged: (cb) => {
    const handler = (_ev: unknown, locked: boolean) => cb(locked)
    ipcRenderer.on('window:clickthrough-changed', handler)
    return () => ipcRenderer.removeListener('window:clickthrough-changed', handler)
  },
}

contextBridge.exposeInMainWorld('limitlessOverlay', api)
