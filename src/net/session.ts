// Session: one per tab. Runs as guest (render snapshots, send intents) or
// host (owns a HostCore), and handles the failure choreography: staleness
// detection, priority-jittered claims with a gather window, epoch-based
// abdication, proactive yield on backgrounding, and seat reclaim.

import type { Action, GameEvent, RoomState } from '../engine/types'
import { PROTOCOL_VERSION } from '../engine/types'
import { cmpVer, hostPriority } from './protocol'
import type { ByeMsg, ClaimMsg, HelloMsg, IntentMsg, PingMsg, SnapMsg, Version } from './protocol'
import type { MsgKind, Transport } from './transport'
import { HostCore } from './host'

const HOST_STALE_MS = 15000
const CLAIM_GATHER_MS = 1000
const RECLAIM_RETRY_MS = 4000

export type Role = 'host' | 'guest'
export type Conn = 'connecting' | 'ready'

export interface SessionCallbacks {
  onState(room: RoomState, events: GameEvent[], ver: Version): void
  onRole?(role: Role): void
  onConn?(conn: Conn): void
  onProtoMismatch?(): void
}

export interface SessionOpts {
  transport: Transport | null
  pid: string
  sid: string
  name: string
  rand?: () => number
  /** Provided by the room creator (and solo mode) to bootstrap as host. */
  initialRoom?: RoomState
  cbs: SessionCallbacks
}

export class Session {
  role: Role = 'guest'
  room: RoomState | null = null
  ver: Version = { e: 0, s: 0 }
  hostCore: HostCore | null = null

  private hostPid = ''
  private hostPeer = '' // transport id of the acting host
  private lastLiveAt = 0
  private claiming: { proposed: number; gather: ReturnType<typeof setTimeout> } | null = null
  private electionTimer: ReturnType<typeof setTimeout> | null = null
  private intervals: ReturnType<typeof setInterval>[] = []
  private reclaimAt = 0
  private destroyed = false
  private readonly opts: SessionOpts
  private readonly rand: () => number

  constructor(opts: SessionOpts) {
    this.opts = opts
    this.rand = opts.rand ?? Math.random
  }

  get pid() {
    return this.opts.pid
  }

  async start(code: string) {
    const t = this.opts.transport
    if (t) {
      t.onMessage((kind, data, from) => this.onMessage(kind, data, from))
      t.onPeerJoin((peer) => {
        if (this.role === 'host') this.hostCore?.sendSnapTo(peer)
        else this.sendHello(peer)
      })
      t.onPeerLeave((peer) => {
        if (this.role === 'guest' && peer && peer === this.hostPeer) {
          this.startElection('gone')
        }
      })
      await t.join(code)
    }
    if (this.opts.initialRoom) {
      this.becomeHost(this.opts.initialRoom, { e: 1, s: 0 })
      this.opts.cbs.onConn?.('ready')
    } else {
      this.opts.cbs.onConn?.('connecting')
      this.sendHello()
    }
    // All intervals are role-guarded so they stay correct across host
    // migrations (a creator can end up guest and vice versa).
    this.intervals.push(
      setInterval(() => {
        if (!this.room) this.sendHello()
      }, 3000),
    )
    this.intervals.push(
      setInterval(() => {
        if (this.role === 'guest') this.opts.transport?.send('ping', this.pingMsg())
      }, 2000),
    )
    this.intervals.push(
      setInterval(() => {
        if (
          this.role === 'guest' &&
          this.room &&
          this.lastLiveAt > 0 &&
          Date.now() - this.lastLiveAt > HOST_STALE_MS
        ) {
          this.startElection('stale')
        }
      }, 2000),
    )
  }

  destroy() {
    this.destroyed = true
    this.intervals.forEach(clearInterval)
    if (this.electionTimer) clearTimeout(this.electionTimer)
    this.cancelClaim()
    this.hostCore?.stop()
    this.opts.transport?.leave()
  }

  /** Submit a user action from this device. */
  submit(action: Action) {
    if (this.role === 'host') {
      this.hostCore?.submit(action, this.opts.pid)
    } else {
      const msg: IntentMsg = { pid: this.opts.pid, sid: this.opts.sid, action }
      this.opts.transport?.send('intent', msg)
    }
  }

  // ---------------------------------------------------------- lifecycle
  /** Backgrounded: hand hosting to someone connected before iOS freezes us. */
  onHidden() {
    if (this.role !== 'host' || !this.opts.transport || !this.room) return
    const successor = this.room.seats.some(
      (s) => s.pid && s.pid !== this.opts.pid && s.connected && s.controller === 'human',
    )
    if (!successor) return
    const bye: ByeMsg = { pid: this.opts.pid, epoch: this.ver.e }
    this.opts.transport.send('bye', bye)
    this.abdicate()
  }

  /** Foregrounded: treat as a cold rejoin — hello now, full rejoin if stale. */
  onVisible() {
    if (!this.opts.transport || this.role === 'host') return
    this.sendHello()
    setTimeout(() => {
      if (this.destroyed || this.role !== 'guest') return
      if (Date.now() - this.lastLiveAt > 4000) {
        void this.opts.transport!.rejoin().then(() => this.sendHello())
      }
    }, 3000)
  }

  // ---------------------------------------------------------- messaging
  private sendHello(to?: string) {
    const msg: HelloMsg = {
      pid: this.opts.pid,
      sid: this.opts.sid,
      name: this.opts.name,
      proto: PROTOCOL_VERSION,
    }
    this.opts.transport?.send('hello', msg, to)
  }

  private pingMsg(): PingMsg {
    return { pid: this.opts.pid, sid: this.opts.sid }
  }

  private onMessage(kind: MsgKind, data: unknown, from: string) {
    if (this.destroyed) return
    switch (kind) {
      case 'hello': {
        const msg = data as HelloMsg
        if (this.role === 'host' && this.hostCore) {
          this.hostCore.noteAlive(msg.pid)
          this.hostCore.sendSnapTo(from)
        }
        break
      }
      case 'ping':
        if (this.role === 'host') this.hostCore?.noteAlive((data as PingMsg).pid)
        break
      case 'intent':
        if (this.role === 'host') this.hostCore?.handleIntent(data as IntentMsg)
        break
      case 'snap':
        this.onSnap(data as SnapMsg, from)
        break
      case 'claim':
        this.onClaim(data as ClaimMsg, from)
        break
      case 'bye': {
        const msg = data as ByeMsg
        if (this.role === 'guest' && msg.pid === this.hostPid) this.startElection('bye')
        break
      }
    }
  }

  private onSnap(msg: SnapMsg, from: string) {
    if (msg.live) {
      this.lastLiveAt = Date.now()
      this.hostPeer = from
      if (this.electionTimer) {
        clearTimeout(this.electionTimer)
        this.electionTimer = null
      }
      this.cancelClaim()
      if (this.role === 'host' && msg.hostPid !== this.opts.pid) {
        // Two live hosts. Higher epoch wins; equal epochs resolve by priority.
        const mine = this.ver.e
        const theirPrio = this.room ? hostPriority(this.room, msg.hostPid) : 99
        const myPrio = this.room ? hostPriority(this.room, this.opts.pid) : 99
        if (msg.ver.e > mine || (msg.ver.e === mine && theirPrio >= 0 && theirPrio < myPrio)) {
          this.abdicate()
        } else {
          this.hostCore?.sendSnapTo(from) // assert my authority back
          return
        }
      }
    }
    if (cmpVer(msg.ver, this.ver) <= 0) return
    const contiguous =
      this.room != null && msg.ver.e === this.ver.e && msg.ver.s === this.ver.s + 1
    const first = this.room == null
    this.room = msg.room
    this.ver = msg.ver
    this.hostPid = msg.hostPid
    if (first) {
      this.opts.cbs.onConn?.('ready')
      if (msg.room.protocol !== PROTOCOL_VERSION) this.opts.cbs.onProtoMismatch?.()
    }
    this.opts.cbs.onState(msg.room, contiguous ? msg.events : [], msg.ver)
    this.maybeReclaim()
  }

  private onClaim(msg: ClaimMsg, from: string) {
    if (msg.pid === this.opts.pid) return
    if (this.role === 'host') {
      if (msg.epoch > this.ver.e + 1) {
        this.abdicate() // the room has moved epochs beyond me; I'm the stale one
      } else {
        this.hostCore?.sendSnapTo(from) // alive — veto the claim
      }
      return
    }
    if (!this.room) return
    const myPrio = hostPriority(this.room, this.opts.pid)
    const theirPrio = hostPriority(this.room, msg.pid)
    const theyOutrankMe =
      (theirPrio >= 0 && theirPrio < myPrio) || (theirPrio === myPrio && msg.pid < this.opts.pid)
    if (this.claiming) {
      if (msg.epoch > this.claiming.proposed || theyOutrankMe) this.cancelClaim()
    } else if (this.electionTimer && theyOutrankMe) {
      // A higher-priority peer beat us to it — stand down before claiming.
      clearTimeout(this.electionTimer)
      this.electionTimer = null
    }
    // Gather help: if we hold newer state than the claimer, hand it over.
    if (msg.have == null || cmpVer(this.ver, msg.have) > 0) {
      const reply: SnapMsg = {
        ver: { ...this.ver },
        room: this.room,
        events: [],
        hostPid: this.hostPid,
        live: false,
      }
      this.opts.transport?.send('snap', reply, from)
    }
  }

  // ---------------------------------------------------------- election
  private startElection(reason: 'stale' | 'bye' | 'gone') {
    if (this.destroyed || this.role === 'host' || this.claiming || this.electionTimer) return
    if (!this.room) return
    const prio = hostPriority(this.room, this.opts.pid)
    if (prio < 0) return // spectators never claim
    const fast = reason !== 'stale'
    const delay = (fast ? 150 : 400) * prio + this.rand() * (fast ? 100 : 300)
    const scheduledAt = Date.now()
    this.electionTimer = setTimeout(() => {
      this.electionTimer = null
      if (this.destroyed || this.role !== 'guest' || this.claiming) return
      // Abort only if a live snapshot arrived AFTER the trigger (a bye/gone
      // election must not be fooled by the dead host's final heartbeats).
      if (this.lastLiveAt > scheduledAt) return
      const msg: ClaimMsg = {
        pid: this.opts.pid,
        sid: this.opts.sid,
        epoch: this.ver.e + 1,
        have: { ...this.ver },
      }
      this.opts.transport?.send('claim', msg)
      this.claiming = {
        proposed: this.ver.e + 1,
        gather: setTimeout(() => this.promote(), CLAIM_GATHER_MS),
      }
    }, delay)
  }

  private cancelClaim() {
    if (this.claiming) {
      clearTimeout(this.claiming.gather)
      this.claiming = null
    }
  }

  private promote() {
    if (!this.claiming || !this.room || this.destroyed) return
    const epoch = Math.max(this.claiming.proposed, this.ver.e + 1)
    this.claiming = null
    this.becomeHost(structuredClone(this.room), { e: epoch, s: this.ver.s })
  }

  private becomeHost(room: RoomState, ver: Version) {
    this.cancelClaim()
    if (this.electionTimer) {
      clearTimeout(this.electionTimer)
      this.electionTimer = null
    }
    this.role = 'host'
    this.hostPid = this.opts.pid
    this.hostCore = new HostCore({
      room,
      ver,
      pid: this.opts.pid,
      transport: this.opts.transport,
      rand: this.rand,
      onState: (r, events, v) => {
        this.room = r
        this.ver = v
        this.opts.cbs.onState(r, events, v)
      },
    })
    this.opts.cbs.onRole?.('host')
    this.hostCore.start()
  }

  private abdicate() {
    this.hostCore?.stop()
    this.hostCore = null
    this.role = 'guest'
    this.lastLiveAt = Date.now()
    this.opts.cbs.onRole?.('guest')
  }

  /** If our seat is being bot-driven (we were away), take it back. */
  private maybeReclaim() {
    const room = this.room
    if (!room || room.phase !== 'playing') return
    const seat = room.seats.findIndex((s) => s.pid === this.opts.pid)
    if (seat < 0 || room.seats[seat].controller !== 'bot') return
    if (Date.now() - this.reclaimAt < RECLAIM_RETRY_MS) return
    this.reclaimAt = Date.now()
    this.submit({ t: 'RECLAIM', seat })
  }
}
