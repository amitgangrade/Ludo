// Heuristic bot: scores each legal move and picks the best with a little
// noise. Only ever chooses from legalMoves(), so bots are incapable of
// illegal play by construction.

import type { GameState, RoomState } from './types'
import { POS_HOME, POS_YARD, SEAT_COUNT, TOKENS_PER_SEAT } from './types'
import { absRing, isSafeRing } from './board'
import { legalMoves } from './legalMoves'

/** Can any opponent token reach absCell with a single 1..6 roll? */
function threatened(room: RoomState, game: GameState, seat: number, absCell: number): boolean {
  for (let s = 0; s < SEAT_COUNT; s++) {
    if (s === seat || room.seats[s].mode === 'closed' || game.ranks[s] != null) continue
    for (let i = 0; i < TOKENS_PER_SEAT; i++) {
      const p = game.tokens[s * TOKENS_PER_SEAT + i]
      if (p < 0 || p > 50) continue
      const abs = absRing(s, p)
      const dist = (absCell - abs + 52) % 52
      if (dist >= 1 && dist <= 6 && p + dist <= 50) return true
    }
  }
  return false
}

export function pickBotMove(room: RoomState, rand: () => number): number | null {
  const game = room.game
  if (!game) return null
  const seat = game.turn.seat
  const options = legalMoves(game, room.rules)
  if (options.length === 0) return null

  const myBase = seat * TOKENS_PER_SEAT
  const active = game.tokens
    .slice(myBase, myBase + TOKENS_PER_SEAT)
    .filter((p) => p >= 0 && p < POS_HOME).length

  let best = options[0].token
  let bestScore = -Infinity
  for (const opt of options) {
    let score = 0
    const landsOnRing = opt.to <= 50
    const absTo = landsOnRing ? absRing(seat, opt.to) : -1
    const safeTo = !landsOnRing || isSafeRing(absTo)

    if (opt.from === POS_YARD) {
      score += 6
      if (active === 0) score += 6
      else if (active === 1) score += 2
    }
    if (landsOnRing && !isSafeRing(absTo)) {
      for (let s = 0; s < SEAT_COUNT; s++) {
        if (s === seat || room.seats[s].mode === 'closed' || game.ranks[s] != null) continue
        for (let i = 0; i < TOKENS_PER_SEAT; i++) {
          const p = game.tokens[s * TOKENS_PER_SEAT + i]
          if (p >= 0 && p <= 50 && absRing(s, p) === absTo) score += 14
        }
      }
    }
    if (opt.to === POS_HOME) score += 10
    if (opt.from <= 50 && opt.to > 50 && opt.to < POS_HOME) score += 5
    if (landsOnRing && isSafeRing(absTo)) score += 3
    if (opt.from >= 0 && opt.from <= 50) {
      const absFrom = absRing(seat, opt.from)
      if (!isSafeRing(absFrom) && threatened(room, game, seat, absFrom)) score += 7
    }
    if (!safeTo && threatened(room, game, seat, absTo)) score -= 6
    score += opt.to * 0.03
    score += rand() * 1.2

    if (score > bestScore) {
      bestScore = score
      best = opt.token
    }
  }
  return best
}
