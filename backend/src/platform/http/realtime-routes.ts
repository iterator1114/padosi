import type { FastifyPluginAsync } from 'fastify';
import type { Channel, RealtimeHub } from '@/platform/realtime/hub.js';

/**
 * wss://…/v1/rt?token=<access token>. Joins user:{id} and nbhd:{id} for each verified colony.
 * The client reconnects with a fresh token when the server closes with 4401.
 */
export const realtimeRoutes =
  (hub: RealtimeHub): FastifyPluginAsync =>
  async (app) => {
    app.get(
      '/rt',
      { websocket: true, config: { public: true, rateLimit: false }, schema: { hide: true } },
      async (socket, req) => {
        const token = (req.query as { token?: string }).token;
        try {
          if (!token) throw new Error('missing token');
          const claims = await app.c.tokens.verifyAccess(token);
          const channels: Channel[] = [
            `user:${claims.sub}`,
            ...claims.nbhd.map((m) => `nbhd:${m.n}` as const),
          ];
          await hub.join(socket, channels);
          socket.send(JSON.stringify({ event: 'ready', data: { channels } }));
          const heartbeat = setInterval(() => socket.ping(), 25_000);
          socket.once('close', () => clearInterval(heartbeat));
        } catch {
          socket.close(4401, 'unauthorized');
        }
      },
    );
  };
