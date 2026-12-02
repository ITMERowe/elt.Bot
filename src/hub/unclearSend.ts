// A failure of the call that makes a post go live, after which it may be live anyway. A retry could post it twice, so callers
// must keep their "sent" mark instead of freeing the post. Any other error means nothing was posted.
export class UnclearSend extends Error {
  constructor(message: string, readonly id?: string) { super(message); this.name = 'UnclearSend'; }
}

// Runs that one call. No answer, a timeout or a server error is unclear; any other answer is returned for the caller to judge.
export async function sendFinal(send: () => Promise<Response>): Promise<Response> {
  let response: Response;
  try { response = await send(); } catch (error) { throw new UnclearSend(`no answer (${(error as Error).message})`); }
  if (response.status >= 500 || response.status === 408) throw new UnclearSend(`the platform answered ${response.status}`);
  return response;
}
