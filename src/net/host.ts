// HostCore: the authoritative game loop that runs on exactly one device.
// Everything flows intent -> reduce -> broadcast; the host's own UI renders
// from the same broadcast callback as guests (broadcast = commit), so a host
// crash can never leave the host ahead of the room.

import { reduce } from '../engine/reduce'
import { legalMoves } from '../engine/legalMoves'
import { pickBotMove } from '../engine/bot'
import { rollDie } from '../engine/rng'
import type { Action, Actor, GameEvent, RoomState } from '../engine/types'
import type { IntentMsg, SnapMsg, Version } from './protocol'
import type { Transport } from './transport'

const PRESENCE_AWAY_MS = 5000
const HEARTBEAT_MS = 2500
const BOT_DELAY_MIN = 900
const BOT_DELAY_VAR = 700
const AUTO_MOVE_MS = 800
const EMOTE_COOLDOWN_MS = 2500

export interface HostOpts {
  room: RoomState
  ver: Version
  pid: string
  transport: Transport | null
  rand: () => number
  onState(room: RoomState, events: GameEvent[], ver: Version): void
}

export class HostCore {
  room: RoomState
  ver: Version
  private readonly pid: string
  private readonly transport: Transport | null
  private readonly rand: () => number
  private readonly onState: HostOpts['onState']
  private lastSeen = new Map<string, number>()
  private intervals: ReturnType<typeof setInterval>[] = []
  private pendingAuto: ReturnType<typeof setTimeout> | null = null
  private pendingTaunt: ReturnType<typeof setTimeout> | null = null
  private lastAutoKey = ''
  private emoteAt = new Map<number, number>()
  private stopped = false

  constructor(opts: HostOpts) {
    this.room = opts.room
    this.ver = { ...opts.ver }
    this.pid = opts.pid
    this.transport = opts.transport
    this.rand = opts.rand
    this.onState = opts.onState
  }

  start() {
    // Assume everyone is alive at takeover so a migration doesn't flap
    // presence; real staleness shows up within PRESENCE_AWAY_MS.
    const now = Date.now()
    for (const s of this.room.seats) if (s.pid) this.lastSeen.set(s.pid, now)
    this.broadcast([])
    this.intervals.push(setInterval(() => this.evalPresence(), 1000))
    this.intervals.push(setInterval(() => this.broadcast([]), HEARTBEAT_MS))
    this.intervals.push(setInterval(() => this.tickTimer(), 1000))
    this.scheduleAutomation()
  }

  stop() {
    this.stopped = true
    this.intervals.forEach(clearInterval)
    this.intervals = []
    if (this.pendingAuto) clearTimeout(this.pendingAuto)
    if (this.pendingTaunt) clearTimeout(this.pendingTaunt)
  }

  noteAlive(pid: string) {
    if (pid) this.lastSeen.set(pid, Date.now())
  }

  snapMsg(live: boolean): SnapMsg {
    return { ver: { ...this.ver }, room: this.room, events: [], hostPid: this.pid, live }
  }

  private broadcast(events: GameEvent[]) {
    if (this.stopped) return
    const msg: SnapMsg = { ver: { ...this.ver }, room: this.room, events, hostPid: this.pid, live: true }
    this.transport?.send('snap', msg)
    this.onState(this.room, events, { ...this.ver })
  }

  sendSnapTo(peer: string) {
    this.transport?.send('snap', this.snapMsg(true), peer)
  }

  /** User action from the host device: ownership rules apply, but it carries
   *  admin-like powers so an acting (migrated) host can convert/kick/rematch. */
  submit(action: Action, byPid: string): boolean {
    return this.apply(this.normalize(action), { pid: byPid, hostDevice: true })
  }

  /** Host automation (bots, auto-move, timeouts) — bypasses ownership. */
  private submitAuto(action: Action): boolean {
    return this.apply(action, { pid: this.pid, host: true })
  }

  handleIntent(msg: IntentMsg) {
    this.noteAlive(msg.pid)
    this.apply(this.normalize(msg.action), { pid: msg.pid })
  }

  /** Dice are always host-rolled; whatever die a client sent is replaced. */
  private normalize(action: Action): Action {
    if (action.t === 'ROLL') return { t: 'ROLL', die: rollDie(this.rand) }
    return action
  }

  private apply(action: Action, by: Actor): boolean {
    if (this.stopped) return false
    if (action.t === 'EMOTE') {
      const seat = action.seat ?? this.room.seats.findIndex((s) => s.pid === by.pid)
      const last = this.emoteAt.get(seat) ?? 0
      if (Date.now() - last < EMOTE_COOLDOWN_MS) return false
      this.emoteAt.set(seat, Date.now())
    }
    const res = reduce(this.room, action, by)
    if (!res.ok) return false
    this.room = res.room
    this.ver = { e: this.ver.e, s: this.ver.s + 1 }
    this.broadcast(res.events)
    this.maybeTaunt(res.events)
    this.scheduleAutomation()
    return true
  }

  // ------------------------------------------------------------- presence
  private evalPresence() {
    const now = Date.now()
    const connected = this.room.seats.map((s) => {
      if (!s.pid) return s.connected
      if (s.pid === this.pid) return true
      const seen = this.lastSeen.get(s.pid)
      return seen != null && now - seen < PRESENCE_AWAY_MS
    })
    const changed = this.room.seats.some((s, i) => s.pid && s.connected !== connected[i])
    if (changed) this.submitAuto({ t: 'PRESENCE', connected })
  }

  // ------------------------------------------------------------- turn timer
  private tickTimer() {
    const g = this.room.game
    if (this.room.phase !== 'playing' || !g || g.over || g.paused) return
    if (this.room.rules.timerSec === 0) return
    if (g.timerMs > 0) this.submitAuto({ t: 'TICK', ms: 1000 })
    const after = this.room.game
    if (!after || after.over || after.paused || after.timerMs > 0) return
    if (after.turn.phase === 'roll') {
      this.submitAuto({ t: 'TIMEOUT' })
    } else {
      const options = legalMoves(after, this.room.rules)
      if (options.length > 0) {
        const pick = options[Math.floor(this.rand() * options.length)]
        this.submitAuto({ t: 'MOVE', token: pick.token, timeout: true })
      }
    }
  }

  // ------------------------------------------------------------- automation
  /** Schedule the next host-driven action (bot turn or forced single move).
   *  Key-guarded so seq-only updates (TICK, EMOTE) don't reset bot delays. */
  private scheduleAutomation() {
    const g = this.room.game
    const key =
      this.room.phase !== 'playing' || !g || g.over
        ? this.room.phase
        : `${g.turn.seat}|${g.turn.phase}|${g.turn.die}|${g.paused}`
    if (key === this.lastAutoKey && this.pendingAuto) return
    this.lastAutoKey = key
    if (this.pendingAuto) {
      clearTimeout(this.pendingAuto)
      this.pendingAuto = null
    }
    if (this.room.phase !== 'playing' || !g || g.over || g.paused) return

    const actor = this.room.seats[g.turn.seat]
    if (actor.controller === 'bot') {
      const delay = BOT_DELAY_MIN + this.rand() * BOT_DELAY_VAR
      this.pendingAuto = setTimeout(() => {
        this.pendingAuto = null
        const cur = this.room.game
        if (!cur || cur.over || cur.paused || this.room.phase !== 'playing') return
        if (cur.turn.phase === 'roll') {
          this.submitAuto({ t: 'ROLL', die: rollDie(this.rand) })
        } else {
          const token = pickBotMove(this.room, this.rand)
          if (token != null) this.submitAuto({ t: 'MOVE', token })
        }
      }, delay)
    } else if (g.turn.phase === 'move') {
      const options = legalMoves(g, this.room.rules)
      if (options.length === 1) {
        this.pendingAuto = setTimeout(() => {
          this.pendingAuto = null
          const cur = this.room.game
          if (!cur || cur.turn.phase !== 'move' || this.room.phase !== 'playing') return
          const still = legalMoves(cur, this.room.rules)
          if (still.length === 1) this.submitAuto({ t: 'MOVE', token: still[0].token })
        }, AUTO_MOVE_MS)
      }
    }
  }

  /** Bots occasionally react to captures with an emote. */
  private maybeTaunt(events: GameEvent[]) {
    for (const ev of events) {
      if (ev.e !== 'captured') continue
      const attacker = this.room.seats[ev.by]
      const victim = this.room.seats[ev.seat]
      let seat = -1
      let emoji = ''
      if (attacker?.controller === 'bot' && this.rand() < 0.25) {
        seat = ev.by
        emoji = '😂'
      } else if (victim?.controller === 'bot' && this.rand() < 0.2) {
        seat = ev.seat
        emoji = '😭'
      }
      if (seat >= 0) {
        if (this.pendingTaunt) clearTimeout(this.pendingTaunt)
        this.pendingTaunt = setTimeout(() => {
          this.pendingTaunt = null
          this.apply({ t: 'EMOTE', emoji, seat }, { pid: this.pid, host: true })
        }, 700)
      }
    }
  }
}
