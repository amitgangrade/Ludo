// Pure game/room state types. This module (and everything in engine/) must
// stay free of DOM, network, and timer imports — the same code runs on the
// host, on guests (for move hints), and in headless tests.

export const PROTOCOL_VERSION = 1

export const SEAT_COUNT = 4
export const TOKENS_PER_SEAT = 4

/** Token progress in own-color space: -1 yard, 0..50 ring, 51..55 home column, 56 home. */
export const POS_YARD = -1
export const POS_HOME = 56
export const RING_STEPS = 51 // progress 0..50 lies on the shared ring

export type SeatMode = 'open' | 'bot' | 'closed'
export type Controller = 'human' | 'bot'

export interface Persona {
  name: string
  emoji: string
}

export interface Seat {
  mode: SeatMode
  /** Owning player id — persists across disconnects and bot takeovers. */
  pid: string | null
  name: string
  controller: Controller
  persona: Persona | null
  connected: boolean
}

export interface Rules {
  /** Must roll a 6 to leave the yard (OFF: any roll can spawn). */
  need6: boolean
  extraOnCapture: boolean
  extraOnHome: boolean
  threeSixVoid: boolean
  /** 0 = no turn timer. */
  timerSec: 0 | 15 | 30 | 60
}

export const DEFAULT_RULES: Rules = {
  need6: true,
  extraOnCapture: true,
  extraOnHome: true,
  threeSixVoid: true,
  timerSec: 0,
}

export type TurnPhase = 'roll' | 'move'

export interface Turn {
  seat: number
  phase: TurnPhase
  die: number | null
  /** Consecutive sixes rolled this turn (for the three-six void rule). */
  sixChain: number
}

export interface GameState {
  /** 16 entries, tokens[seat*4+i], values POS_YARD..POS_HOME. */
  tokens: number[]
  turn: Turn
  /** Podium place per seat (1-based) or null. */
  ranks: (number | null)[]
  nextRank: number
  over: boolean
  /** True while the current (human) actor is disconnected — pause-and-wait. */
  paused: boolean
  /** Remaining turn-timer ms; only meaningful when rules.timerSec > 0. */
  timerMs: number
}

export type RoomPhase = 'lobby' | 'playing' | 'ended'

export interface RoomState {
  protocol: number
  code: string
  phase: RoomPhase
  adminPid: string
  /** Player ids in join order; host priority is adminPid first, then this order. */
  joinOrder: string[]
  seats: Seat[]
  rules: Rules
  game: GameState | null
}

// ---------------------------------------------------------------------------
// Actions (validated + applied by the pure reducer)

export type Action =
  | { t: 'CLAIM_SEAT'; seat: number; name: string }
  | { t: 'LEAVE_SEAT' }
  | { t: 'SET_SEAT_MODE'; seat: number; mode: SeatMode }
  | { t: 'KICK'; seat: number }
  | { t: 'SET_RULES'; rules: Partial<Rules> }
  | { t: 'START' }
  | { t: 'ROLL'; die: number }
  | { t: 'MOVE'; token: number; timeout?: boolean }
  | { t: 'TIMEOUT' }
  | { t: 'CONVERT'; seat: number }
  | { t: 'RECLAIM'; seat: number }
  | { t: 'EMOTE'; emoji: string; seat?: number }
  | { t: 'PRESENCE'; connected: boolean[] }
  | { t: 'TICK'; ms: number }
  | { t: 'REMATCH' }
  | { t: 'TO_LOBBY' }

/** Who is submitting the action. host=true marks host-originated automation
 *  (bot moves, timeouts, presence) which bypasses per-player ownership checks.
 *  hostDevice=true marks a user action from the acting host's device — it
 *  gains admin-like powers (convert/kick/rematch) but NOT ownership bypass,
 *  so a migrated host can unstick a game without being able to move other
 *  players' tokens. */
export interface Actor {
  pid: string
  host?: boolean
  hostDevice?: boolean
}

// ---------------------------------------------------------------------------
// Events — emitted by the reducer for UI animation/sound. Guests replay these.

export type GameEvent =
  | { e: 'seats' }
  | { e: 'rules' }
  | { e: 'started' }
  | { e: 'rolled'; seat: number; die: number }
  | { e: 'moved'; seat: number; token: number; from: number; to: number }
  | { e: 'spawned'; seat: number; token: number }
  | { e: 'captured'; seat: number; token: number; by: number }
  | { e: 'finished'; seat: number; token: number }
  | { e: 'rank'; seat: number; place: number }
  | { e: 'extraRoll'; seat: number }
  | { e: 'threeSixes'; seat: number }
  | { e: 'noMoves'; seat: number }
  | { e: 'timeout'; seat: number }
  | { e: 'turn'; seat: number }
  | { e: 'gameOver' }
  | { e: 'emote'; seat: number; emoji: string }
  | { e: 'converted'; seat: number }
  | { e: 'reclaimed'; seat: number }
  | { e: 'paused'; seat: number }
  | { e: 'resumed' }

export interface ReduceResult {
  room: RoomState
  events: GameEvent[]
  /** False when the action was rejected (state unchanged, no events). */
  ok: boolean
  reason?: string
}

export const EMOJIS = ['😂', '👍', '🎲', '😭', '🔥', '😱'] as const

export const SEAT_COLORS = ['red', 'green', 'yellow', 'blue'] as const
export type SeatColor = (typeof SEAT_COLORS)[number]
