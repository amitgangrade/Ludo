import type { Persona, RoomState } from './types'

export const PERSONAS: readonly Persona[] = [
  { name: 'Rolling Raj', emoji: '🎩' },
  { name: 'Dicey Daisy', emoji: '🌼' },
  { name: 'Sir Rollsalot', emoji: '🤴' },
  { name: 'Lucky Lakshmi', emoji: '🍀' },
  { name: 'Captain Sixer', emoji: '⚓' },
  { name: 'Madam Mayhem', emoji: '💃' },
  { name: 'The Tokenator', emoji: '🤖' },
  { name: 'Nervous Nikhil', emoji: '😅' },
  { name: 'Grandma Gambit', emoji: '👵' },
  { name: 'Baba Blockbuster', emoji: '🧔' },
]

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** Deterministic unused persona pick — same result on every peer for a given
 *  room state, so the reducer stays pure. */
export function nextPersona(room: RoomState): Persona {
  const used = new Set(room.seats.map((s) => s.persona?.name))
  const start = hash(room.code) % PERSONAS.length
  for (let i = 0; i < PERSONAS.length; i++) {
    const p = PERSONAS[(start + i) % PERSONAS.length]
    if (!used.has(p.name)) return p
  }
  return PERSONAS[start]
}

const ADJ = ['Swift', 'Sneaky', 'Mighty', 'Cosmic', 'Turbo', 'Royal', 'Wobbly', 'Zesty']
const NOUN = ['Rook', 'Comet', 'Tiger', 'Pickle', 'Ninja', 'Wizard', 'Falcon', 'Mango']

/** Fun default display name suggestion for humans who skip the name field. */
export function randomName(rand: () => number): string {
  return `${ADJ[Math.floor(rand() * ADJ.length)]} ${NOUN[Math.floor(rand() * NOUN.length)]}`
}
