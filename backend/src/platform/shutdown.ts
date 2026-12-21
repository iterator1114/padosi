import type { Logger } from './logger.js';

/**
 * ECS sends SIGTERM before stopping a task. Finish in-flight work, close connections, then exit.
 * If cleanup hangs, exit anyway so a deploy never gets stuck.
 */
export function onShutdown(cleanup: () => Promise<void>, log: Logger, timeoutMs = 20_000): void {
  let closing = false;
  const handle = async (signal: string) => {
    if (closing) return;
    closing = true;
    log.info({ signal }, 'shutting down');
    setTimeout(() => {
      log.error('shutdown timed out, forcing exit');
      process.exit(1);
    }, timeoutMs).unref();
    try {
      await cleanup();
      process.exit(0);
    } catch (err) {
      log.error({ err }, 'shutdown failed');
      process.exit(1);
    }
  };
  process.once('SIGTERM', () => void handle('SIGTERM'));
  process.once('SIGINT', () => void handle('SIGINT'));
}

/** A crash with unknown state is safer than limping on: log, exit, let ECS start a fresh task. */
export function exitOnFatal(log: Logger): void {
  process.on('unhandledRejection', (err) => {
    log.fatal({ err }, 'unhandled rejection');
    process.exit(1);
  });
  process.on('uncaughtException', (err) => {
    log.fatal({ err }, 'uncaught exception');
    process.exit(1);
  });
}
