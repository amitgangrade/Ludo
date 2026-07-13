// GameClient: the one object the UI talks to. Owns identity, the transport
// choice, the session, and page-visibility wiring.

import type { Action, GameEvent, RoomState } from '../engine/types'
import { makeRoom, reduce } from '../engine/reduce'
import { cryptoRand } from '../engine/rng'
import type { Version } from './protocol'
import { Session } from './session'
import type { Conn, Role } from './session'
import { makeTrysteroTransport } from './trystero'
import { makeBcTransport } from './bc'
import type { Transport } from './transport'

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function genRoomCode(): string {
  let out = ''
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[Math.floor(cryptoRand() * CODE_ALPHABET.length)]
  }
  return out
}

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
}

function getPid(): string {
  let pid = localStorage.getItem('ludo.pid')
  if (!pid) {
    pid = crypto.randomUUID()
    localStorage.setItem('ludo.pid', pid)
  }
  return pid
}

export interface ClientCallbacks {
  onState(room: RoomState, events: GameEvent[], ver: Version): void
  onRole?(role: Role): void
  onConn?(conn: Conn): void
  onProtoMismatch?(): void
}

export type ClientMode = 'create' | 'join' | 'solo'

export class GameClient {
  readonly mode: ClientMode
  readonly code: string
  readonly pid: string
  private session: Session
  private visHandler: (() => void) | null = null

  private constructor(mode: ClientMode, code: string, pid: string, session: Session) {
    this.mode = mode
    this.code = code
    this.pid = pid
    this.session = session
  }

  static async start(
    mode: ClientMode,
    name: string,
    cbs: ClientCallbacks,
    joinCode?: string,
  ): Promise<GameClient> {
    const pid = getPid()
    const sid = crypto.randomUUID()
    const code = mode === 'join' ? normalizeCode(joinCode ?? '') : genRoomCode()
    if (mode === 'join' && code.length < 4) throw new Error('That room code looks wrong.')

    let transport: Transport | null = null
    if (mode !== 'solo') {
      const useBc = new URLSearchParams(location.search).get('net') === 'bc'
      transport = useBc ? makeBcTransport(sid) : makeTrysteroTransport()
    }

    let initialRoom: RoomState | undefined
    if (mode === 'create') {
      initialRoom = makeRoom(code, pid, name)
    } else if (mode === 'solo') {
      let room = makeRoom('SOLO', pid, name)
      for (const seat of [1, 2, 3]) {
        room = reduce(room, { t: 'SET_SEAT_MODE', seat, mode: 'bot' }, { pid }).room
      }
      room = reduce(room, { t: 'START' }, { pid }).room
      initialRoom = room
    }

    const session = new Session({ transport, pid, sid, name, initialRoom, cbs })
    const client = new GameClient(mode, code, pid, session)
    await session.start(code)

    client.visHandler = () => {
      if (document.visibilityState === 'hidden') session.onHidden()
      else session.onVisible()
    }
    document.addEventListener('visibilitychange', client.visHandler)
    window.addEventListener('pagehide', () => session.onHidden())
    return client
  }

  submit(action: Action) {
    this.session.submit(action)
  }

  get isHost() {
    return this.session.role === 'host'
  }

  destroy() {
    if (this.visHandler) document.removeEventListener('visibilitychange', this.visHandler)
    this.session.destroy()
  }
}
