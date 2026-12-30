import { WebSocket } from 'ws';

// Far more than a healthy connection ever leaves unsent. The app reconnects and gets the whole table again.
export const MAX_UNSENT_BYTES = 1024 * 1024;

/** Closes connections that stop reading, so what they never read cannot pile up in memory. */
export function dropSlowReaders(wss, { maxUnsent = MAX_UNSENT_BYTES, intervalMs = 1000 } = {}) {
  const timer = setInterval(() => {
    for (const ws of wss.clients) if (ws.bufferedAmount > maxUnsent) ws.terminate();
  }, intervalMs);
  timer.unref();
  const stop = () => clearInterval(timer);
  wss.once('close', stop);
  return stop;
}

export function startHeartbeat(wss, intervalMs = 30_000) {
  wss.on('connection', ws => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
  });
  const timer = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      // Terminate, rather than waiting for a close reply over the broken connection.
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, intervalMs);
  timer.unref();
  const stop = () => clearInterval(timer);
  wss.once('close', stop);
  return stop;
}
