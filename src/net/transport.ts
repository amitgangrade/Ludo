// Message transport abstraction. The session/host logic never touches
// Trystero directly, so tests use an in-process hub with fault injection and
// local two-tab play can use BroadcastChannel.

export type MsgKind = 'hello' | 'snap' | 'intent' | 'claim' | 'bye' | 'ping'

export type MessageHandler = (kind: MsgKind, data: unknown, from: string) => void

export interface Transport {
  readonly selfId: string
  join(code: string): Promise<void>
  /** Tear down and re-establish connections (cold rejoin after backgrounding). */
  rejoin(): Promise<void>
  leave(): void
  /** Broadcast, or unicast when `to` is given. */
  send(kind: MsgKind, data: unknown, to?: string): void
  onMessage(cb: MessageHandler): void
  onPeerJoin(cb: (peer: string) => void): void
  onPeerLeave(cb: (peer: string) => void): void
}
