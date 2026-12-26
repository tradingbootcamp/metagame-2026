/** A fetch that gives up after `ms`, covering the response body too. */
export function fetchWithin(ms: number): typeof fetch {
  return (input, init) => {
    const deadline = AbortSignal.timeout(ms);
    return fetch(input, {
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
export function fetchWithinRetrying(ms: number): typeof fetch {
  const attempt = fetchWithin(ms);
  return async (input, init) => {
    try {
      return await attempt(input, init);
    } catch (err) {
      if (init?.signal?.aborted) throw err;
      return attempt(input, init);
    }
  };
}
