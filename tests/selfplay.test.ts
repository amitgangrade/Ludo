// Randomized self-play fuzz: bots play complete games under random rule
// combinations. Asserts the engine never rejects a bot action, never produces
// an invalid state, and that games always terminate.

import { describe, expect, it } from 'vitest'
import { makeRoom, reduce } from '../src/engine/reduce'
import { legalMoves } from '../src/engine/legalMoves'
import { pickBotMove } from '../src/engine/bot'
import { mulberry32, rollDie } from '../src/engine/rng'
import type { Actor, RoomState } from '../src/engine/types'
import { POS_HOME, POS_YARD, SEAT_COUNT, TOKENS_PER_SEAT } from '../src/engine/types'

const ADMIN: Actor = { pid: 'p0' }
const HOST: Actor = { pid: '', host: true }

function assertInvariants(room: RoomState) {
  const g = room.game!
  expect(g.tokens.length).toBe(SEAT_COUNT * TOKENS_PER_SEAT)
  for (const p of g.tokens) {
    expect(p).toBeGreaterThanOrEqual(POS_YARD)
    expect(p).toBeLessThanOrEqual(POS_HOME)
  }
  // no two different-color tokens share a non-safe ring cell (would mean a
  // missed capture) — checked via the reducer's own capture logic invariant:
  // every occupied non-safe abs cell hosts tokens of exactly one seat.
  const cellOwners = new Map<number, Set<number>>()
  for (let s = 0; s < SEAT_COUNT; s++) {
    for (let i = 0; i < TOKENS_PER_SEAT; i++) {
      const p = g.tokens[s * TOKENS_PER_SEAT + i]
      if (p >= 0 && p <= 50) {
        const abs = (s * 13 + p) % 52
        if (!cellOwners.has(abs)) cellOwners.set(abs, new Set())
        cellOwners.get(abs)!.add(s)
      }
    }
  }
  const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47])
  for (const [cell, owners] of cellOwners) {
    if (!SAFE.has(cell)) expect(owners.size).toBe(1)
  }
}

function playGame(seed: number): { room: RoomState; steps: number } {
  const rand = mulberry32(seed)
  let room = makeRoom('FUZZ' + seed, 'p0', 'Fuzzer')
  const twoPlayer = seed % 5 === 0
  if (twoPlayer) {
    for (const s of [1, 3]) {
      room = reduce(room, { t: 'SET_SEAT_MODE', seat: s, mode: 'closed' }, ADMIN).room
    }
  }
  room = reduce(
    room,
    {
      t: 'SET_RULES',
      rules: {
        need6: seed % 2 === 0,
        extraOnCapture: seed % 3 !== 0,
        extraOnHome: seed % 4 !== 0,
        threeSixVoid: seed % 2 === 1,
      },
    },
    ADMIN,
  ).room
  const started = reduce(room, { t: 'START' }, ADMIN)
  expect(started.ok).toBe(true)
  room = started.room

  let steps = 0
  while (!room.game!.over) {
    steps++
    expect(steps).toBeLessThan(8000)
    const g = room.game!
    if (g.turn.phase === 'roll') {
      const res = reduce(room, { t: 'ROLL', die: rollDie(rand) }, HOST)
      expect(res.ok).toBe(true)
      room = res.room
    } else {
      const options = legalMoves(g, room.rules)
      expect(options.length).toBeGreaterThan(0)
      // coherence: an out-of-list token must be rejected
      const legalSet = new Set(options.map((o) => o.token))
      for (let t = 0; t < 16; t++) {
        if (!legalSet.has(t)) {
          expect(reduce(room, { t: 'MOVE', token: t }, HOST).ok).toBe(false)
          break
        }
      }
      const token =
        rand() < 0.7
          ? pickBotMove(room, rand)!
          : options[Math.floor(rand() * options.length)].token
      const res = reduce(room, { t: 'MOVE', token }, HOST)
      expect(res.ok).toBe(true)
      room = res.room
    }
    assertInvariants(room)
  }
  return { room, steps }
}

describe('self-play fuzz', () => {
  it('bots complete games under many rule combinations', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const { room } = playGame(seed)
      const g = room.game!
      expect(g.over).toBe(true)
      expect(room.phase).toBe('ended')
      const places = g.ranks.filter((r): r is number => r != null).sort()
      const participants = room.seats.filter((s) => s.mode !== 'closed').length
      expect(places).toEqual(Array.from({ length: participants }, (_, i) => i + 1))
    }
  }, 30000)
})
