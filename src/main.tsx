import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { MotionProvider } from './components/MotionProvider'
import { MediaWindow } from './media/MediaWindow'
import { readTheme } from './theme'
import { AppUpdate } from './updates/AppUpdate'
import './index.css'

const mediaWindow = isTauri() && getCurrentWindow().label.startsWith('media-')
document.documentElement.dataset.theme = mediaWindow ? 'dark' : readTheme()
document.documentElement.dataset.platform = /Mac|iPhone|iPad/.test(navigator.userAgent) ? 'mac' : 'other'
if (mediaWindow) {
  document.documentElement.dataset.window = 'media'
}

const signedRelease = import.meta.env.PROD && import.meta.env.VITE_XMAN_VERSION && isTauri()
const mainWindow = signedRelease ? <AppUpdate><App /></AppUpdate> : <App />

createRoot(document.getElementById('root')!).render(
  <MotionProvider>
    {mediaWindow ? <MediaWindow /> : mainWindow}
  </MotionProvider>,
)
