import type { Msg } from './protocol';
import type { Transport } from './transport';

/**
 * In-process hub for tests. Every delivery (messages and join/leave events) is deferred
 * with queueMicrotask, like a real network: no re-entrancy, and the message is
 * snapshotted (structuredClone) at send time. Tests must `await flush()` before asserting.
 * Sends from a disconnected node are dropped; messages to a node that has disconnected
 * by delivery time are dropped too.
 */
export function flush(): Promise<void> {
  // A macrotask turn drains all queued microtasks, including chained replies.
  return new Promise((resolve) => setTimeout(resolve, 0));
}

interface Node {
  id: string;
  transport: Transport;
  msgCbs: ((msg: Msg, from: string) => void)[];
  joinCbs: ((id: string) => void)[];
  leaveCbs: ((id: string) => void)[];
}

export function createFakeHub(): {
  connect(id: string): Transport;
  disconnect(id: string): void;
  /** Drop every message between a and b (both directions) while both stay connected, like a failed WebRTC link. */
  block(a: string, b: string): void;
} {
  const nodes = new Map<string, Node>();
  const blocked = new Set<string>();
  const pairKey = (a: string, b: string) => [a, b].sort().join('|');

  const notify = (target: Node, kind: 'joinCbs' | 'leaveCbs', id: string) =>
    queueMicrotask(() => {
      if (nodes.get(target.id) !== target) return;
      for (const cb of target[kind]) cb(id);
    });

  function disconnect(id: string): void {
    const node = nodes.get(id);
    if (!node) return;
    nodes.delete(id);
    for (const other of nodes.values()) notify(other, 'leaveCbs', id);
  }

  function connect(id: string): Transport {
    if (nodes.has(id)) throw new Error(`fake hub: ${id} already connected`);
    const node: Node = { id, msgCbs: [], joinCbs: [], leaveCbs: [], transport: undefined as unknown as Transport };
    node.transport = {
      selfId: id,
      send(msg, to) {
        if (nodes.get(id) !== node) return; // disconnected: dropped
        const targets =
          to === undefined
            ? [...nodes.values()].filter((n) => n !== node)
            : [nodes.get(to)].filter((n): n is Node => !!n && n !== node);
        for (const t of targets) {
          if (blocked.has(pairKey(id, t.id))) continue;
          const copy = structuredClone(msg);
          queueMicrotask(() => {
            if (nodes.get(t.id) !== t) return;
            for (const cb of t.msgCbs) cb(copy, id);
          });
        }
      },
      onMessage: (cb) => void node.msgCbs.push(cb),
      onPeerJoin: (cb) => void node.joinCbs.push(cb),
      onPeerLeave: (cb) => void node.leaveCbs.push(cb),
      leave: () => disconnect(id),
    };
    const existing = [...nodes.values()];
    nodes.set(id, node);
    for (const other of existing) {
      notify(node, 'joinCbs', other.id); // late joiner learns of existing peers
      notify(other, 'joinCbs', id); // and vice versa
    }
    return node.transport;
  }

  return { connect, disconnect, block: (a, b) => void blocked.add(pairKey(a, b)) };
}
