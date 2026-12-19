/**
 * Ciclo de vida del MediaStream del renderer.
 * Los tracks se detienen siempre al soltar PTT, cancelar, barge-in, cerrar o error.
 * Nunca se reutiliza un stream entre turnos: cada escucha abre y cierra el micrófono.
 */

export function stopMediaStreamTracks(mediaStream) {
  if (!mediaStream || typeof mediaStream.getTracks !== "function") {
    return { stopped: 0, micActive: false };
  }
  const tracks = mediaStream.getTracks() ?? [];
  let stopped = 0;
  tracks.forEach((track) => {
    try {
      track.stop?.();
      stopped += 1;
    } catch {
      /* fail-closed: el siguiente cierre vuelve a intentar */
    }
  });
  return { stopped, micActive: false };
}

export function tracksAreLive(mediaStream) {
  if (!mediaStream || typeof mediaStream.getTracks !== "function") return false;
  return mediaStream.getTracks().some((track) => track.readyState === "live" && track.enabled !== false);
}

/**
 * @param {{ getUserMedia?: (constraints: object) => Promise<MediaStream> }} [options]
 */
export function createMicSession(options = {}) {
  const getUserMedia =
    options.getUserMedia ??
    ((constraints) => {
      if (!globalThis.navigator?.mediaDevices?.getUserMedia) {
        const err = new Error("getUserMedia no disponible");
        err.code = "MIC_UNAVAILABLE";
        throw err;
      }
      return globalThis.navigator.mediaDevices.getUserMedia(constraints);
    });

  /** @type {MediaStream | null} */
  let mediaStream = null;
  let lastReason = "init";

  function snapshot(reason = lastReason) {
    const live = tracksAreLive(mediaStream);
    return {
      micActive: live,
      tracksLive: live,
      reason,
      streamOpen: Boolean(mediaStream),
    };
  }

  function release(reason = "release") {
    lastReason = reason;
    const result = stopMediaStreamTracks(mediaStream);
    mediaStream = null;
    return { ...snapshot(reason), stopped: result.stopped, micActive: false };
  }

  return {
    getStream() {
      return mediaStream;
    },
    isActive() {
      return tracksAreLive(mediaStream);
    },
    snapshot,
    async acquire() {
      release("reacquire");
      mediaStream = await getUserMedia({ audio: true, video: false });
      lastReason = "acquire";
      return snapshot("acquire");
    },
    release,
    releaseOnPttEnd() {
      return release("ptt_end");
    },
    releaseOnCancel() {
      return release("ptt_cancel");
    },
    releaseOnBargeIn() {
      return release("barge_in");
    },
    releaseOnWindowClose() {
      return release("window_close");
    },
    releaseOnError() {
      return release("error");
    },
  };
}
