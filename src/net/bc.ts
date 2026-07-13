// BroadcastChannel transport: multiplayer between tabs of one browser.
// Enabled with ?net=bc — handy for development and offline demos; not used
// in normal play.

import type { MessageHandler, MsgKind, Transport } from './transport'

interface Wire {
  type: 'join' | 'here' | 'leave' | 'msg'
  from: string
  to?: string
  kind?: MsgKind
  data?: unknown
}

export function makeBcTransport(selfId: string): Transport {
  let ch: BroadcastChannel | null = null
  let code = ''
  const known = new Set<string>()
  const msgHandlers: MessageHandler[] = []
  const joinHandlers: ((p: string) => void)[] = []
  const leaveHandlers: ((p: string) => void)[] = []

  const post = (w: Wire) => ch?.postMessage(w)

  function open() {
    ch = new BroadcastChannel('ludo-' + code)
    ch.onmessage = (ev: MessageEvent<Wire>) => {
      const w = ev.data
      if (w.from === selfId) return
      switch (w.type) {
        case 'join':
          if (!known.has(w.from)) {
            known.add(w.from)
            joinHandlers.forEach((cb) => cb(w.from))
          }
          post({ type: 'here', from: selfId, to: w.from })
          break
        case 'here':
          if (w.to === selfId && !known.has(w.from)) {
            known.add(w.from)
            joinHandlers.forEach((cb) => cb(w.from))
          }
          break
        case 'leave':
          known.delete(w.from)
          leaveHandlers.forEach((cb) => cb(w.from))
          break
        case 'msg':
          if (!w.to || w.to === selfId) {
            msgHandlers.forEach((cb) => cb(w.kind!, w.data, w.from))
          }
          break
      }
    }
    post({ type: 'join', from: selfId })
  }

  return {
    selfId,
    async join(roomCode: string) {
      code = roomCode
      open()
    },
    async rejoin() {
      ch?.close()
      known.clear()
      open()
    },
    leave() {
      post({ type: 'leave', from: selfId })
      ch?.close()
      ch = null
    },
    send(kind, data, to) {
      post({ type: 'msg', from: selfId, to, kind, data })
    },
    onMessage(cb) {
      msgHandlers.push(cb)
    },
    onPeerJoin(cb) {
      joinHandlers.push(cb)
    },
    onPeerLeave(cb) {
      leaveHandlers.push(cb)
    },
  }
}
