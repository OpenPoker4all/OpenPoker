// The server writes one JSON data line per event; comments are heartbeats.
export function subscribeNotifications(
  getToken: () => string | null,
  notify: (data: string) => void,
  retryMs = 5000,
  hasSession: () => boolean = () => Boolean(getToken()),
  onRejected?: (reason: 'unauthorized' | 'replaced') => void,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  async function connect() {
    const token = getToken();
    if ((!token && !hasSession()) || controller.signal.aborted) return;
    try {
      const headers: Record<string, string> = { accept: 'text/event-stream' };
      if (token) headers.authorization = `Bearer ${token}`;
      const response = await fetch('/api/notifications/stream', {
        headers, signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) {
        if (!controller.signal.aborted) onRejected?.('unauthorized');
        return;
      }
      if (!response.ok || !response.body) throw new Error('Notification stream unavailable');
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done || controller.signal.aborted) break;
        pending += value;
        const frames = pending.split(/\r?\n\r?\n/);
        pending = frames.pop()!;
        for (const frame of frames) {
          if (/^event: session-replaced\r?$/m.test(frame)) {
            // Revalidate the current browser session. Another tab may already have signed in.
            if (!controller.signal.aborted && token === getToken()) onRejected?.('replaced');
            continue;
          }
          const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, ''));
          if (data.length) notify(data.join('\n'));
        }
      }
    } catch { /* transient network failure; retry unless the subscription ended */ }
    if (!controller.signal.aborted) timer = setTimeout(connect, retryMs);
  }
  void connect();
  return () => { controller.abort(); clearTimeout(timer); };
}
