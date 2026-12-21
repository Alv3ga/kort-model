import { createSseParser } from "./kort-state-sse-parser.mjs";
import { createStateEventGate } from "./kort-visual-contract.mjs";

function boundedBackoff(waitMs, { capMs, jitterRatio, random }) {
  const doubled = Math.min(Math.max(waitMs, 1) * 2, capMs);
  const jitterSpan = doubled * jitterRatio;
  const jitter = (random() * 2 - 1) * jitterSpan;
  return Math.max(1, Math.min(capMs, Math.round(doubled + jitter)));
}

/** Read-only mirror. The runtime alone decides state and priority. */
export function createKortStateStream({
  baseUrl,
  readCredential,
  onUpdate,
  fetchImpl = fetch,
  retryMs = 1000,
  firstEventMs = 5000,
  silenceTimeoutMs = 35_000,
  backoffCapMs = 10_000,
  backoffJitterRatio = 0.2,
  random = Math.random,
  now = () => Date.now(),
} = {}) {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(baseUrl)) throw new Error("Kort SSE requires literal loopback");
  const url = new URL(baseUrl);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" ||
      !url.port || url.pathname !== "/" || url.username || url.password || url.search || url.hash) {
    throw new Error("Kort SSE requires a literal loopback origin");
  }
  let running = false, generation = 0, controller, wake, state = null, sequence = 0;
  let connection = "connecting";
  let lastActivityAt = 0;
  let silenceTimer = null;
  const gate = createStateEventGate();
  const getView = () => ({ connection, state, sequence });
  const publish = (next, s = state) => {
    connection = next; state = s; sequence++;
    onUpdate?.(getView());
  };
  const markActivity = () => {
    lastActivityAt = now();
  };
  const clearSilenceWatch = () => {
    if (silenceTimer) {
      clearInterval(silenceTimer);
      silenceTimer = null;
    }
  };
  const armSilenceWatch = (ctrl) => {
    clearSilenceWatch();
    lastActivityAt = now();
    const tickMs = Math.max(20, Math.min(1000, Math.floor(silenceTimeoutMs / 4)));
    silenceTimer = setInterval(() => {
      if (now() - lastActivityAt > silenceTimeoutMs) {
        ctrl.abort();
      }
    }, tickMs);
    if (typeof silenceTimer.unref === "function") silenceTimer.unref();
  };

  async function listen(id) {
    let waitMs = retryMs;
    while (running && id === generation) {
      controller = new AbortController();
      const ctrl = controller;
      let initial = false, malformed = false;
      const deadline = setTimeout(() => ctrl.abort(), firstEventMs);
      gate.resetForReconnect();
      try {
        const credential = await readCredential();
        if (!/^[a-f0-9]{64}$/.test(credential ?? "")) throw new Error("Missing local credential");
        const response = await fetchImpl(url.origin + "/eventos-estado", {
          headers: { authorization: `Bearer ${credential}`, accept: "text/event-stream" },
          redirect: "error", signal: ctrl.signal,
        });
        if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
          throw new Error("SSE unavailable");
        }
        armSilenceWatch(ctrl);
        const parser = createSseParser(event => {
          if (!running || id !== generation || malformed) return;
          markActivity();
          const decision = gate.accept(event);
          if (!decision.accepted) return;
          if (!initial) { initial = true; clearTimeout(deadline); waitMs = retryMs; }
          publish("connected", event);
        }, {
          onInvalid: () => { malformed = true; ctrl.abort(); },
          onActivity: () => { markActivity(); },
        });
        for await (const chunk of response.body) {
          if (!running || id !== generation) break;
          parser.push(chunk);
          if (malformed) break;
        }
      } catch { /* never replace a failed connection with an invented state */ }
      finally {
        clearTimeout(deadline);
        clearSilenceWatch();
        ctrl.abort();
      }
      if (!running || id !== generation) return;
      publish("disconnected");
      await new Promise(resolve => {
        const timer = setTimeout(() => { wake = undefined; resolve(); }, waitMs);
        wake = () => { clearTimeout(timer); wake = undefined; resolve(); };
      });
      waitMs = boundedBackoff(waitMs, { capMs: backoffCapMs, jitterRatio: backoffJitterRatio, random });
    }
  }
  return {
    getView,
    start() { if (running) return; running = true; publish("connecting"); void listen(++generation); },
    close() { running = false; generation++; controller?.abort(); clearSilenceWatch(); wake?.(); },
  };
}
