import { getStudioAuthToken } from './api';

// These endpoints emit one JSON data line per event. Native EventSource cannot
// attach the in-memory Studio bearer token used outside the desktop shell.
export function studioStream(url: string) {
  const token = getStudioAuthToken();
  if (!token) return new EventSource(url);
  const controller = new AbortController();
  let retry: number | undefined;
  const stream = Object.assign(new EventTarget(), {
    onopen: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onmessage: null as ((event: MessageEvent) => void) | null,
    close() {
      controller.abort();
      window.clearTimeout(retry);
    },
  });
  async function connect() {
    try {
      const response = await fetch(url, {
        headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error('Stream unavailable');
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      stream.onopen?.();
      let buffer = '';
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop()!;
        for (const frame of frames) {
          const data = /^data: ?(.*)$/m.exec(frame)?.[1];
          if (!data) continue;
          const type = /^event: ?(.*)$/m.exec(frame)?.[1] || 'message';
          const event = new MessageEvent(type, { data });
          if (type === 'message') stream.onmessage?.(event);
          stream.dispatchEvent(event);
        }
      }
    } catch {
      // Reconnect after transport interruptions unless the view has closed.
    }
    if (controller.signal.aborted) return;
    stream.onerror?.();
    if (getStudioAuthToken() === token) retry = window.setTimeout(connect, 3000);
  }
  void connect();
  return stream;
}
