import type { AsyncLocalStorage } from "node:async_hooks";
import type { Socket } from "node:net";

// Finds where stalled Airtable calls get stuck, which a bare TimeoutError
// doesn't say. Temporary: remove once the cause is known.

const SLOW_MS = 1_500;

type Trace = { start: number; steps: Record<string, unknown>; done?: boolean };
type SocketUse = { born: number; lastUsed?: number };
type State = {
  store: AsyncLocalStorage<Trace>;
  instance: string;
  requestAt?: number;
  quietMs?: number;
  lastCallAt?: number;
};

// Shared across bundles, so each server process subscribes once.
const shared = globalThis as { __airtableTrace?: State };

/** Starts listening for connection events; undefined where Node isn't available. */
export function startAirtableTrace(): State | undefined {
  if (shared.__airtableTrace) return shared.__airtableTrace;
  // Not an import: client components reach this file through the link helpers.
  const builtin = globalThis.process?.getBuiltinModule;
  const hooks = builtin?.("node:async_hooks");
  const channels = builtin?.("node:diagnostics_channel");
  if (!hooks || !channels) return undefined;

  const state: State = {
    store: new hooks.AsyncLocalStorage<Trace>(),
    instance: Math.random().toString(36).slice(2, 8),
  };
  shared.__airtableTrace = state;

  const requests = new WeakMap<object, Trace>();
  const sockets = new WeakMap<object, SocketUse>();
  const mark = (trace: Trace | undefined, step: string, value?: unknown) => {
    if (trace && !trace.done)
      trace.steps[step] ??=
        value ?? Math.round(performance.now() - trace.start);
  };
  const on = <T>(name: string, listen: (message: T) => void) =>
    channels.subscribe(name, (message) => listen(message as T));

  on("http.server.request.start", () => {
    const now = Date.now();
    if (state.requestAt) state.quietMs = now - state.requestAt;
    state.requestAt = now;
  });
  on<{ socket: Socket }>("net.client.socket", ({ socket }) => {
    const trace = state.store.getStore();
    if (!trace) return;
    sockets.set(socket, { born: Date.now() });
    mark(trace, "connecting");
    socket.once("lookup", () => mark(trace, "dns"));
    socket.on("connectionAttempt", (ip: string) => {
      if (!trace.done)
        trace.steps.tried = [...((trace.steps.tried as string[]) ?? []), ip];
    });
    socket.once("connect", () => mark(trace, "tcp"));
    socket.once("secureConnect", () => mark(trace, "tls"));
  });
  on<{ request: object }>("undici:request:create", ({ request }) => {
    const trace = state.store.getStore();
    if (trace) requests.set(request, trace);
  });
  on<{ request: object; socket: Socket }>(
    "undici:client:sendHeaders",
    ({ request, socket }) => {
      const trace = requests.get(request);
      if (!trace) return;
      mark(trace, "sent");
      mark(trace, "ip", socket.remoteAddress);
      const use = sockets.get(socket);
      if (!use) return;
      const now = Date.now();
      mark(trace, "reused", use.lastUsed !== undefined);
      mark(trace, "socketAgeMs", now - use.born);
      if (use.lastUsed) mark(trace, "socketIdleMs", now - use.lastUsed);
      use.lastUsed = now;
    },
  );
  on<{ request: object }>("undici:request:headers", ({ request }) =>
    mark(requests.get(request), "replied"),
  );
  return state;
}

/** The table only: query strings can hold people's emails. */
function tableOf(input: RequestInfo | URL): string {
  const url = input instanceof Request ? input.url : String(input);
  return URL.canParse(url)
    ? new URL(url).pathname.split("/").slice(3, 4).join("")
    : "";
}

/** fetch, logging how far the call got if it fails or is slow. */
export const tracedFetch: typeof fetch = async (input, init) => {
  const state = startAirtableTrace();
  if (!state) return fetch(input, init);

  const trace: Trace = { start: performance.now(), steps: {} };
  const sinceLastCallMs = state.lastCallAt && Date.now() - state.lastCallAt;
  state.lastCallAt = Date.now();
  const { quietMs } = state;

  const finish = (error?: unknown) => {
    const ms = Math.round(performance.now() - trace.start);
    if (error || ms >= SLOW_MS) {
      const { name, cause } = (error ?? {}) as Error;
      console.warn(
        "[airtable-trace]",
        JSON.stringify({
          outcome: error ? (name ?? "error") : "slow",
          code: (cause as { code?: string } | undefined)?.code,
          ms,
          method: init?.method ?? "GET",
          table: tableOf(input),
          steps: trace.steps,
          instance: state.instance,
          upSec: Math.round(process.uptime()),
          quietMs,
          sinceLastCallMs,
        }),
      );
    }
    trace.done = true;
  };

  try {
    const res = await state.store.run(trace, () => fetch(input, init));
    finish();
    return res;
  } catch (err) {
    finish(err);
    throw err;
  }
};
