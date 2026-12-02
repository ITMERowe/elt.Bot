// For reading only. One more try after a hiccup or when the service asks to slow down. Never use it for a call that posts or
// changes anything: a retry there can do it twice.
const AGAIN = new Set([429, 502, 503, 504]);
const MAX_WAIT_MS = 30_000;

export const waitFor = (retryAfter: string | null | undefined, fallbackMs: number): number => {
  const seconds = Number(retryAfter);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MAX_WAIT_MS) : fallbackMs;
};

export async function readRetry(read: () => Promise<Response>, pauseMs = 2000): Promise<Response> {
  let wait = pauseMs;
  try {
    const response = await read();
    if (!AGAIN.has(response.status)) return response;
    wait = waitFor(response.headers.get('retry-after'), response.status === 429 ? pauseMs * 5 : pauseMs);
  } catch { /* no answer: try once more */ }
  await new Promise(resolve => setTimeout(resolve, wait));
  return read();
}
