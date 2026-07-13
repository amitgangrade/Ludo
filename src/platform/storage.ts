const NAME_KEY = 'ludo.name'
const LAST_ROOM_KEY = 'ludo.lastRoom'
const MUTE_KEY = 'ludo.muted'

export function getSavedName(): string {
  return localStorage.getItem(NAME_KEY) ?? ''
}

export function saveName(name: string) {
  localStorage.setItem(NAME_KEY, name)
}

export function getLastRoom(): string {
  return localStorage.getItem(LAST_ROOM_KEY) ?? ''
}

export function setLastRoom(code: string) {
  localStorage.setItem(LAST_ROOM_KEY, code)
}

export function getMuted(): boolean {
  return localStorage.getItem(MUTE_KEY) === '1'
}

export function setMuted(m: boolean) {
  localStorage.setItem(MUTE_KEY, m ? '1' : '0')
}
