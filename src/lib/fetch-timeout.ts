/** A fetch that gives up after `ms`, covering the response body too. */
export function fetchWithin(
  ms: number,
  send: typeof fetch = (input, init) => fetch(input, init),
): typeof fetch {
  return (input, init) => {
    const deadline = AbortSignal.timeout(ms);
    return send(input, {
      ...init,
      signal: init?.signal
        ? AbortSignal.any([init.signal, deadline])
        : deadline,
    });
  };
}

/**
 * fetchWithin, plus one more try if the first stalls or can't connect. Only for
 * requests that are safe to send twice: a timed-out write may still have landed.
 */
export function fetchWithinRetrying(
  ms: number,
  send?: typeof fetch,
): typeof fetch {
  const attempt = fetchWithin(ms, send);
  return async (input, init) => {
    try {
      return await attempt(input, init);
    } catch (err) {
      if (init?.signal?.aborted) throw err;
      return attempt(input, init);
    }
  };
}
