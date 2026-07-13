import { conn, protoMismatch, room, toast, view } from './state'
import { Home } from './screens/Home'
import { Lobby } from './screens/Lobby'
import { Game } from './screens/Game'

function Toast() {
  const t = toast.value
  if (!t) return null
  return <div class="toast">{t.msg}</div>
}

export function App() {
  const r = room.value
  return (
    <>
      {view.value === 'home' || !r ? (
        view.value === 'room' && conn.value === 'connecting' ? (
          <div class="screen center">
            <div class="spinner" />
            <p class="dim">Connecting to the room…</p>
            <p class="dim small">First connection can take a few seconds.</p>
          </div>
        ) : (
          <Home />
        )
      ) : r.phase === 'lobby' ? (
        <Lobby />
      ) : (
        <Game />
      )}
      {protoMismatch.value && (
        <div class="protobanner" onClick={() => location.reload()}>
          ⬆️ A newer version is available — tap to refresh
        </div>
      )}
      <Toast />
    </>
  )
}
