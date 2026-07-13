import type { GameState, Rules } from './types'
import { POS_HOME, POS_YARD, TOKENS_PER_SEAT } from './types'

export interface MoveOption {
  token: number
  from: number
  to: number
}

/** Legal moves for the current actor given the rolled die. Single source of
 *  truth for the reducer, the UI's tap targets, and the bots. */
export function legalMoves(game: GameState, rules: Rules): MoveOption[] {
  const { seat, die, phase } = game.turn
  if (phase !== 'move' || die == null) return []
  const out: MoveOption[] = []
  for (let i = 0; i < TOKENS_PER_SEAT; i++) {
    const token = seat * TOKENS_PER_SEAT + i
    const p = game.tokens[token]
    if (p === POS_YARD) {
      if (die === 6 || !rules.need6) out.push({ token, from: p, to: 0 })
    } else if (p >= 0 && p < POS_HOME) {
      const to = p + die
      if (to <= POS_HOME) out.push({ token, from: p, to })
    }
  }
  return out
}
