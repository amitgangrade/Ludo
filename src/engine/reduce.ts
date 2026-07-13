// The authoritative pure reducer. Every state change in the app — lobby edits,
// dice, moves, presence, timers — flows through reduce() on the host, and the
// resulting room + events are what guests render. No Date, no RNG, no I/O:
// dice values arrive inside actions so identical inputs give identical outputs
// on any peer (this is what makes host migration safe).

import type {
  Action,
  Actor,
  GameEvent,
  GameState,
  ReduceResult,
  RoomState,
  Rules,
  Seat,
} from './types'
import { DEFAULT_RULES, EMOJIS, POS_HOME, POS_YARD, PROTOCOL_VERSION, SEAT_COUNT, TOKENS_PER_SEAT } from './types'
import { absRing, isSafeRing } from './board'
import { legalMoves } from './legalMoves'
import { nextPersona } from './names'

export function makeRoom(code: string, adminPid: string, adminName: string): RoomState {
  const seats: Seat[] = Array.from({ length: SEAT_COUNT }, () => ({
    mode: 'open' as const,
    pid: null,
    name: '',
    controller: 'human' as const,
    persona: null,
    connected: false,
  }))
  seats[0] = { ...seats[0], pid: adminPid, name: adminName, connected: true }
  return {
    protocol: PROTOCOL_VERSION,
    code,
    phase: 'lobby',
    adminPid,
    joinOrder: [adminPid],
    seats,
    rules: { ...DEFAULT_RULES },
    game: null,
  }
}

function freshGame(room: RoomState): GameState {
  return {
    tokens: Array(SEAT_COUNT * TOKENS_PER_SEAT).fill(POS_YARD),
    turn: { seat: firstParticipant(room), phase: 'roll', die: null, sixChain: 0 },
    ranks: Array(SEAT_COUNT).fill(null),
    nextRank: 1,
    over: false,
    paused: false,
    timerMs: room.rules.timerSec * 1000,
  }
}

const isParticipant = (room: RoomState, seat: number) => room.seats[seat].mode !== 'closed'

function firstParticipant(room: RoomState): number {
  for (let s = 0; s < SEAT_COUNT; s++) if (isParticipant(room, s)) return s
  return 0
}

function nextTurnSeat(room: RoomState, game: GameState, from: number): number {
  for (let i = 1; i <= SEAT_COUNT; i++) {
    const s = (from + i) % SEAT_COUNT
    if (isParticipant(room, s) && game.ranks[s] == null) return s
  }
  return from
}

function unfinishedSeats(room: RoomState, game: GameState): number[] {
  const out: number[] = []
  for (let s = 0; s < SEAT_COUNT; s++) {
    if (isParticipant(room, s) && game.ranks[s] == null) out.push(s)
  }
  return out
}

function refreshPause(room: RoomState, events: GameEvent[]) {
  const g = room.game
  if (!g || room.phase !== 'playing' || g.over) return
  const actor = room.seats[g.turn.seat]
  const shouldPause = actor.controller === 'human' && !actor.connected
  if (shouldPause !== g.paused) {
    g.paused = shouldPause
    events.push(shouldPause ? { e: 'paused', seat: g.turn.seat } : { e: 'resumed' })
  }
}

function endTurn(room: RoomState, events: GameEvent[]) {
  const g = room.game!
  const next = nextTurnSeat(room, g, g.turn.seat)
  g.turn = { seat: next, phase: 'roll', die: null, sixChain: 0 }
  g.timerMs = room.rules.timerSec * 1000
  events.push({ e: 'turn', seat: next })
  refreshPause(room, events)
}

function seatOf(room: RoomState, pid: string): number {
  return room.seats.findIndex((s) => s.pid === pid)
}

const isAdminLike = (room: RoomState, by: Actor) =>
  by.host === true || by.hostDevice === true || by.pid === room.adminPid

export function reduce(prev: RoomState, action: Action, by: Actor): ReduceResult {
  const rej = (reason: string): ReduceResult => ({ room: prev, events: [], ok: false, reason })
  const room: RoomState = structuredClone(prev)
  const events: GameEvent[] = []
  const ok = (): ReduceResult => ({ room, events, ok: true })

  switch (action.t) {
    // ----------------------------------------------------------- lobby
    case 'CLAIM_SEAT': {
      if (room.phase !== 'lobby') return rej('not in lobby')
      const { seat } = action
      const target = room.seats[seat]
      if (!target || target.mode !== 'open') return rej('seat unavailable')
      if (target.pid && target.pid !== by.pid) return rej('seat taken')
      const current = seatOf(room, by.pid)
      if (current >= 0 && current !== seat) {
        room.seats[current] = { ...room.seats[current], pid: null, name: '', connected: false }
      }
      const name = action.name.trim().slice(0, 16) || 'Player'
      room.seats[seat] = { ...target, pid: by.pid, name, controller: 'human', connected: true }
      if (!room.joinOrder.includes(by.pid)) room.joinOrder.push(by.pid)
      events.push({ e: 'seats' })
      return ok()
    }
    case 'LEAVE_SEAT': {
      if (room.phase !== 'lobby') return rej('not in lobby')
      const current = seatOf(room, by.pid)
      if (current < 0) return rej('not seated')
      room.seats[current] = { ...room.seats[current], pid: null, name: '', connected: false }
      events.push({ e: 'seats' })
      return ok()
    }
    case 'SET_SEAT_MODE': {
      if (room.phase !== 'lobby') return rej('not in lobby')
      if (!isAdminLike(room, by)) return rej('admin only')
      const { seat, mode } = action
      const target = room.seats[seat]
      if (!target) return rej('bad seat')
      if (target.pid === room.adminPid && mode !== 'open') return rej('cannot remove admin seat')
      room.seats[seat] = {
        mode,
        pid: null,
        name: '',
        controller: mode === 'bot' ? 'bot' : 'human',
        persona: null,
        connected: false,
      }
      if (mode === 'bot') room.seats[seat].persona = nextPersona(room)
      events.push({ e: 'seats' })
      return ok()
    }
    case 'KICK': {
      if (room.phase !== 'lobby') return rej('not in lobby')
      if (!isAdminLike(room, by)) return rej('admin only')
      const target = room.seats[action.seat]
      if (!target?.pid) return rej('seat empty')
      if (target.pid === room.adminPid) return rej('cannot kick admin')
      room.seats[action.seat] = { ...target, pid: null, name: '', connected: false }
      events.push({ e: 'seats' })
      return ok()
    }
    case 'SET_RULES': {
      if (room.phase !== 'lobby') return rej('not in lobby')
      if (!isAdminLike(room, by)) return rej('admin only')
      const merged: Rules = { ...room.rules, ...action.rules }
      if (![0, 15, 30, 60].includes(merged.timerSec)) return rej('bad timer')
      room.rules = merged
      events.push({ e: 'rules' })
      return ok()
    }
    case 'START': {
      if (room.phase !== 'lobby') return rej('not in lobby')
      if (!isAdminLike(room, by)) return rej('admin only')
      let humans = 0
      for (const s of room.seats) if (s.mode === 'open' && s.pid) humans++
      if (humans < 1) return rej('need a human')
      for (let i = 0; i < SEAT_COUNT; i++) {
        const s = room.seats[i]
        if (s.mode === 'open' && !s.pid) {
          room.seats[i] = { ...s, mode: 'bot', controller: 'bot', persona: nextPersona(room) }
        } else if (s.mode === 'bot' && !s.persona) {
          room.seats[i] = { ...s, controller: 'bot', persona: nextPersona(room) }
        } else if (s.mode === 'bot') {
          room.seats[i] = { ...s, controller: 'bot' }
        }
      }
      const participants = room.seats.filter((s) => s.mode !== 'closed').length
      if (participants < 2) return rej('need 2+ players')
      room.phase = 'playing'
      room.game = freshGame(room)
      events.push({ e: 'started' }, { e: 'turn', seat: room.game.turn.seat })
      refreshPause(room, events)
      return ok()
    }

    // ----------------------------------------------------------- game
    case 'ROLL': {
      const g = room.game
      if (room.phase !== 'playing' || !g || g.over) return rej('not playing')
      if (g.turn.phase !== 'roll') return rej('not roll phase')
      const die = action.die
      if (!Number.isInteger(die) || die < 1 || die > 6) return rej('bad die')
      const seat = g.turn.seat
      const actor = room.seats[seat]
      if (!by.host && (actor.pid !== by.pid || actor.controller !== 'human')) return rej('not your turn')

      g.turn.die = die
      g.turn.phase = 'move'
      if (die === 6) g.turn.sixChain += 1
      else g.turn.sixChain = 0
      events.push({ e: 'rolled', seat, die })

      if (room.rules.threeSixVoid && die === 6 && g.turn.sixChain >= 3) {
        events.push({ e: 'threeSixes', seat })
        endTurn(room, events)
        return ok()
      }
      if (legalMoves(g, room.rules).length === 0) {
        events.push({ e: 'noMoves', seat })
        endTurn(room, events)
        return ok()
      }
      return ok()
    }
    case 'MOVE': {
      const g = room.game
      if (room.phase !== 'playing' || !g || g.over) return rej('not playing')
      if (g.turn.phase !== 'move' || g.turn.die == null) return rej('not move phase')
      const seat = g.turn.seat
      const actor = room.seats[seat]
      if (!by.host && (actor.pid !== by.pid || actor.controller !== 'human')) return rej('not your turn')
      const option = legalMoves(g, room.rules).find((m) => m.token === action.token)
      if (!option) return rej('illegal move')

      if (action.timeout) events.push({ e: 'timeout', seat })
      const die = g.turn.die
      const { token, from, to } = option
      g.tokens[token] = to
      if (from === POS_YARD) events.push({ e: 'spawned', seat, token })
      else events.push({ e: 'moved', seat, token, from, to })

      let captures = 0
      if (to <= 50) {
        const abs = absRing(seat, to)
        if (!isSafeRing(abs)) {
          for (let s = 0; s < SEAT_COUNT; s++) {
            if (s === seat || !isParticipant(room, s) || g.ranks[s] != null) continue
            for (let i = 0; i < TOKENS_PER_SEAT; i++) {
              const t = s * TOKENS_PER_SEAT + i
              const p = g.tokens[t]
              if (p >= 0 && p <= 50 && absRing(s, p) === abs) {
                g.tokens[t] = POS_YARD
                captures++
                events.push({ e: 'captured', seat: s, token: t, by: seat })
              }
            }
          }
        }
      }

      const finished = to === POS_HOME
      if (finished) events.push({ e: 'finished', seat, token })

      let justRanked = false
      if (finished) {
        const allHome = g.tokens
          .slice(seat * TOKENS_PER_SEAT, seat * TOKENS_PER_SEAT + TOKENS_PER_SEAT)
          .every((p) => p === POS_HOME)
        if (allHome) {
          g.ranks[seat] = g.nextRank++
          justRanked = true
          events.push({ e: 'rank', seat, place: g.ranks[seat]! })
        }
      }

      const remaining = unfinishedSeats(room, g)
      if (remaining.length <= 1) {
        if (remaining.length === 1) {
          g.ranks[remaining[0]] = g.nextRank++
          events.push({ e: 'rank', seat: remaining[0], place: g.ranks[remaining[0]]! })
        }
        g.over = true
        g.paused = false
        room.phase = 'ended'
        events.push({ e: 'gameOver' })
        return ok()
      }

      const extra =
        !justRanked &&
        (die === 6 ||
          (captures > 0 && room.rules.extraOnCapture) ||
          (finished && room.rules.extraOnHome))
      if (extra) {
        g.turn.phase = 'roll'
        g.turn.die = null
        g.timerMs = room.rules.timerSec * 1000
        events.push({ e: 'extraRoll', seat })
      } else {
        endTurn(room, events)
      }
      return ok()
    }
    case 'TIMEOUT': {
      const g = room.game
      if (!by.host) return rej('host only')
      if (room.phase !== 'playing' || !g || g.over) return rej('not playing')
      if (g.turn.phase !== 'roll') return rej('use MOVE for move-phase timeout')
      events.push({ e: 'timeout', seat: g.turn.seat })
      endTurn(room, events)
      return ok()
    }
    case 'CONVERT': {
      const g = room.game
      if (room.phase !== 'playing' || !g || g.over) return rej('not playing')
      if (!isAdminLike(room, by)) return rej('admin only')
      const target = room.seats[action.seat]
      if (!target || target.mode === 'closed') return rej('bad seat')
      if (target.controller !== 'human' || !target.pid) return rej('not a human seat')
      room.seats[action.seat] = { ...target, controller: 'bot', persona: nextPersona(room) }
      events.push({ e: 'converted', seat: action.seat })
      refreshPause(room, events)
      return ok()
    }
    case 'RECLAIM': {
      const g = room.game
      if (room.phase !== 'playing' || !g || g.over) return rej('not playing')
      const target = room.seats[action.seat]
      if (!target || target.pid !== by.pid) return rej('not your seat')
      if (target.controller !== 'bot') return rej('not converted')
      room.seats[action.seat] = { ...target, controller: 'human', persona: null, connected: true }
      events.push({ e: 'reclaimed', seat: action.seat })
      refreshPause(room, events)
      return ok()
    }
    case 'EMOTE': {
      if (!EMOJIS.includes(action.emoji as (typeof EMOJIS)[number])) return rej('bad emoji')
      let seat: number
      if (by.host && action.seat != null) {
        seat = action.seat // host emoting on behalf of a bot
        if (!room.seats[seat] || room.seats[seat].mode === 'closed') return rej('bad seat')
      } else {
        seat = seatOf(room, by.pid)
        if (seat < 0) return rej('not seated')
      }
      events.push({ e: 'emote', seat, emoji: action.emoji })
      return ok()
    }
    case 'PRESENCE': {
      if (!by.host) return rej('host only')
      if (action.connected.length !== SEAT_COUNT) return rej('bad presence')
      let changed = false
      for (let i = 0; i < SEAT_COUNT; i++) {
        if (room.seats[i].pid && room.seats[i].connected !== action.connected[i]) {
          room.seats[i] = { ...room.seats[i], connected: action.connected[i] }
          changed = true
        }
      }
      if (!changed) return rej('no change')
      events.push({ e: 'seats' })
      refreshPause(room, events)
      return ok()
    }
    case 'TICK': {
      if (!by.host) return rej('host only')
      const g = room.game
      if (room.phase !== 'playing' || !g || g.over || g.paused) return rej('not ticking')
      if (room.rules.timerSec === 0) return rej('no timer')
      g.timerMs = Math.max(0, g.timerMs - action.ms)
      return ok()
    }
    case 'REMATCH': {
      if (room.phase !== 'ended') return rej('no game to rematch')
      if (!isAdminLike(room, by)) return rej('admin only')
      room.phase = 'playing'
      room.game = freshGame(room)
      events.push({ e: 'started' }, { e: 'turn', seat: room.game.turn.seat })
      refreshPause(room, events)
      return ok()
    }
    case 'TO_LOBBY': {
      if (room.phase !== 'ended') return rej('game not over')
      if (!isAdminLike(room, by)) return rej('admin only')
      room.phase = 'lobby'
      room.game = null
      events.push({ e: 'seats' })
      return ok()
    }
  }
}
