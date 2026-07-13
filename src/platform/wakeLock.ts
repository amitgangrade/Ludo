// Keep the screen on during a game. Locks auto-release when the page hides,
// so we re-request on visibility. Best-effort: unsupported browsers just no-op.

let lock: WakeLockSentinel | null = null
let wanted = false

async function request() {
  if (!wanted || lock || !('wakeLock' in navigator)) return
  try {
    lock = await navigator.wakeLock.request('screen')
    lock.addEventListener('release', () => {
      lock = null
    })
  } catch {
    // low battery / iframe / etc — fine
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void request()
})

export function keepAwake(on: boolean) {
  wanted = on
  if (on) void request()
  else {
    void lock?.release()
    lock = null
  }
}
