import type { Redis } from 'ioredis';
import type { WebSocket } from 'ws';
import type { Logger } from '@/platform/logger.js';

export type Channel = `user:${string}` | `nbhd:${string}` | `sos:${string}`;

/** Any process (API, workers) can publish; every API task forwards to its own connected sockets. */
export async function publishRealtime(
  redis: Redis,
  channel: Channel,
  event: string,
  data: unknown,
): Promise<void> {
  await redis.publish(channel, JSON.stringify({ event, data, at: new Date().toISOString() }));
}

/**
 * Lives in each API task. Subscribes to a Redis channel only while at least one local socket needs it,
 * so the API can run on many tasks and a message still reaches every user.
 */
export class RealtimeHub {
  private readonly sockets = new Map<string, Set<WebSocket>>();

  constructor(
    private readonly sub: Redis,
    private readonly log: Logger,
  ) {
    sub.on('message', (channel: string, message: string) => {
      for (const ws of this.sockets.get(channel) ?? []) {
        if (ws.readyState === ws.OPEN) ws.send(message);
      }
    });
  }

  async join(ws: WebSocket, channels: Channel[]): Promise<void> {
    for (const ch of channels) {
      let set = this.sockets.get(ch);
      if (!set) {
        set = new Set();
        this.sockets.set(ch, set);
        await this.sub.subscribe(ch);
      }
      set.add(ws);
    }
    ws.once('close', () => {
      for (const ch of channels) void this.leave(ws, ch);
    });
  }

  private async leave(ws: WebSocket, channel: string): Promise<void> {
    const set = this.sockets.get(channel);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) {
      this.sockets.delete(channel);
      await this.sub
        .unsubscribe(channel)
        .catch((err: unknown) => this.log.warn({ err }, 'unsubscribe failed'));
    }
  }

  get connectionCount(): number {
    const all = new Set<WebSocket>();
    for (const set of this.sockets.values()) for (const ws of set) all.add(ws);
    return all.size;
  }
}
