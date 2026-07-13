import { render } from 'preact'
import { App } from './ui/App'
import { unlockAudio } from './ui/fx/sound'
import './ui/style.css'

// WebAudio needs a user gesture; re-resume freely (no-op once running).
document.addEventListener('pointerdown', unlockAudio)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') unlockAudio()
})

render(<App />, document.getElementById('app')!)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js')
  })
}
