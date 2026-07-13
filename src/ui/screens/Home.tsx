import { useState } from 'preact/hooks'
import { busy, showToast, startClient } from '../state'
import { getSavedName, saveName } from '../../platform/storage'
import { randomName } from '../../engine/names'
import { normalizeCode } from '../../net/client'
import { sound } from '../fx/sound'

export function Home() {
  const hashCode = normalizeCode(location.hash.slice(1))
  const [name, setName] = useState(getSavedName() || randomName(Math.random))
  const [code, setCode] = useState(hashCode)
  const [showJoin, setShowJoin] = useState(hashCode.length >= 4)

  async function go(mode: 'create' | 'join' | 'solo') {
    if (busy.value) return
    sound.click()
    const clean = name.trim().slice(0, 16) || 'Player'
    saveName(clean)
    try {
      await startClient(mode, clean, code)
    } catch (err) {
      showToast((err as Error).message || 'Could not join — check the code', 2600)
    }
  }

  return (
    <div class="screen home">
      <div class="hero">
        <div class="logo" aria-hidden>
          <i style="background:#ef4444" />
          <i style="background:#22c55e" />
          <i style="background:#3b82f6" />
          <i style="background:#f2c11f" />
        </div>
        <h1>LUDO</h1>
        <p class="tag">Up to 4 friends, each on their own phone. Missing players? Bots jump in.</p>
      </div>

      <label class="field">
        <span>Your name</span>
        <input
          class="text"
          type="text"
          maxLength={16}
          value={name}
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
          enterkeyhint="done"
        />
      </label>

      {hashCode && (
        <button class="btn primary" disabled={busy.value} onClick={() => go('join')}>
          {busy.value ? 'Joining…' : `Join room ${hashCode}`}
        </button>
      )}
      {!hashCode && (
        <button class="btn primary" disabled={busy.value} onClick={() => go('create')}>
          {busy.value ? 'Creating…' : '🔗 Create a room'}
        </button>
      )}

      {!hashCode &&
        (showJoin ? (
          <div class="joinrow">
            <input
              class="text code-in"
              type="text"
              placeholder="CODE"
              maxLength={6}
              value={code}
              onInput={(e) => setCode(normalizeCode((e.target as HTMLInputElement).value))}
              autocapitalize="characters"
              autocorrect="off"
              enterkeyhint="go"
              onKeyDown={(e) => e.key === 'Enter' && code.length >= 4 && go('join')}
            />
            <button class="btn" disabled={busy.value || code.length < 4} onClick={() => go('join')}>
              Join
            </button>
          </div>
        ) : (
          <button class="btn" onClick={() => setShowJoin(true)}>
            🔑 Join with a code
          </button>
        ))}

      <button class="btn" disabled={busy.value} onClick={() => go('solo')}>
        🤖 Play vs bots
      </button>

      {hashCode && (
        <button
          class="btn ghost"
          onClick={() => {
            history.replaceState(null, '', location.pathname + location.search)
            location.reload()
          }}
        >
          Start my own game instead
        </button>
      )}

      <p class="foot">No accounts · free forever · works offline vs bots</p>
    </div>
  )
}
