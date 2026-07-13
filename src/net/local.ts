// In-process transport hub for tests (and a null transport for solo games).
// Supports fault injection: kill a node, partition the network, heal it.

import type { MessageHandler, MsgKind, Transport } from './transport'

interface Node {
  id: string
  onMsg: MessageHandler[]
  onJoin: ((p: string) => void)[]
  onLeave: ((p: string) => void)[]
  alive: boolean
}

export class LocalHub {
  private nodes = new Map<string, Node>()
  private cut = new Set<string>() // "a|b" blocked links, both directions
  latencyMs = 5

  private linkOk(a: string, b: string): boolean {
    return !this.cut.has(a + '|' + b) && !this.cut.has(b + '|' + a)
  }

  /** Block all traffic between the two groups (host-side partitions). */
  partition(groupA: string[], groupB: string[]) {
    for (const a of groupA) for (const b of groupB) this.cut.add(a + '|' + b)
  }

  heal() {
    this.cut.clear()
  }

  kill(id: string) {
    const n = this.nodes.get(id)
    if (n) n.alive = false
    for (const other of this.nodes.values()) {
      if (other.id !== id && other.alive) other.onLeave.forEach((cb) => cb(id))
    }
  }

  makeTransport(id: string): Transport {
    const hub = this
    const node: Node = { id, onMsg: [], onJoin: [], onLeave: [], alive: false }
    this.nodes.set(id, node)
    return {
      selfId: id,
      async join() {
        node.alive = true
        for (const other of hub.nodes.values()) {
          if (other.id !== id && other.alive) {
            other.onJoin.forEach((cb) => cb(id))
            node.onJoin.forEach((cb) => cb(other.id))
          }
        }
      },
      async rejoin() {
        node.alive = true
      },
      leave() {
        hub.kill(id)
      },
      send(kind: MsgKind, data: unknown, to?: string) {
        if (!node.alive) return
        const payload = structuredClone(data)
        for (const other of hub.nodes.values()) {
          if (other.id === id || !other.alive) continue
          if (to && other.id !== to) continue
          if (!hub.linkOk(id, other.id)) continue
          setTimeout(() => {
            if (other.alive && hub.linkOk(id, other.id)) {
              other.onMsg.forEach((cb) => cb(kind, structuredClone(payload), id))
            }
          }, hub.latencyMs)
        }
      },
      onMessage(cb) {
        node.onMsg.push(cb)
      },
      onPeerJoin(cb) {
        node.onJoin.push(cb)
      },
      onPeerLeave(cb) {
        node.onLeave.push(cb)
      },
    }
  }
}
