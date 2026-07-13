import type { Action, GameEvent, RoomState } from '../engine/types'

/** Snapshot version: epoch bumps on every host change, seq within an epoch.
 *  Compared lexicographically; receivers only ever apply newer versions. */
export interface Version {
  e: number
  s: number
}

export const cmpVer = (a: Version, b: Version): number => a.e - b.e || a.s - b.s

export interface HelloMsg {
  pid: string
  sid: string
  name: string
  proto: number
}

export interface SnapMsg {
  ver: Version
  room: RoomState
  events: GameEvent[]
  hostPid: string
  /** True only when sent by the acting host (liveness signal / claim veto).
   *  False for cached-state data replies during elections. */
  live: boolean
}

export interface IntentMsg {
  pid: string
  sid: string
  action: Action
}

export interface ClaimMsg {
  pid: string
  sid: string
  /** Proposed new epoch (bestKnown.e + 1). */
  epoch: number
  have: Version | null
}

export interface ByeMsg {
  pid: string
  epoch: number
}

export interface PingMsg {
  pid: string
  sid: string
}

/** Host-candidate priority: admin first, then join order; only seated players
 *  qualify. Lower index = higher priority. -1 if not a candidate. */
export function hostPriority(room: RoomState, pid: string): number {
  const seated = new Set(room.seats.map((s) => s.pid).filter(Boolean))
  const order = [room.adminPid, ...room.joinOrder.filter((p) => p !== room.adminPid)]
  const candidates = order.filter((p) => seated.has(p))
  return candidates.indexOf(pid)
}
