// All game audio is synthesized with WebAudio — no asset files, nothing to
// load, works offline. The context unlocks on the first user gesture
// (wired in main.tsx).

import { getMuted, setMuted } from '../../platform/storage'

let ctx: AudioContext | null = null
let muted = getMuted()

function ac(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null
  if (!ctx) ctx = new AudioContext()
  return ctx
}

export function unlockAudio() {
  const a = ac()
  if (a && a.state === 'suspended') void a.resume()
}

export function isMuted() {
  return muted
}

export function toggleMute(): boolean {
  muted = !muted
  setMuted(muted)
  return muted
}

function tone(
  freq: number,
  ms: number,
  opts: { type?: OscillatorType; vol?: number; delay?: number; slide?: number } = {},
) {
  if (muted) return
  const a = ac()
  if (!a || a.state !== 'running') return
  const { type = 'sine', vol = 0.14, delay = 0, slide } = opts
  const t0 = a.currentTime + delay
  const osc = a.createOscillator()
  const gain = a.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t0)
  if (slide != null) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t0 + ms / 1000)
  gain.gain.setValueAtTime(vol, t0)
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + ms / 1000)
  osc.connect(gain).connect(a.destination)
  osc.start(t0)
  osc.stop(t0 + ms / 1000 + 0.02)
}

function noise(ms: number, vol = 0.1, delay = 0) {
  if (muted) return
  const a = ac()
  if (!a || a.state !== 'running') return
  const frames = Math.ceil((a.sampleRate * ms) / 1000)
  const buf = a.createBuffer(1, frames, a.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames)
  const src = a.createBufferSource()
  src.buffer = buf
  const gain = a.createGain()
  gain.gain.value = vol
  src.connect(gain).connect(a.destination)
  src.start(a.currentTime + delay)
}

export const sound = {
  roll() {
    noise(50, 0.12)
    noise(45, 0.1, 0.09)
    noise(60, 0.14, 0.19)
  },
  hop() {
    tone(340, 70, { type: 'square', vol: 0.05, slide: 420 })
  },
  spawn() {
    tone(300, 140, { type: 'triangle', slide: 620 })
  },
  capture() {
    tone(420, 260, { type: 'sawtooth', vol: 0.12, slide: 90 })
    noise(120, 0.1, 0.02)
  },
  finish() {
    tone(660, 120, { type: 'triangle' })
    tone(990, 180, { type: 'triangle', delay: 0.1 })
  },
  win() {
    const notes = [523, 659, 784, 1047]
    notes.forEach((f, i) => tone(f, 220, { type: 'triangle', vol: 0.16, delay: i * 0.14 }))
  },
  turn() {
    tone(880, 180, { vol: 0.1 })
  },
  emote() {
    tone(500, 90, { type: 'sine', slide: 950, vol: 0.08 })
  },
  threeSix() {
    tone(500, 320, { type: 'sawtooth', vol: 0.08, slide: 140 })
  },
  click() {
    tone(700, 40, { type: 'square', vol: 0.04 })
  },
}
