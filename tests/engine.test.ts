import { describe, expect, it } from 'vitest'
import { makeRoom, reduce } from '../src/engine/reduce'
import { legalMoves } from '../src/engine/legalMoves'
import { absRing, HOME_COL_XY, isSafeRing, RING_XY } from '../src/engine/board'
import type { Action, Actor, ReduceResult, RoomState, Rules } from '../src/engine/types'
import { POS_HOME, POS_YARD } from '../src/engine/types'

const ADMIN: Actor = { pid: 'p0' }
const HOST: Actor = { pid: '', host: true }
const P = (i: number): Actor => ({ pid: 'p' + i })

function expectOk(res: ReduceResult): RoomState {
  expect(res.reason ?? '').toBe('')
  expect(res.ok).toBe(true)
  return res.room
}

function expectRej(res: ReduceResult) {
  expect(res.ok).toBe(false)
}

/** Room with `humans` human seats (p0..pN), rest bots, started. */
function setup(rules: Partial<Rules> = {}, humans = 2, closeSeats: number[] = []): RoomState {
  let room = makeRoom('TEST42', 'p0', 'P0')
  for (let i = 1; i < humans; i++) {
    room = expectOk(reduce(room, { t: 'CLAIM_SEAT', seat: i, name: 'P' + i }, P(i)))
  }
  for (const s of closeSeats) {
    room = expectOk(reduce(room, { t: 'SET_SEAT_MODE', seat: s, mode: 'closed' }, ADMIN))
  }
  if (Object.keys(rules).length) {
    room = expectOk(reduce(room, { t: 'SET_RULES', rules }, ADMIN))
  }
  return expectOk(reduce(room, { t: 'START' }, ADMIN))
}

/** Directly rewrite game internals for edge-case setups (state is plain data). */
function patch(room: RoomState, fn: (r: RoomState) => void): RoomState {
  const r = structuredClone(room)
  fn(r)
  return r
}

const act = (room: RoomState, action: Action, by: Actor) => reduce(room, action, by)

describe('board geometry', () => {
  it('ring has 52 unique cells and correct anchors', () => {
    expect(RING_XY.length).toBe(52)
    expect(new Set(RING_XY.map((c) => c.join(','))).size).toBe(52)
    expect(RING_XY[0]).toEqual([1, 6]) // red start
    expect(RING_XY[13]).toEqual([8, 1]) // green start
    expect(RING_XY[26]).toEqual([13, 8]) // yellow start
    expect(RING_XY[39]).toEqual([6, 13]) // blue start
    expect(RING_XY[50]).toEqual([0, 7]) // red home entrance (own arm tip)
  })
  it('each color turns into its own home column after 50 ring steps', () => {
    const tips = [
      [0, 7],
      [7, 0],
      [14, 7],
      [7, 14],
    ]
    for (let seat = 0; seat < 4; seat++) {
      expect(RING_XY[absRing(seat, 50)]).toEqual(tips[seat])
      expect(HOME_COL_XY[seat].length).toBe(5)
    }
  })
  it('safe cells are the 4 starts and 4 stars', () => {
    for (const c of [0, 8, 13, 21, 26, 34, 39, 47]) expect(isSafeRing(c)).toBe(true)
    expect(isSafeRing(1)).toBe(false)
    expect(isSafeRing(2)).toBe(false)
  })
})

describe('lobby', () => {
  it('claims, moves, kicks and locks seats correctly', () => {
    let room = makeRoom('ROOM01', 'p0', 'Amit')
    expect(room.seats[0].pid).toBe('p0')
    room = expectOk(act(room, { t: 'CLAIM_SEAT', seat: 2, name: 'Bea' }, P(1)))
    expectRej(act(room, { t: 'CLAIM_SEAT', seat: 2, name: 'Cid' }, P(2)))
    // moving to another seat vacates the old one
    room = expectOk(act(room, { t: 'CLAIM_SEAT', seat: 1, name: 'Bea' }, P(1)))
    expect(room.seats[2].pid).toBeNull()
    expect(room.seats[1].pid).toBe('p1')
    expectRej(act(room, { t: 'SET_RULES', rules: { extraOnCapture: false } }, P(1)))
    expectRej(act(room, { t: 'KICK', seat: 0 }, ADMIN)) // cannot kick admin
    room = expectOk(act(room, { t: 'KICK', seat: 1 }, ADMIN))
    expect(room.seats[1].pid).toBeNull()
  })
  it('start fills open seats with uniquely named bots', () => {
    const room = setup({}, 1)
    const bots = room.seats.filter((s) => s.controller === 'bot')
    expect(bots.length).toBe(3)
    expect(new Set(bots.map((b) => b.persona!.name)).size).toBe(3)
    expect(room.phase).toBe('playing')
  })
  it('rejects start with fewer than 2 participants', () => {
    let room = makeRoom('ROOM02', 'p0', 'Amit')
    for (const s of [1, 2, 3]) {
      room = expectOk(act(room, { t: 'SET_SEAT_MODE', seat: s, mode: 'closed' }, ADMIN))
    }
    expectRej(act(room, { t: 'START' }, ADMIN))
  })
})

describe('rolling and spawning', () => {
  it('needs a 6 to spawn; other rolls with all tokens in yard auto-pass', () => {
    const room = setup()
    const res = act(room, { t: 'ROLL', die: 3 }, ADMIN)
    const r = expectOk(res)
    expect(res.events.map((e) => e.e)).toEqual(['rolled', 'noMoves', 'turn'])
    expect(r.game!.turn.seat).toBe(1)
  })
  it('spawn consumes the whole 6, lands on own start, grants extra roll', () => {
    let room = setup()
    room = expectOk(act(room, { t: 'ROLL', die: 6 }, ADMIN))
    const res = act(room, { t: 'MOVE', token: 0 }, ADMIN)
    room = expectOk(res)
    expect(room.game!.tokens[0]).toBe(0)
    expect(res.events.some((e) => e.e === 'spawned')).toBe(true)
    expect(res.events.some((e) => e.e === 'extraRoll')).toBe(true)
    expect(room.game!.turn).toMatchObject({ seat: 0, phase: 'roll' })
  })
  it('need6 off allows spawning on any roll', () => {
    let room = setup({ need6: false })
    room = expectOk(act(room, { t: 'ROLL', die: 3 }, ADMIN))
    expect(legalMoves(room.game!, room.rules).length).toBe(4)
    room = expectOk(act(room, { t: 'MOVE', token: 2 }, ADMIN))
    expect(room.game!.tokens[2]).toBe(0)
  })
  it('rejects rolls from the wrong player and wrong phase', () => {
    const room = setup({}, 2)
    expectRej(act(room, { t: 'ROLL', die: 4 }, P(1)))
    const rolled = expectOk(act(room, { t: 'ROLL', die: 6 }, ADMIN))
    expectRej(act(rolled, { t: 'ROLL', die: 2 }, ADMIN)) // move phase now
    expectRej(act(room, { t: 'ROLL', die: 7 }, ADMIN))
  })
})

describe('three consecutive sixes', () => {
  it('voids the turn on the third 6; earlier moves stand', () => {
    let room = setup()
    room = expectOk(act(room, { t: 'ROLL', die: 6 }, ADMIN))
    room = expectOk(act(room, { t: 'MOVE', token: 0 }, ADMIN)) // spawn
    room = expectOk(act(room, { t: 'ROLL', die: 6 }, ADMIN))
    room = expectOk(act(room, { t: 'MOVE', token: 0 }, ADMIN)) // 0 -> 6
    expect(room.game!.tokens[0]).toBe(6)
    const res = act(room, { t: 'ROLL', die: 6 }, ADMIN)
    room = expectOk(res)
    expect(res.events.some((e) => e.e === 'threeSixes')).toBe(true)
    expect(room.game!.turn.seat).toBe(1) // turn passed, third six unplayable
    expect(room.game!.tokens[0]).toBe(6) // prior moves stand
  })
  it('does not void when the rule is off', () => {
    let room = setup({ threeSixVoid: false })
    room = expectOk(act(room, { t: 'ROLL', die: 6 }, ADMIN))
    room = expectOk(act(room, { t: 'MOVE', token: 0 }, ADMIN))
    room = expectOk(act(room, { t: 'ROLL', die: 6 }, ADMIN))
    room = expectOk(act(room, { t: 'MOVE', token: 0 }, ADMIN))
    const res = act(room, { t: 'ROLL', die: 6 }, ADMIN)
    room = expectOk(res)
    expect(res.events.some((e) => e.e === 'threeSixes')).toBe(false)
    expect(room.game!.turn.phase).toBe('move')
  })
  it('resets the chain on a non-6', () => {
    let room = setup()
    room = expectOk(act(room, { t: 'ROLL', die: 6 }, ADMIN))
    room = expectOk(act(room, { t: 'MOVE', token: 0 }, ADMIN))
    room = expectOk(act(room, { t: 'ROLL', die: 2 }, ADMIN))
    expect(room.game!.turn.sixChain).toBe(0)
  })
})

describe('captures', () => {
  /** seat0 token0 at `p0`, seat1 token4 parked on the same-or-target abs cell. */
  function duelAt(absCell: number, myFrom: number, extraRules: Partial<Rules> = {}) {
    let room = setup(extraRules)
    return patch(room, (r) => {
      r.game!.tokens[0] = myFrom
      r.game!.tokens[4] = (absCell - 13 + 52) % 52 // seat1 progress landing on absCell
    })
  }

  it('landing on an opponent on a normal cell captures and grants extra roll', () => {
    let room = duelAt(2, 1)
    room = expectOk(act(room, { t: 'ROLL', die: 1 }, ADMIN))
    const res = act(room, { t: 'MOVE', token: 0 }, ADMIN)
    room = expectOk(res)
    expect(room.game!.tokens[4]).toBe(POS_YARD)
    expect(res.events.some((e) => e.e === 'captured')).toBe(true)
    expect(res.events.some((e) => e.e === 'extraRoll')).toBe(true)
  })
  it('no extra roll on capture when the rule is off', () => {
    let room = duelAt(2, 1, { extraOnCapture: false })
    room = expectOk(act(room, { t: 'ROLL', die: 1 }, ADMIN))
    const res = act(room, { t: 'MOVE', token: 0 }, ADMIN)
    room = expectOk(res)
    expect(room.game!.tokens[4]).toBe(POS_YARD)
    expect(res.events.some((e) => e.e === 'extraRoll')).toBe(false)
    expect(room.game!.turn.seat).toBe(1)
  })
  it('captures every opponent token stacked on the cell', () => {
    let room = duelAt(2, 1)
    room = patch(room, (r) => {
      r.game!.tokens[5] = r.game!.tokens[4] // second seat1 token, same cell
    })
    room = expectOk(act(room, { t: 'ROLL', die: 1 }, ADMIN))
    const res = act(room, { t: 'MOVE', token: 0 }, ADMIN)
    room = expectOk(res)
    expect(room.game!.tokens[4]).toBe(POS_YARD)
    expect(room.game!.tokens[5]).toBe(POS_YARD)
    expect(res.events.filter((e) => e.e === 'captured').length).toBe(2)
  })
  it('star and start squares are safe — tokens coexist', () => {
    let room = duelAt(8, 7) // star cell
    room = expectOk(act(room, { t: 'ROLL', die: 1 }, ADMIN))
    room = expectOk(act(room, { t: 'MOVE', token: 0 }, ADMIN))
    expect(room.game!.tokens[4]).not.toBe(POS_YARD)
  })
  it('spawning onto own start never captures an opponent sitting there', () => {
    let room = setup()
    room = patch(room, (r) => {
      r.game!.tokens[4] = 39 // seat1 progress 39 = abs cell 0 = red start
    })
    room = expectOk(act(room, { t: 'ROLL', die: 6 }, ADMIN))
    room = expectOk(act(room, { t: 'MOVE', token: 0 }, ADMIN))
    expect(room.game!.tokens[0]).toBe(0)
    expect(room.game!.tokens[4]).toBe(39)
  })
  it('detects captures in ring coordinates across colors', () => {
    // seat2 (yellow) at progress 30 and seat0 (red) landing must collide iff
    // their ABS cells match, not their progress values.
    let room = setup({}, 1)
    room = patch(room, (r) => {
      r.game!.tokens[8] = 30 // yellow: abs = (26+30)%52 = 4
      r.game!.tokens[0] = 3 // red: abs 3, roll 1 -> abs 4
    })
    room = expectOk(act(room, { t: 'ROLL', die: 1 }, ADMIN))
    room = expectOk(act(room, { t: 'MOVE', token: 0 }, ADMIN))
    expect(room.game!.tokens[8]).toBe(POS_YARD)
  })
})

describe('home column and finishing', () => {
  it('requires an exact roll; overshoot is immobile and can auto-pass the turn', () => {
    let room = setup()
    room = patch(room, (r) => {
      r.game!.tokens[0] = 53
      r.game!.tokens[1] = POS_HOME
      r.game!.tokens[2] = POS_HOME
      r.game!.tokens[3] = POS_HOME
    })
    const res = act(room, { t: 'ROLL', die: 5 }, ADMIN) // 53+5=58 > 56
    const r = expectOk(res)
    expect(res.events.some((e) => e.e === 'noMoves')).toBe(true)
    expect(r.game!.turn.seat).toBe(1)
  })
  it('a 6 with no legal move passes with NO extra roll', () => {
    let room = setup()
    room = patch(room, (r) => {
      r.game!.tokens = r.game!.tokens.map((_, i) =>
        i === 0 ? 52 : i === 1 ? 53 : i < 4 ? POS_HOME : POS_YARD,
      )
    })
    const res = act(room, { t: 'ROLL', die: 6 }, ADMIN)
    const r = expectOk(res)
    expect(res.events.some((e) => e.e === 'noMoves')).toBe(true)
    expect(res.events.some((e) => e.e === 'extraRoll')).toBe(false)
    expect(r.game!.turn.seat).toBe(1)
  })
  it('finishing a token grants an extra roll (rule on) but not when it ranks the player', () => {
    let room = setup()
    room = patch(room, (r) => {
      r.game!.tokens[0] = 54
      r.game!.tokens[1] = 10
    })
    room = expectOk(act(room, { t: 'ROLL', die: 2 }, ADMIN))
    let res = act(room, { t: 'MOVE', token: 0 }, ADMIN)
    room = expectOk(res)
    expect(room.game!.tokens[0]).toBe(POS_HOME)
    expect(res.events.some((e) => e.e === 'extraRoll')).toBe(true)

    // Now the ranking finish: last token home forfeits the pending extra.
    room = patch(room, (r) => {
      r.game!.tokens[0] = POS_HOME
      r.game!.tokens[1] = POS_HOME
      r.game!.tokens[2] = POS_HOME
      r.game!.tokens[3] = 54
      r.game!.turn = { seat: 0, phase: 'roll', die: null, sixChain: 0 }
    })
    room = expectOk(act(room, { t: 'ROLL', die: 2 }, ADMIN))
    res = act(room, { t: 'MOVE', token: 3 }, ADMIN)
    room = expectOk(res)
    expect(res.events.some((e) => e.e === 'rank')).toBe(true)
    expect(res.events.some((e) => e.e === 'extraRoll')).toBe(false)
    expect(room.game!.ranks[0]).toBe(1)
    expect(room.game!.over).toBe(false) // 3 players still going
    expect(room.game!.turn.seat).toBe(1)
  })
  it('two-player game ends when the first player finishes', () => {
    let room = setup({}, 2, [2, 3])
    room = patch(room, (r) => {
      r.game!.tokens[0] = POS_HOME
      r.game!.tokens[1] = POS_HOME
      r.game!.tokens[2] = POS_HOME
      r.game!.tokens[3] = 55
    })
    const res = act(room, { t: 'ROLL', die: 1 }, ADMIN)
    let r = expectOk(res)
    const res2 = act(r, { t: 'MOVE', token: 3 }, ADMIN)
    r = expectOk(res2)
    expect(r.game!.over).toBe(true)
    expect(r.phase).toBe('ended')
    expect(r.game!.ranks).toEqual([1, 2, null, null])
    expect(res2.events.some((e) => e.e === 'gameOver')).toBe(true)
  })
  it('turn rotation skips finished players and closed seats', () => {
    let room = setup({}, 1, [1]) // seat1 closed; seats 2,3 bots
    room = patch(room, (r) => {
      r.game!.ranks[2] = 1 // pretend yellow already finished
      r.game!.turn = { seat: 0, phase: 'roll', die: null, sixChain: 0 }
    })
    const r = expectOk(act(room, { t: 'TIMEOUT' }, HOST))
    expect(r.game!.turn.seat).toBe(3) // 0 -> skip closed 1, ranked 2 -> 3
  })
})

describe('timers, presence, convert/reclaim', () => {
  it('TIMEOUT passes a roll-phase turn; host only', () => {
    const room = setup()
    expectRej(act(room, { t: 'TIMEOUT' }, ADMIN))
    const res = act(room, { t: 'TIMEOUT' }, HOST)
    const r = expectOk(res)
    expect(res.events.map((e) => e.e)).toEqual(['timeout', 'turn'])
    expect(r.game!.turn.seat).toBe(1)
  })
  it('move-phase timeout flows through MOVE with a timeout flag', () => {
    let room = setup()
    room = expectOk(act(room, { t: 'ROLL', die: 6 }, ADMIN))
    const res = act(room, { t: 'MOVE', token: 0, timeout: true }, HOST)
    expectOk(res)
    expect(res.events[0]).toEqual({ e: 'timeout', seat: 0 })
  })
  it('TICK counts down only while unpaused and clamps at zero', () => {
    let room = setup({ timerSec: 15 })
    expect(room.game!.timerMs).toBe(15000)
    room = expectOk(act(room, { t: 'TICK', ms: 14500 }, HOST))
    room = expectOk(act(room, { t: 'TICK', ms: 9000 }, HOST))
    expect(room.game!.timerMs).toBe(0)
    room = expectOk(act(room, { t: 'PRESENCE', connected: [false, true, true, true] }, HOST))
    expect(room.game!.paused).toBe(true)
    expectRej(act(room, { t: 'TICK', ms: 1000 }, HOST))
  })
  it('pauses when the current human disconnects, resumes on return', () => {
    let room = setup({}, 2)
    let res = act(room, { t: 'PRESENCE', connected: [true, false, true, true] }, HOST)
    room = expectOk(res)
    expect(room.game!.paused).toBe(false) // not their turn yet
    room = expectOk(act(room, { t: 'TIMEOUT' }, HOST)) // now seat1's turn
    expect(room.game!.paused).toBe(true)
    res = act(room, { t: 'PRESENCE', connected: [true, true, true, true] }, HOST)
    room = expectOk(res)
    expect(room.game!.paused).toBe(false)
    expect(res.events.some((e) => e.e === 'resumed')).toBe(true)
  })
  it('convert-to-bot unpauses; reclaim returns the seat to the human', () => {
    let room = setup({}, 2)
    room = expectOk(act(room, { t: 'PRESENCE', connected: [true, false, true, true] }, HOST))
    room = expectOk(act(room, { t: 'TIMEOUT' }, HOST))
    expect(room.game!.paused).toBe(true)
    expectRej(act(room, { t: 'CONVERT', seat: 1 }, P(1))) // only admin/host
    let res = act(room, { t: 'CONVERT', seat: 1 }, ADMIN)
    room = expectOk(res)
    expect(room.seats[1].controller).toBe('bot')
    expect(room.seats[1].persona).not.toBeNull()
    expect(room.game!.paused).toBe(false)
    expectRej(act(room, { t: 'RECLAIM', seat: 1 }, P(2))) // wrong player
    res = act(room, { t: 'RECLAIM', seat: 1 }, P(1))
    room = expectOk(res)
    expect(room.seats[1].controller).toBe('human')
    expect(room.seats[1].name).toBe('P1') // original name preserved
  })
})

describe('emotes and purity', () => {
  it('validates emotes', () => {
    const room = setup()
    expectOk(act(room, { t: 'EMOTE', emoji: '🎲' }, ADMIN))
    expectRej(act(room, { t: 'EMOTE', emoji: '💣' }, ADMIN))
    expectRej(act(room, { t: 'EMOTE', emoji: '🎲' }, { pid: 'stranger' }))
    expectOk(act(room, { t: 'EMOTE', emoji: '😂', seat: 2 }, HOST)) // bot taunt
  })
  it('reduce never mutates its input', () => {
    const room = setup()
    const before = JSON.stringify(room)
    act(room, { t: 'ROLL', die: 6 }, ADMIN)
    act(room, { t: 'TIMEOUT' }, HOST)
    act(room, { t: 'PRESENCE', connected: [false, false, false, false] }, HOST)
    expect(JSON.stringify(room)).toBe(before)
  })
  it('rematch resets the game keeping seats and controllers', () => {
    let room = setup({}, 2, [2, 3])
    room = patch(room, (r) => {
      r.game!.tokens = [56, 56, 56, 55, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1]
    })
    room = expectOk(act(room, { t: 'ROLL', die: 1 }, ADMIN))
    room = expectOk(act(room, { t: 'MOVE', token: 3 }, ADMIN))
    expect(room.phase).toBe('ended')
    expectRej(act(room, { t: 'REMATCH' }, P(1)))
    room = expectOk(act(room, { t: 'REMATCH' }, ADMIN))
    expect(room.phase).toBe('playing')
    expect(room.game!.tokens.every((p) => p === POS_YARD)).toBe(true)
    expect(room.game!.ranks.every((x) => x == null)).toBe(true)
  })
})
