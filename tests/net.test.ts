// Distributed-behavior tests: N in-process sessions over a fault-injectable
// hub, driven by fake timers. Covers snapshot sync, host death, stale-guest
// elections, split-brain healing, proactive yield, and pause/convert/reclaim.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalHub } from '../src/net/local'
import { Session } from '../src/net/session'
import { makeRoom } from '../src/engine/reduce'
import { legalMoves } from '../src/engine/legalMoves'
import { mulberry32 } from '../src/engine/rng'
import type { RoomState } from '../src/engine/types'
import type { Version } from '../src/net/protocol'

interface Node {
  id: string
  pid: string
  session: Session
  room: RoomState | null
  ver: Version
  role: string
  alive: boolean
}

let hub: LocalHub
let nodes: Node[]

function makeNode(id: string, name: string, initialRoom?: RoomState, pid = id): Node {
  const node: Node = { id, pid, room: null, ver: { e: 0, s: 0 }, role: 'guest', alive: true } as Node
  node.session = new Session({
    transport: hub.makeTransport(id),
    pid,
    sid: id + '.tab',
    name,
    rand: mulberry32(id.charCodeAt(0) * 7919 + 13),
    initialRoom,
    cbs: {
      onState(r, _events, v) {
        node.room = r
        node.ver = v
      },
      onRole(role) {
        node.role = role
      },
    },
  })
  nodes.push(node)
  return node
}

const step = (ms: number) => vi.advanceTimersByTimeAsync(ms)

function kill(node: Node) {
  node.alive = false
  node.session.destroy() // stops timers
  hub.kill(node.id)
}

/** Advance time; whenever a human's turn comes up, that node plays. */
async function drive(until: (room: RoomState) => boolean, maxMs = 120000) {
  for (let elapsed = 0; elapsed < maxMs; elapsed += 400) {
    const host = nodes.find((n) => n.alive && n.role === 'host' && n.room)
    const room = host?.room
    if (room && until(room)) return
    if (room && room.phase === 'playing' && room.game && !room.game.over && !room.game.paused) {
      const seat = room.seats[room.game.turn.seat]
      if (seat.controller === 'human' && seat.pid) {
        const actor = nodes.find((n) => n.alive && n.pid === seat.pid)
        if (actor?.room?.game) {
          const g = actor.room.game
          if (g.turn.phase === 'roll') {
            actor.session.submit({ t: 'ROLL', die: 0 })
          } else {
            const options = legalMoves(g, actor.room.rules)
            if (options.length) actor.session.submit({ t: 'MOVE', token: options[0].token })
          }
        }
      }
    }
    await step(400)
  }
  throw new Error('drive() hit maxMs without meeting the condition')
}

function expectConverged(...group: Node[]) {
  const [first, ...rest] = group
  for (const n of rest) {
    expect(n.ver).toEqual(first.ver)
    expect(JSON.stringify(n.room)).toBe(JSON.stringify(first.room))
  }
}

async function lobbyOf3() {
  const a = makeNode('A', 'Amy', makeRoom('ROOM', 'A', 'Amy'))
  const b = makeNode('B', 'Ben')
  const c = makeNode('C', 'Cal')
  await a.session.start('ROOM')
  await b.session.start('ROOM')
  await c.session.start('ROOM')
  await step(200)
  b.session.submit({ t: 'CLAIM_SEAT', seat: 1, name: 'Ben' })
  await step(100)
  c.session.submit({ t: 'CLAIM_SEAT', seat: 2, name: 'Cal' })
  await step(100)
  return { a, b, c }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  hub = new LocalHub()
  nodes = []
})

afterEach(() => {
  for (const n of nodes) if (n.alive) n.session.destroy()
  vi.useRealTimers()
})

describe('sync', () => {
  it('lobby state and seat claims reach every peer', async () => {
    const { a, b, c } = await lobbyOf3()
    expect(a.room!.seats[1].pid).toBe('B')
    expect(a.room!.seats[2].pid).toBe('C')
    expectConverged(a, b, c)
  })

  it('a full game plays to completion across peers', async () => {
    const { a, b, c } = await lobbyOf3()
    a.session.submit({ t: 'START' })
    await step(100)
    expect(a.room!.phase).toBe('playing')
    expect(a.room!.seats[3].controller).toBe('bot')
    await drive((room) => room.game!.over, 600000)
    await step(3000)
    expectConverged(a, b, c)
    expect(a.room!.game!.ranks.filter((r) => r != null).length).toBeGreaterThanOrEqual(3)
  }, 30000)
})

describe('host migration', () => {
  it('migrates to the next-priority guest when the host dies', async () => {
    const { a, b, c } = await lobbyOf3()
    a.session.submit({ t: 'START' })
    await step(500)
    kill(a)
    await step(3000)
    expect(b.role).toBe('host')
    expect(c.role).toBe('guest')
    expect(b.ver.e).toBe(2)
    // the dead admin's human turn pauses the game; acting host converts them
    await drive((room) => room.game!.paused, 30000)
    b.session.submit({ t: 'CONVERT', seat: 0 })
    await step(200)
    expect(b.room!.seats[0].controller).toBe('bot')
    expect(b.room!.game!.paused).toBe(false)
    const seqBefore = b.ver.s
    await step(8000) // bots (including seat 0) keep the game moving
    expect(b.ver.s).toBeGreaterThan(seqBefore)
    expectConverged(b, c)
  }, 30000)

  it('a stale guest picks up fresher state from peers before promoting', async () => {
    const { a, b, c } = await lobbyOf3()
    a.session.submit({ t: 'START' })
    await step(500)
    // B (higher priority than C) misses two state changes
    hub.partition(['A', 'C'], ['B'])
    a.session.submit({ t: 'EMOTE', emoji: '🎲' })
    await step(3000)
    a.session.submit({ t: 'EMOTE', emoji: '🔥' })
    await step(200)
    const freshSeq = c.ver.s
    expect(b.ver.s).toBeLessThan(freshSeq)
    hub.heal()
    kill(a) // before any heartbeat can catch B up
    await step(4000)
    expect(b.role).toBe('host')
    expect(b.ver.e).toBe(2)
    expect(b.ver.s).toBeGreaterThanOrEqual(freshSeq) // no rewind
    expectConverged(b, c)
  }, 30000)

  it('split-brain heals: the old host abdicates to the higher epoch', async () => {
    const { a, b, c } = await lobbyOf3()
    a.session.submit({ t: 'START' })
    await step(500)
    hub.partition(['A'], ['B', 'C'])
    await step(20000) // B+C go stale, B claims and promotes
    expect(b.role).toBe('host')
    expect(b.ver.e).toBe(2)
    expect(a.role).toBe('host') // A still believes, on its island
    hub.heal()
    await step(4000)
    expect(a.role).toBe('guest')
    expect(nodes.filter((n) => n.alive && n.role === 'host').length).toBe(1)
    await step(3000) // A pings again; presence recovers
    expectConverged(a, b, c)
  }, 30000)

  it('a backgrounding host yields instantly via bye', async () => {
    const { a, b, c } = await lobbyOf3()
    a.session.submit({ t: 'START' })
    await step(500)
    a.session.onHidden()
    await step(2500)
    expect(a.role).toBe('guest')
    expect(b.role).toBe('host')
    expect(b.ver.e).toBe(2)
    expectConverged(a, b, c)
  })
})

describe('pause-and-wait', () => {
  it('pauses on the absent human turn, converts to bot, and reclaims on return', async () => {
    const { a, b } = await lobbyOf3()
    a.session.submit({ t: 'START' })
    await step(500)
    kill(b)
    await step(8000) // presence marks B away
    expect(a.room!.seats[1].connected).toBe(false)
    await drive((room) => room.game!.paused, 60000)
    expect(a.room!.game!.turn.seat).toBe(1)

    a.session.submit({ t: 'CONVERT', seat: 1 })
    await step(300)
    expect(a.room!.seats[1].controller).toBe('bot')
    const seqBefore = a.ver.s
    await step(6000)
    expect(a.ver.s).toBeGreaterThan(seqBefore) // bot plays B's seat

    // B returns on a fresh tab, same player id -> auto-reclaim
    const b2 = makeNode('B2', 'Ben', undefined, 'B')
    await b2.session.start('ROOM')
    await step(3000)
    expect(a.room!.seats[1].controller).toBe('human')
    expect(a.room!.seats[1].connected).toBe(true)
    expectConverged(a, b2)
  }, 30000)
})
