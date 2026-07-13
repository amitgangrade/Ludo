// Central UI state (Preact signals) + the animation director that replays
// reducer events — dice tumbles, per-square token hops, captures — before
// settling on the authoritative snapshot.

import { computed, effect, signal } from '@preact/signals'
import type { Action, GameEvent, RoomState, Seat } from '../engine/types'
import { GameClient, type ClientMode } from '../net/client'
import { sound } from './fx/sound'
import { haptics } from './fx/haptics'
import { setLastRoom } from '../platform/storage'
import { keepAwake } from '../platform/wakeLock'

export const view = signal<'home' | 'room'>('home')
export const room = signal<RoomState | null>(null)
export const conn = signal<'connecting' | 'ready'>('ready')
export const isHost = signal(false)
export const myPid = signal('')
export const displayTokens = signal<number[]>([])
export const animating = signal(false)
export const dieFace = signal(6)
export const dieRolling = signal(false)
export const toast = signal<{ id: number; msg: string } | null>(null)
export const emotes = signal<{ id: number; seat: number; emoji: string }[]>([])
export const protoMismatch = signal(false)
export const busy = signal(false)

export const mySeat = computed(() => {
  const r = room.value
  return r ? r.seats.findIndex((s) => s.pid === myPid.value) : -1
})

export const isAdminLike = computed(() => {
  const r = room.value
  return !!r && (r.adminPid === myPid.value || isHost.value)
})

export function seatLabel(seat: Seat): string {
  if (seat.controller === 'bot' && seat.persona) return seat.persona.name
  return seat.name || 'Open'
}

let client: GameClient | null = null
let toastSeq = 0
let emoteSeq = 0

export function showToast(msg: string, ms = 1900) {
  const id = ++toastSeq
  toast.value = { id, msg }
  setTimeout(() => {
    if (toast.value?.id === id) toast.value = null
  }, ms)
}

export function submit(action: Action) {
  client?.submit(action)
}

export function leaveRoom() {
  client?.destroy()
  client = null
  room.value = null
  view.value = 'home'
  isHost.value = false
  history.replaceState(null, '', location.pathname + location.search)
}

export async function startClient(mode: ClientMode, name: string, code?: string) {
  busy.value = true
  try {
    client?.destroy()
    client = await GameClient.start(
      mode,
      name,
      {
        onState: handleState,
        onRole: (r) => (isHost.value = r === 'host'),
        onConn: (c) => (conn.value = c),
        onProtoMismatch: () => (protoMismatch.value = true),
      },
      code,
    )
    myPid.value = client.pid
    view.value = 'room'
    if (mode !== 'solo') {
      history.replaceState(null, '', location.pathname + location.search + '#' + client.code)
      setLastRoom(client.code)
    }
  } finally {
    busy.value = false
  }
}

export function currentRoomCode(): string {
  return client?.code ?? ''
}

// ---------------------------------------------------------------- animation
const queue: { events: GameEvent[]; room: RoomState }[] = []

function handleState(r: RoomState, events: GameEvent[], _ver: unknown) {
  room.value = r
  if (events.length) {
    queue.push({ events, room: r })
    void pump()
  } else if (!animating.value) {
    settle(r)
  }
}

function settle(r: RoomState | null) {
  displayTokens.value = r?.game ? [...r.game.tokens] : []
  if (r?.game?.turn.die != null) dieFace.value = r.game.turn.die
}

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms))

async function pump() {
  if (animating.value) return
  animating.value = true
  try {
    while (queue.length) {
      const batch = queue.shift()!
      for (const ev of batch.events) await playEvent(ev, batch.room)
    }
  } finally {
    animating.value = false
    settle(room.value)
  }
}

function setToken(token: number, pos: number) {
  const next = [...displayTokens.value]
  next[token] = pos
  displayTokens.value = next
}

function nameOf(r: RoomState, seat: number): string {
  const s = r.seats[seat]
  return s ? seatLabel(s) : '?'
}

const MEDALS = ['🥇', '🥈', '🥉', '4️⃣']

async function playEvent(ev: GameEvent, r: RoomState) {
  const mine = ev !== null && 'seat' in ev && ev.seat === mySeat.value
  switch (ev.e) {
    case 'rolled': {
      // Slot-machine tumble: rapid random faces that decelerate, then the
      // real value lands with a thump (and a sparkle when it's a 6).
      dieRolling.value = true
      const flips = 8
      for (let i = 0; i < flips; i++) {
        let face = dieFace.value
        while (face === dieFace.value) face = 1 + Math.floor(Math.random() * 6)
        dieFace.value = face
        sound.diceTick()
        await sleep(52 + i * 14)
      }
      dieFace.value = ev.die
      dieRolling.value = false
      sound.diceLand(ev.die === 6)
      if (ev.die === 6 && ev.seat === mySeat.value) haptics.tap()
      await sleep(240)
      break
    }
    case 'spawned':
      setToken(ev.token, 0)
      sound.spawn()
      await sleep(260)
      break
    case 'moved': {
      for (let p = ev.from + 1; p <= ev.to; p++) {
        setToken(ev.token, p)
        sound.hop()
        await sleep(125)
      }
      await sleep(60)
      break
    }
    case 'captured':
      await sleep(120)
      setToken(ev.token, -1)
      sound.capture()
      if (mine) haptics.capture()
      await sleep(380)
      break
    case 'finished':
      sound.finish()
      await sleep(240)
      break
    case 'rank':
      showToast(`${MEDALS[ev.place - 1] ?? ''} ${nameOf(r, ev.seat)} finished!`, 2400)
      await sleep(500)
      break
    case 'extraRoll':
      if (mine) showToast('Extra roll! 🎲', 1100)
      await sleep(200)
      break
    case 'threeSixes':
      sound.threeSix()
      showToast(`🎲🎲🎲 Three sixes — ${nameOf(r, ev.seat)} loses the turn!`, 2200)
      await sleep(700)
      break
    case 'noMoves':
      showToast(`No possible move for ${nameOf(r, ev.seat)}`, 1400)
      await sleep(550)
      break
    case 'timeout':
      showToast(`⏱ ${nameOf(r, ev.seat)} ran out of time`, 1600)
      await sleep(300)
      break
    case 'turn':
      if (mine) {
        sound.turn()
        haptics.turn()
      }
      await sleep(120)
      break
    case 'gameOver':
      sound.win()
      haptics.win()
      await sleep(400)
      break
    case 'emote': {
      const id = ++emoteSeq
      emotes.value = [...emotes.value, { id, seat: ev.seat, emoji: ev.emoji }]
      sound.emote()
      setTimeout(() => {
        emotes.value = emotes.value.filter((e) => e.id !== id)
      }, 2300)
      break
    }
    case 'converted':
      showToast(`🤖 ${nameOf(r, ev.seat)} takes over for ${r.seats[ev.seat]?.name ?? 'a player'}`, 2200)
      break
    case 'reclaimed':
      showToast(`👋 ${r.seats[ev.seat]?.name ?? 'Player'} is back!`, 1800)
      break
    case 'paused':
    case 'resumed':
    case 'seats':
    case 'rules':
    case 'started':
      break
  }
}

// Keep the screen awake while a game is actually running.
effect(() => {
  keepAwake(view.value === 'room' && room.value?.phase === 'playing')
})

// Turn nudges: if it's my turn and I haven't acted, re-chime after 10s (twice
// max per turn state) so a player who isn't watching the screen gets pinged.
// The clock restarts whenever the actionable state changes (e.g. after the
// roll, when a move is now due).
let nudgeTimer: ReturnType<typeof setInterval> | null = null
let nudgeKey = ''

effect(() => {
  const r = room.value
  const g = r?.game
  const seat = mySeat.value
  const actionable =
    !!r &&
    !!g &&
    r.phase === 'playing' &&
    !g.over &&
    !g.paused &&
    seat >= 0 &&
    g.turn.seat === seat &&
    r.seats[seat].controller === 'human'
  const key = actionable ? `${g!.turn.seat}|${g!.turn.phase}|${g!.turn.die}` : ''
  if (key === nudgeKey) return
  nudgeKey = key
  if (nudgeTimer) {
    clearInterval(nudgeTimer)
    nudgeTimer = null
  }
  if (!actionable) return
  let count = 0
  nudgeTimer = setInterval(() => {
    if (++count > 2 && nudgeTimer) {
      clearInterval(nudgeTimer)
      nudgeTimer = null
      return
    }
    sound.nudge()
    haptics.turn()
  }, 10000)
})
