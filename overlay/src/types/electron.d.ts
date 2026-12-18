import type { ElectronOverlayApi } from '../../electron/preload'

declare global {
  interface Window {
    limitlessOverlay?: ElectronOverlayApi
  }
}

export {}
